/**
 * js/slts-manual.js — v2.17.0 หน้า "คู่มือการใช้งาน" (wiki) ในระบบ
 *
 * - เปิดจากเมนู ช่วยเหลือ → คู่มือการใช้งาน (PC) หรือเมนู ≡ (มือถือ/แอป) หรือลิงก์ #manual / #manual/ch2-3
 * - ข้อมูลจาก manual/manual.json (สร้างจาก manual/src/*.md ด้วย tools/build-manual.js — แหล่งเดียวกับไฟล์ Word/PDF)
 * - สารบัญด้านซ้าย + เนื้อหาด้านขวา · กรอง "แสดงเฉพาะ" ตามบทบาท/อุปกรณ์ · ค้นหาในคู่มือ · ดาวน์โหลด PDF / Word
 * - บน PC แสดงในพื้นที่เนื้อหา (เมนูด้านซ้ายและแถบหัวยังอยู่) · มือถือแสดงเต็มจอ ปุ่มย้อนกลับของเครื่องปิดได้
 * - อ่านอย่างเดียว ไม่แตะกล้อง GPS คิวภาพ หรือข้อมูลส่งหมาย
 */
(function () {
  'use strict';
  const html = document.documentElement;
  const isNative = () => Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const VKEY = 'slts_manual_view';
  let data = null; let root = null; let spy = null; let view = 'all'; let query = '';
  let backWrapped = false;

  // ไฟล์ของคู่มือ: เว็บใช้ที่อยู่เดียวกับหน้าเว็บ · แอปใช้เซิร์ฟเวอร์ (ไฟล์ PDF/Word ไม่ได้รวมไว้ในแอป)
  const fileUrl = (p) => {
    const base = (isNative() && window.SLTS && typeof SLTS.apiBase === 'function') ? SLTS.apiBase() : '';
    return (base ? base.replace(/\/+$/, '') + '/' : '') + p;
  };

  async function load() {
    if (data) return data;
    const v = (window.SLTS && SLTS.version) || Date.now();
    const res = await fetch(`manual/manual.json?v=${encodeURIComponent(v)}`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
    return data;
  }

  function build() {
    if (root) return root;
    root = document.createElement('section');
    root.id = 'sltsManual';
    root.className = 'mw';
    root.setAttribute('aria-label', 'คู่มือการใช้งาน');
    root.innerHTML = `
      <div class="mw-mobilebar"><button type="button" class="mw-back" aria-label="ปิดคู่มือ"><i class="fa-solid fa-arrow-left"></i></button><b>คู่มือการใช้งาน</b></div>
      <div class="mw-toolbar">
        <a class="mw-btn mw-primary" id="mwPdf" target="_blank" rel="noopener"><i class="fa-solid fa-file-pdf"></i><span>ดาวน์โหลด PDF</span></a>
        <a class="mw-btn" id="mwDocx" target="_blank" rel="noopener"><i class="fa-solid fa-file-word"></i><span>ดาวน์โหลด Word</span></a>
        <div class="mw-spacer"></div>
        <label class="mw-search"><i class="fa-solid fa-magnifying-glass"></i><input type="search" id="mwSearch" placeholder="ค้นหาในคู่มือ" autocomplete="off"></label>
        <label class="mw-filter"><span>แสดงเฉพาะ</span><select id="mwView"></select></label>
      </div>
      <div class="mw-body">
        <nav class="mw-toc" aria-label="สารบัญ"><div class="mw-toc-h">สารบัญ</div><div id="mwToc"></div></nav>
        <div class="mw-content" id="mwContent"></div>
      </div>`;
    document.body.appendChild(root);
    root.querySelector('.mw-back').addEventListener('click', () => close());
    root.querySelector('#mwView').addEventListener('change', (e) => { view = e.target.value; try { localStorage.setItem(VKEY, view); } catch (_) {} render(); root.scrollTop = 0; });
    let t = null;
    root.querySelector('#mwSearch').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { query = e.target.value.trim(); applySearch(); }, 150); });
    root.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-go]');
      if (!a) return;
      e.preventDefault();
      go(a.dataset.go, true);
    });
    return root;
  }

  function chaptersInView() {
    const v = data.views.find((x) => x.id === view) || data.views[0];
    return data.chapters.filter((c) => v.chapters.includes(c.no));
  }

  function render() {
    const sel = root.querySelector('#mwView');
    sel.innerHTML = data.views.map((v) => `<option value="${v.id}"${v.id === view ? ' selected' : ''}>${esc(v.label)}</option>`).join('');
    root.querySelector('#mwPdf').href = fileUrl(data.files.pdf);
    root.querySelector('#mwDocx').href = fileUrl(data.files.docx);
    const list = chaptersInView();
    root.querySelector('#mwToc').innerHTML = list.map((c, k) => `
      <div class="mw-toc-ch" data-ch="${c.id}">
        <a href="#manual/${c.id}" data-go="${c.id}" class="mw-toc-cht"><span>${k + 1}.</span> ${esc(c.title)}</a>
        ${c.sections.map((s) => `<a href="#manual/${s.id}" data-go="${s.id}" data-sec="${s.id}">${esc(s.title)}</a>`).join('')}
      </div>`).join('');
    root.querySelector('#mwContent').innerHTML = list.map((c, k) => `
      <article class="mw-ch" id="mw-${c.id}" data-ch="${c.id}">
        <header class="mw-banner"><span>บทที่ ${k + 1}</span><h2><i class="fa-solid ${esc(c.icon)}"></i>${esc(c.title)}</h2></header>
        <div class="mw-ch-body">
          ${c.intro ? `<div class="mw-intro">${c.intro}</div>` : ''}
          ${c.sections.map((s, j) => `<section class="mw-sec" id="mw-${s.id}" data-sec="${s.id}"><h3><span>${k + 1}.${j + 1}</span> ${esc(s.title)}</h3>${s.html}</section>`).join('')}
        </div>
      </article>`).join('') + `<p class="mw-foot">คู่มือระบบ SLTS เวอร์ชัน ${esc(data.version)} · ศาลจังหวัดอุดรธานี</p>`;
    // รูปภาพ: แตะเพื่อดูขนาดเต็ม
    root.querySelectorAll('.mw-fig img').forEach((img) => img.addEventListener('click', () => window.open(img.src, '_blank', 'noopener')));
    applySearch();
    watchScroll();
  }

  function applySearch() {
    const q = query.toLowerCase();
    let hits = 0;
    root.querySelectorAll('.mw-sec').forEach((s) => {
      const on = !q || s.textContent.toLowerCase().includes(q);
      s.classList.toggle('mw-hide', !on);
      if (on && q) hits += 1;
    });
    root.querySelectorAll('.mw-ch').forEach((c) => {
      const any = !q || c.querySelector('.mw-sec:not(.mw-hide)') || (c.querySelector('.mw-intro') && c.querySelector('.mw-intro').textContent.toLowerCase().includes(q));
      c.classList.toggle('mw-hide', !any);
    });
    root.querySelectorAll('#mwToc a[data-sec]').forEach((a) => {
      const s = root.querySelector(`#mw-${a.dataset.sec}`);
      a.classList.toggle('mw-hide', !!(s && s.classList.contains('mw-hide')));
    });
    let note = root.querySelector('.mw-searchnote');
    if (q) {
      if (!note) { note = document.createElement('p'); note.className = 'mw-searchnote'; root.querySelector('#mwContent').prepend(note); }
      note.textContent = hits ? `พบ "${query}" ใน ${hits} หัวข้อ` : `ไม่พบ "${query}" ในคู่มือ`;
    } else if (note) note.remove();
  }

  function watchScroll() {
    if (spy) spy.disconnect();
    if (!('IntersectionObserver' in window)) return;
    spy = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const id = en.target.dataset.sec;
        root.querySelectorAll('#mwToc a.active').forEach((a) => a.classList.remove('active'));
        const a = root.querySelector(`#mwToc a[data-sec="${id}"]`);
        if (a) { a.classList.add('active'); const toc = root.querySelector('.mw-toc'); if (toc && toc.scrollHeight > toc.clientHeight) { const r = a.getBoundingClientRect(); const tr = toc.getBoundingClientRect(); if (r.top < tr.top || r.bottom > tr.bottom) a.scrollIntoView({ block: 'nearest' }); } }
      });
    }, { root, rootMargin: '0px 0px -75% 0px', threshold: 0 });
    root.querySelectorAll('.mw-sec').forEach((s) => spy.observe(s));
  }

  function go(id, smooth) {
    if (!root) return;
    let el = root.querySelector(`#mw-${id}`);
    if (!el && /^ch\d/.test(id)) { // อยู่นอกตัวกรอง → แสดงทุกบท
      view = 'all'; render(); el = root.querySelector(`#mw-${id}`);
    }
    if (!el) return;
    const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 12;
    root.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
    try { history.replaceState(history.state, '', `#manual/${id}`); } catch (_) {}
  }

  function place() {
    if (!root) return;
    const hdr = document.querySelector('body > header');
    const inSidebar = html.classList.contains('pc-sidebar');
    root.classList.toggle('mw-inset', inSidebar);
    root.style.top = inSidebar && hdr ? `${hdr.offsetHeight}px` : '';
    root.style.setProperty('--mw-top', inSidebar && hdr ? `${hdr.offsetHeight}px` : '0px');
  }

  function setTitle() {
    const t = document.getElementById('pcPageTitle');
    if (t) t.innerHTML = '<span class="pt-sec">ระบบจัดเก็บพิกัดและรายงานผลการส่งหมาย · ช่วยเหลือ</span><b>คู่มือการใช้งาน</b>';
    const b = document.getElementById('sbManual');
    if (b) b.classList.add('active');
  }

  function wrapBack() {
    if (backWrapped) return;
    const prev = window.sltsHandleBack;
    window.sltsHandleBack = function () {
      if (isOpen()) {
        const pop = window.Swal && Swal.isVisible && Swal.isVisible();
        if (!pop) { close(); return true; }
      }
      return typeof prev === 'function' ? prev.apply(this, arguments) : false;
    };
    backWrapped = true;
  }

  const isOpen = () => !!(root && root.classList.contains('open'));

  async function open(target) {
    try {
      if (!data) {
        if (window.Swal) Swal.fire({ title: 'กำลังเปิดคู่มือ...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        await load();
        if (window.Swal) Swal.close();
      }
    } catch (e) {
      if (window.Swal) Swal.fire({ icon: 'error', title: 'เปิดคู่มือไม่สำเร็จ', text: 'ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่', confirmButtonColor: '#0b2a5e' });
      return;
    }
    try { view = localStorage.getItem(VKEY) || view; } catch (_) {}
    if (!data.views.some((v) => v.id === view)) view = 'all';
    build();
    if (!root.dataset.rendered) { render(); root.dataset.rendered = '1'; }
    place();
    root.classList.add('open');
    html.classList.add('slts-manual-open');
    setTitle();
    wrapBack();
    if (target) setTimeout(() => go(target, false), 30);
    else { root.scrollTop = 0; try { history.replaceState(history.state, '', '#manual'); } catch (_) {} }
  }

  function close() {
    if (!isOpen()) return;
    root.classList.remove('open');
    html.classList.remove('slts-manual-open');
    const b = document.getElementById('sbManual');
    if (b) b.classList.remove('active');
    if (/^#manual/.test(location.hash)) { try { history.replaceState(history.state, '', location.pathname + location.search); } catch (_) {} }
    if (window.SltsSidebar && typeof SltsSidebar.sync === 'function') SltsSidebar.sync();
  }

  // สลับไปหน้าอื่นจากเมนู → ปิดคู่มือ
  function hookSwitch() {
    const orig = window.switchTab;
    if (typeof orig !== 'function' || orig.__mwHooked) return;
    const w = function () { close(); return orig.apply(this, arguments); };
    Object.keys(orig).forEach((k) => { w[k] = orig[k]; });
    w.__mwHooked = true;
    window.switchTab = w;
  }

  function init() {
    hookSwitch();
    document.addEventListener('click', (e) => {
      if (!isOpen()) return;
      const b = e.target.closest('#pcSidebar button, #desktopNavTabs button');
      if (b && b.id !== 'sbManual' && !b.classList.contains('sb-collapse')) close();
    }, true);
    window.addEventListener('resize', () => { if (isOpen()) place(); });
    if (window.MutationObserver) new MutationObserver(() => { if (isOpen()) place(); }).observe(html, { attributes: true, attributeFilter: ['class'] });
    const m = /^#manual(?:\/([A-Za-z0-9-]+))?$/.exec(location.hash || '');
    if (m) setTimeout(() => open(m[1]), 600);
  }

  window.SltsManual = { open, close, isOpen };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
