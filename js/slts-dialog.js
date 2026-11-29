/**
 * SLTS v2.8.2 — ตัวแสดงหน้าต่างแบบเบา (แทน SweetAlert2 บนมือถือ/แอป)
 *
 * บนมือถือไม่โหลด SweetAlert2 (~70KB จาก CDN, ต้องมีเน็ต, มีแอนิเมชัน/CSS หนัก) อีกต่อไป
 * ตัวนี้รองรับคำสั่งเดิมทั้งหมดที่ระบบใช้ (Swal.fire / mixin / close / showLoading / showValidationMessage / update …)
 * จึงไม่ต้องแก้โค้ดเดิม ~270 จุด และแสดงผลแบบแอปมือถือ:
 *  - หน้าเต็มจอ (แถบหัว + ปุ่มย้อนกลับ + ปุ่มยืนยันล่างจอ) สำหรับหน้าที่มีเนื้อหา/ฟอร์ม
 *  - แผ่นล่างจอสำหรับยืนยัน/แจ้งเตือนสั้น และหน้ารอโหลด
 *  - แจ้งเตือนมุมบน (toast) แยกชั้น ไม่ปิดหน้าที่เปิดอยู่
 * คงชื่อคลาส swal2-* ไว้ให้โค้ด/CSS เดิมที่อ้างถึงยังทำงาน
 * คอมพิวเตอร์ยังใช้ SweetAlert2 ตามเดิม (โหลดเฉพาะเมื่อไม่ใช่มือถือ — ดู index.html)
 */
(function () {
  'use strict';
  if (!window.SLTS_LITE_DIALOG || window.Swal) return;

  const DismissReason = Object.freeze({ cancel: 'cancel', backdrop: 'backdrop', close: 'close', esc: 'esc', timer: 'timer' });
  const ICONS = {
    success: ['fa-circle-check', '#059669'], error: ['fa-circle-xmark', '#dc2626'], warning: ['fa-triangle-exclamation', '#d97706'],
    info: ['fa-circle-info', '#2563eb'], question: ['fa-circle-question', '#2563eb'],
  };
  const SKIP_FS = /transparent-swal|slts-image-preview|slts-photo-detail/;
  // หน้าที่มีแถบหัวอยู่ใน title ของตัวเอง (ค้นหาข้อมูลหมาย / รายการย่อย) → หน้าเต็มจอ ใช้ title เป็นแถบหัว
  const OWN_TITLE = /slts-mobile-search/;
  const HEAVY = /<(input|select|textarea|table|img|ul|ol|canvas|iframe|video|form|button)\b|class="[^"]*(grid|space-y|overflow)/i;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cls = (cc, k) => (cc && typeof cc === 'object' && cc[k]) ? String(cc[k]) : '';
  const el = (tag, className, html) => { const e = document.createElement(tag); if (className) e.className = className; if (html != null) e.innerHTML = html; return e; };

  let cur = null;       // หน้าต่างปัจจุบัน (มีได้ครั้งละ 1 เหมือน SweetAlert)
  let coverOffTimer = 0;
  const SLTS_COVER = (on) => { try { if (window.SLTS && typeof SLTS.cameraCover === 'function') SLTS.cameraCover(on); } catch (_) {} };
  let toastHost = null;

  function normalize(args) {
    const a = args[0];
    if (a && typeof a === 'object' && !(a instanceof HTMLElement)) return Object.assign({}, a);
    return { title: a, html: args[1], icon: args[2], __plainText: true };
  }

  function modeOf(o) {
    const all = [cls(o.customClass, 'popup'), cls(o.customClass, 'container')].join(' ');
    if (SKIP_FS.test(all)) return 'plain';
    if (OWN_TITLE.test(all)) return 'page';
    if (o.input || o.imageUrl || o.html instanceof HTMLElement) return 'page';
    const html = typeof o.html === 'string' ? o.html : '';
    if (html && (html.length > 420 || HEAVY.test(html))) return 'page';
    if (String(o.text || '').length > 260) return 'page';
    return 'sheet';
  }

  // ------------------------------------------------------------------ toast
  function toast(o) {
    if (!toastHost) {
      toastHost = el('div', 'slts-toast-host');
      document.body.appendChild(toastHost);
    }
    const ic = ICONS[o.icon];
    const t = el('div', 'slts-toast ' + cls(o.customClass, 'popup'));
    t.setAttribute('role', 'status');
    t.innerHTML = `${ic ? `<i class="fa-solid ${ic[0]}" style="color:${o.iconColor || ic[1]}"></i>` : ''}<div class="slts-toast-b">${o.title ? `<b>${o.__plainText ? esc(o.title) : o.title}</b>` : ''}${o.text ? `<span>${esc(o.text)}</span>` : (o.html && typeof o.html === 'string' ? `<span>${o.html}</span>` : '')}</div>`;
    toastHost.appendChild(t);
    while (toastHost.childElementCount > 3) toastHost.firstChild.remove();
    return new Promise((resolve) => {
      const ms = o.timer === undefined ? 3000 : Number(o.timer) || 0;
      let done = false;
      const end = (reason) => {
        if (done) return; done = true;
        t.classList.add('out'); setTimeout(() => t.remove(), 160);
        try { if (typeof o.didClose === 'function') o.didClose(); } catch (_) {}
        resolve({ isConfirmed: false, isDenied: false, isDismissed: true, dismiss: reason });
      };
      t.addEventListener('click', () => end(DismissReason.close));
      try { if (typeof o.didOpen === 'function') o.didOpen(t); } catch (_) {}
      if (ms > 0) setTimeout(() => end(DismissReason.timer), ms);
    });
  }

  // ------------------------------------------------------------------ dialog
  function buildInput(o) {
    const t = o.input;
    if (!t) return null;
    const val = o.inputValue == null ? '' : o.inputValue;
    const attrs = o.inputAttributes || {};
    let inp;
    if (t === 'textarea') { inp = el('textarea', 'swal2-textarea'); inp.value = val; }
    else if (t === 'select') {
      inp = el('select', 'swal2-select');
      if (o.inputPlaceholder) inp.appendChild(Object.assign(document.createElement('option'), { value: '', textContent: o.inputPlaceholder, disabled: true, selected: !val }));
      const opts = o.inputOptions instanceof Map ? [...o.inputOptions] : Object.entries(o.inputOptions || {});
      opts.forEach(([k, v]) => inp.appendChild(Object.assign(document.createElement('option'), { value: k, textContent: v, selected: String(k) === String(val) })));
    } else if (t === 'checkbox') {
      const lab = el('label', 'swal2-checkbox'); inp = el('input'); inp.type = 'checkbox'; inp.checked = Boolean(val);
      lab.appendChild(inp); lab.appendChild(el('span', 'swal2-label', esc(o.inputPlaceholder || ''))); lab.__input = inp; return lab;
    } else {
      inp = el('input', t === 'file' ? 'swal2-file' : 'swal2-input'); inp.type = t; if (t !== 'file') inp.value = val;
    }
    if (o.inputPlaceholder && inp.tagName !== 'SELECT') inp.placeholder = o.inputPlaceholder;
    Object.keys(attrs).forEach((k) => inp.setAttribute(k, attrs[k]));
    inp.id = 'swal2-input';
    return inp;
  }
  function inputValue(d) {
    const i = d.input; if (!i) return undefined;
    const real = i.__input || i;
    if (real.type === 'checkbox') return real.checked ? 1 : 0;
    if (real.type === 'file') return real.multiple ? real.files : (real.files && real.files[0]) || null;
    return real.value;
  }

  function setContent(d, o) {
    const { titleEl, htmlEl, popup } = d;
    if ('title' in o) {
      const t = o.title == null ? '' : String(o.title);
      titleEl.innerHTML = o.__plainText ? esc(t) : t;
      titleEl.style.display = t ? '' : 'none';
      if (d.barT) d.barT.textContent = titleEl.textContent.trim();
    }
    if ('html' in o || 'text' in o) {
      htmlEl.innerHTML = '';
      if (o.html instanceof HTMLElement) htmlEl.appendChild(o.html);
      else if (o.html != null && o.html !== '') htmlEl.innerHTML = String(o.html);
      else if (o.text != null && o.text !== '') htmlEl.textContent = String(o.text);
      htmlEl.style.display = htmlEl.childNodes.length ? '' : 'none';
    }
    if ('icon' in o) {
      const old = popup.querySelector(':scope > .swal2-icon'); if (old) old.remove();
      const ic = ICONS[o.icon];
      if (ic) {
        const i = el('div', `swal2-icon swal2-${o.icon} slts-ic`, `<i class="fa-solid ${ic[0]}"></i>`);
        i.style.color = o.iconColor || ic[1];
        popup.insertBefore(i, titleEl);
      }
    }
  }

  function close(reason, result) {
    const d = cur; if (!d) return;
    cur = null;
    clearTimeout(d.timerId);
    try { if (typeof d.o.willClose === 'function') d.o.willClose(d.popup); } catch (_) {}
    document.removeEventListener('keydown', d.onKey, true);
    d.container.classList.add('slts-dlg-out');
    const rm = () => {
      d.container.remove();
      if (!cur) { document.documentElement.classList.remove('slts-dlg-open'); document.body.classList.remove('swal2-shown'); }
    };
    // ปิดหน้าเต็มจอ → ให้กล้องกลับมา (รอสักครู่ เผื่อมีหน้าใหม่เปิดต่อทันที)
    clearTimeout(coverOffTimer);
    coverOffTimer = setTimeout(() => { if (!cur && typeof SLTS_COVER === 'function') SLTS_COVER(false); }, 250);
    setTimeout(rm, d.mode === 'plain' ? 0 : 150);
    try { if (typeof d.o.didClose === 'function') d.o.didClose(); } catch (_) {}
    d.resolve(result || { isConfirmed: false, isDenied: false, isDismissed: true, dismiss: reason || DismissReason.close });
  }

  function setLoading(d, on) {
    d.loading = on;
    [d.confirmBtn, d.denyBtn, d.cancelBtn].forEach((b) => { if (b) b.disabled = on; });
    d.popup.classList.toggle('swal2-loading', on);
    if (d.confirmBtn) d.confirmBtn.classList.toggle('slts-busy', on);
    let sp = d.popup.querySelector('.slts-dlg-spin');
    if (on && (!d.confirmBtn || d.confirmBtn.style.display === 'none')) {
      if (!sp) { sp = el('div', 'slts-dlg-spin', '<span></span>'); d.actions.style.display = ''; d.actions.appendChild(sp); }
    } else if (!on && sp) { sp.remove(); syncActions(d); }
  }
  function syncActions(d) {
    const any = [d.confirmBtn, d.denyBtn, d.cancelBtn].some((b) => b && b.style.display !== 'none') || d.popup.querySelector('.slts-dlg-spin');
    d.actions.style.display = any ? '' : 'none';
  }
  function showValidation(d, msg) {
    d.valEl.innerHTML = msg || '';
    d.valEl.style.display = msg ? '' : 'none';
    if (msg) { d.valEl.scrollIntoView({ block: 'nearest' }); const i = d.input && (d.input.__input || d.input); if (i && i.focus) try { i.focus(); } catch (_) {} }
  }

  async function onConfirm(d, deny) {
    if (d.loading) return;
    const o = d.o;
    let value = inputValue(d);
    if (!deny) {
      if (o.inputValidator && d.input) {
        const m = await o.inputValidator(value);
        if (m) { showValidation(d, m); return; }
      }
      if (typeof o.preConfirm === 'function') {
        showValidation(d, '');
        let r;
        try {
          const p = o.preConfirm(value);
          if (p && typeof p.then === 'function') { setLoading(d, true); r = await p; } else r = p;
        } catch (e) { setLoading(d, false); showValidation(d, esc(e && e.message || e)); return; }
        if (cur !== d) return;           // ถูกแทนที่ระหว่างรอ
        setLoading(d, false);
        if (r === false || d.valEl.style.display !== 'none' && d.valEl.innerHTML) return;
        if (r !== undefined) value = r;
      }
      if (value === undefined) value = true;
      close(null, { isConfirmed: true, isDenied: false, isDismissed: false, value });
    } else {
      if (typeof o.preDeny === 'function') { const r = await o.preDeny(value); if (r === false) return; }
      close(null, { isConfirmed: false, isDenied: true, isDismissed: false, value: false });
    }
  }

  function backAction() {
    if (window.mobileModalStack && window.mobileModalStack.length && typeof window.handleMobileModalBackOrClose === 'function') window.handleMobileModalBackOrClose();
    else close(DismissReason.close);
  }

  function fire(o) {
    if (o.toast) return toast(o);
    // เหมือน SweetAlert: หน้าต่างใหม่แทนที่หน้าต่างเดิม (คำสั่งเดิมไม่ได้รับผล)
    if (cur) {
      const old = cur; cur = null; clearTimeout(old.timerId);
      document.removeEventListener('keydown', old.onKey, true);
      try { if (typeof old.o.willClose === 'function') old.o.willClose(old.popup); } catch (_) {}
      old.container.remove();
    }
    const mode = modeOf(o);
    const cc = o.customClass || {};
    const container = el('div', `swal2-container slts-dlg-c slts-fs-c slts-fs-c-${mode} ${cls(cc, 'container')}`);
    if (o.backdrop === false) container.classList.add('slts-no-backdrop');
    const popup = el('div', `swal2-popup swal2-modal slts-dlg ${mode === 'page' ? 'slts-fs' : mode === 'sheet' ? 'slts-fs-sheet' : 'slts-dlg-plain'} ${cls(cc, 'popup')}`);
    popup.setAttribute('role', 'dialog'); popup.setAttribute('aria-modal', 'true'); popup.tabIndex = -1;
    const titleEl = el('h2', 'swal2-title ' + cls(cc, 'title')); titleEl.id = 'swal2-title';
    const htmlEl = el('div', 'swal2-html-container ' + cls(cc, 'htmlContainer')); htmlEl.id = 'swal2-html-container';
    const valEl = el('div', 'swal2-validation-message ' + cls(cc, 'validationMessage')); valEl.style.display = 'none'; valEl.id = 'swal2-validation-message';
    const actions = el('div', 'swal2-actions ' + cls(cc, 'actions'));
    const d = { o, mode, container, popup, titleEl, htmlEl, valEl, actions, loading: false };

    const ownTitle = mode === 'page' && OWN_TITLE.test(cls(cc, 'popup') + ' ' + cls(cc, 'container'));
    if (ownTitle) {
      titleEl.classList.add('slts-fs-titlebar');
    } else if (mode === 'page') {
      const bar = el('div', 'slts-fs-bar', '<button type="button" class="slts-fs-back" aria-label="ย้อนกลับ"><i class="fa-solid fa-arrow-left"></i></button><div class="slts-fs-t"></div>');
      bar.querySelector('.slts-fs-back').addEventListener('click', backAction);
      d.barT = bar.querySelector('.slts-fs-t');
      popup.appendChild(bar);
    } else if (o.showCloseButton) {
      const x = el('button', 'swal2-close ' + cls(cc, 'closeButton'), '&times;'); x.type = 'button'; x.setAttribute('aria-label', 'ปิด');
      x.addEventListener('click', () => close(DismissReason.close));
      popup.appendChild(x);
    }
    popup.appendChild(titleEl);
    if (o.imageUrl) {
      const img = el('img', 'swal2-image ' + cls(cc, 'image')); img.src = o.imageUrl; img.alt = o.imageAlt || '';
      if (o.imageWidth) img.style.width = typeof o.imageWidth === 'number' ? o.imageWidth + 'px' : o.imageWidth;
      if (o.imageHeight) img.style.height = typeof o.imageHeight === 'number' ? o.imageHeight + 'px' : o.imageHeight;
      popup.appendChild(img);
    }
    popup.appendChild(htmlEl);
    d.input = buildInput(o);
    if (d.input) popup.appendChild(d.input);
    popup.appendChild(valEl);

    const mkBtn = (kind, show, text, color, def) => {
      const b = el('button', `swal2-${kind} swal2-styled ${cls(cc, kind + 'Button')}`, text == null ? def : text);
      b.type = 'button';
      if (color) b.style.background = color;
      if (!show) b.style.display = 'none';
      return b;
    };
    d.confirmBtn = mkBtn('confirm', o.showConfirmButton !== false, o.confirmButtonText, o.confirmButtonColor, 'ตกลง');
    d.denyBtn = mkBtn('deny', Boolean(o.showDenyButton), o.denyButtonText, o.denyButtonColor, 'ไม่');
    d.cancelBtn = mkBtn('cancel', Boolean(o.showCancelButton), o.cancelButtonText, o.cancelButtonColor, 'ยกเลิก');
    d.confirmBtn.addEventListener('click', () => onConfirm(d, false));
    d.denyBtn.addEventListener('click', () => onConfirm(d, true));
    d.cancelBtn.addEventListener('click', () => { if (!d.loading) close(DismissReason.cancel); });
    const order = [d.confirmBtn, d.denyBtn, d.cancelBtn];
    (o.reverseButtons ? order.reverse() : order).forEach((b) => actions.appendChild(b));
    popup.appendChild(actions);
    if (o.footer) popup.appendChild(el('div', 'swal2-footer ' + cls(cc, 'footer'), String(o.footer)));
    if (o.timer && o.timerProgressBar) popup.appendChild(el('div', 'swal2-timer-progress-bar-container', `<div class="swal2-timer-progress-bar" style="animation-duration:${Number(o.timer)}ms"></div>`));

    setContent(d, o);
    syncActions(d);
    if (mode === 'page' && !ownTitle) {
      // หน้าที่มีแถบหัวของตัวเอง (เช่น ฟอร์มบันทึกส่งหมาย) → ใส่ปุ่มย้อนกลับในแถบนั้น ไม่ซ้อน 2 แถบ
      const own = !titleEl.textContent.trim() && htmlEl.querySelector('.slts-modal-header, [data-fs-header]');
      if (own) {
        popup.querySelector(':scope > .slts-fs-bar').remove(); d.barT = null;
        popup.classList.add('slts-fs-own');
        if (!own.querySelector('[onclick*="handleMobileModalBackOrClose"],[onclick*="Swal.close"],.slts-fs-back')) {
          const b = el('button', 'slts-fs-back slts-fs-back-own', '<i class="fa-solid fa-arrow-left"></i>'); b.type = 'button'; b.setAttribute('aria-label', 'ย้อนกลับ');
          b.addEventListener('click', backAction); own.insertBefore(b, own.firstChild);
        }
      } else titleEl.classList.add('slts-fs-moved');
    }
    container.appendChild(popup);

    const outside = () => {
      const a = o.allowOutsideClick;
      const ok = typeof a === 'function' ? a() : a !== false;
      if (ok && !d.loading && mode !== 'page') close(DismissReason.backdrop);
    };
    container.addEventListener('mousedown', (e) => { d.downOnBackdrop = e.target === container; });
    container.addEventListener('click', (e) => { if (e.target === container && d.downOnBackdrop) outside(); });
    d.onKey = (e) => {
      if (cur !== d) return;
      if (e.key === 'Escape') {
        const a = o.allowEscapeKey; const ok = typeof a === 'function' ? a() : a !== false;
        if (ok && !d.loading) { e.preventDefault(); close(DismissReason.esc); }
      } else if (e.key === 'Enter' && d.input && e.target === (d.input.__input || d.input) && d.input.tagName !== 'TEXTAREA') {
        e.preventDefault(); onConfirm(d, false);
      }
    };
    document.addEventListener('keydown', d.onKey, true);

    const p = new Promise((resolve) => { d.resolve = resolve; });
    cur = d;
    document.body.appendChild(container);
    document.documentElement.classList.add('slts-dlg-open');
    document.body.classList.add('swal2-shown'); // โค้ดเดิมใช้ตรวจว่ามีหน้าต่างเปิด (เช่น ฟื้นกล้องเมื่อปิด)
    clearTimeout(coverOffTimer);
    if (mode === 'page' && typeof SLTS_COVER === 'function') SLTS_COVER(true);
    if (o.timer) d.timerStart = Date.now(), d.timerId = setTimeout(() => { if (cur === d) close(DismissReason.timer); }, Number(o.timer));
    try { if (typeof o.willOpen === 'function') o.willOpen(popup); } catch (e) { console.warn('[Dialog] willOpen', e); }
    try { if (typeof o.didOpen === 'function') o.didOpen(popup); } catch (e) { console.warn('[Dialog] didOpen', e); }
    try { if (typeof o.didRender === 'function') o.didRender(popup); } catch (_) {}
    if (o.showLoaderOnConfirm === undefined && o.__loadingOnOpen) setLoading(d, true);
    const fi = d.input && (d.input.__input || d.input);
    if (fi && fi.type !== 'file' && mode !== 'page') setTimeout(() => { try { fi.focus(); } catch (_) {} }, 60);
    return p;
  }

  // ------------------------------------------------------------------ API (เข้ากันได้กับ SweetAlert2)
  function makeApi(base) {
    const api = function () {};
    api.fire = function (...args) { return fire(Object.assign({}, base || {}, normalize(args))); };
    api.mixin = (params) => makeApi(Object.assign({}, base || {}, params || {}));
    api.close = (result) => { if (cur) close(DismissReason.close, result && typeof result === 'object' && 'isConfirmed' in result ? result : undefined); };
    api.isVisible = () => Boolean(cur);
    api.getPopup = () => (cur ? cur.popup : null);
    api.getContainer = () => (cur ? cur.container : null);
    api.getTitle = () => (cur ? cur.titleEl : null);
    api.getHtmlContainer = () => (cur ? cur.htmlEl : null);
    api.getConfirmButton = () => (cur ? cur.confirmBtn : null);
    api.getCancelButton = () => (cur ? cur.cancelBtn : null);
    api.getDenyButton = () => (cur ? cur.denyBtn : null);
    api.getActions = () => (cur ? cur.actions : null);
    api.getInput = () => (cur && cur.input ? (cur.input.__input || cur.input) : null);
    api.getValidationMessage = () => (cur ? cur.valEl : null);
    api.getFooter = () => (cur ? cur.popup.querySelector('.swal2-footer') : null);
    api.getIcon = () => (cur ? cur.popup.querySelector('.swal2-icon') : null);
    api.getTimerLeft = () => (cur && cur.timerStart ? Math.max(0, Number(cur.o.timer) - (Date.now() - cur.timerStart)) : undefined);
    api.showLoading = () => { if (cur) setLoading(cur, true); else fire({ title: '', allowOutsideClick: false, showConfirmButton: false, __loadingOnOpen: true }); };
    api.hideLoading = () => { if (cur) setLoading(cur, false); };
    api.enableLoading = api.showLoading; api.disableLoading = api.hideLoading;
    api.isLoading = () => Boolean(cur && cur.loading);
    api.showValidationMessage = (m) => { if (cur) showValidation(cur, m); };
    api.resetValidationMessage = () => { if (cur) showValidation(cur, ''); };
    api.disableButtons = () => { if (cur) [cur.confirmBtn, cur.denyBtn, cur.cancelBtn].forEach((b) => { b.disabled = true; }); };
    api.enableButtons = () => { if (cur) [cur.confirmBtn, cur.denyBtn, cur.cancelBtn].forEach((b) => { b.disabled = false; }); };
    api.clickConfirm = () => { if (cur) cur.confirmBtn.click(); };
    api.clickCancel = () => { if (cur) cur.cancelBtn.click(); };
    api.clickDeny = () => { if (cur) cur.denyBtn.click(); };
    api.update = (p) => {
      if (!cur || !p) return;
      Object.assign(cur.o, p);
      setContent(cur, p);
      const bt = (b, show, text, color) => { if (show !== undefined) b.style.display = show ? '' : 'none'; if (text !== undefined) b.innerHTML = text; if (color) b.style.background = color; };
      bt(cur.confirmBtn, p.showConfirmButton, p.confirmButtonText, p.confirmButtonColor);
      bt(cur.cancelBtn, p.showCancelButton, p.cancelButtonText, p.cancelButtonColor);
      bt(cur.denyBtn, p.showDenyButton, p.denyButtonText, p.denyButtonColor);
      syncActions(cur);
    };
    api.DismissReason = DismissReason;
    api.version = 'slts-lite';
    api.__sltsLite = true;
    if (base && base.toast) { api.__sltsMixinToast = true; api.__sltsMixinParams = base; }
    return api;
  }

  window.Swal = window.Sweetalert2 = makeApi(null);
  window.Swal.__sltsFs = true; // slts-fullscreen.js ไม่ต้องหุ้มซ้ำ

  // แป้นพิมพ์: ความสูงหน้าจอที่เหลือ + เลื่อนช่องที่กำลังพิมพ์มาให้เห็น
  const vv = window.visualViewport;
  if (vv) { const set = () => document.documentElement.style.setProperty('--slts-vvh', Math.round(vv.height) + 'px'); vv.addEventListener('resize', set); set(); }
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t || !t.closest || !t.closest('.slts-dlg') || !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    setTimeout(() => { try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {} }, 280);
  });
})();
