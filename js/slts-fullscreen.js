/**
 * SLTS v2.8.1 — หน้าต่าง SweetAlert บนมือถือ → หน้าเต็มจอแบบแอปมือถือ
 *
 * ทุกหน้าต่างที่ไม่ใช่ toast (ทั้งระบบ ~270 จุด) ถูกแปลงอัตโนมัติ ไม่ต้องแก้ทีละจุด:
 *  - หน้าต่างที่มีเนื้อหา (ฟอร์ม / ตาราง / รายการ / ภาพ / ข้อความยาว) → หน้าเต็มจอ มีแถบหัว + ปุ่มย้อนกลับ
 *    ปุ่มยืนยันอยู่ล่างจอ (ไม่ถูกแป้นพิมพ์บัง) เนื้อหาเลื่อนได้ เปิดแบบเลื่อนเข้าจากขวา
 *  - ยืนยัน/แจ้งเตือนสั้น ๆ และหน้าต่างรอโหลด → แผ่นล่างจอ (bottom sheet) แบบ Android
 *  - ปุ่มย้อนกลับของเครื่องปิดหน้าได้ (window.sltsHandleBack)
 * คอมพิวเตอร์ยังเป็นหน้าต่างแบบเดิม
 */
(function () {
  'use strict';
  const isNative = () => Boolean(window.SLTS && SLTS.isNative);
  const isMobile = () => isNative() || window.matchMedia('(max-width: 768px)').matches;
  // หน้าต่างที่มีรูปแบบเฉพาะของตัวเองอยู่แล้ว — ไม่แปลง
  const SKIP = /slts-mobile-search|transparent-swal|slts-image-preview|slts-qu-toast|slts-sheet|slts-no-fs/;
  const HEAVY = /<(input|select|textarea|table|img|ul|ol|canvas|iframe|video|form|button)\b|class="[^"]*(grid|space-y|overflow)/i;

  function clsOf(v, key) { return v && typeof v === 'object' ? String(v[key] || '') : ''; }

  function decide(o) {
    if (o.toast) return '';
    const cc = o.customClass || {};
    const all = [clsOf(cc, 'popup'), clsOf(cc, 'container'), typeof cc === 'string' ? cc : ''].join(' ');
    if (SKIP.test(all)) return '';
    const html = typeof o.html === 'string' ? o.html : (o.html ? '<div class="x">' : '');
    const text = String(o.text || '');
    if (o.input || o.imageUrl || o.html instanceof HTMLElement) return 'page';
    if (html && (html.length > 420 || HEAVY.test(html))) return 'page';
    if (text.length > 260) return 'page';
    return 'sheet';
  }

  function backAction() {
    if (window.mobileModalStack && window.mobileModalStack.length && typeof window.handleMobileModalBackOrClose === 'function') window.handleMobileModalBackOrClose();
    else Swal.close();
  }

  /** แถบหัวหน้า: ปุ่มย้อนกลับ + ชื่อหน้า (ย้ายจาก title ของหน้าต่าง) */
  function decoratePage(popup, o) {
    if (!popup || popup.querySelector(':scope > .slts-fs-bar')) return;
    const bar = document.createElement('div');
    bar.className = 'slts-fs-bar';
    const titleEl = popup.querySelector('.swal2-title');
    let title = titleEl && titleEl.style.display !== 'none' ? titleEl.textContent.trim() : '';
    const html = popup.querySelector('.swal2-html-container');
    // หน้าต่างที่มีหัว/ปุ่มปิดของตัวเองอยู่แล้ว → ใช้แถบหัวแบบเล็ก (ไม่ซ้อนชื่อ)
    // หน้าต่างที่มีแถบหัวของตัวเอง (slts-modal-header) → ใส่ปุ่มย้อนกลับลงในแถบหัวนั้น (ไม่ซ้อน 2 แถบ)
    const ownHead = html && !title && html.querySelector('.slts-modal-header, [data-fs-header]');
    if (ownHead) {
      popup.classList.add('slts-fs-own');
      const hasBack = ownHead.querySelector('[onclick*="handleMobileModalBackOrClose"],[onclick*="Swal.close"],.slts-fs-back');
      if (!hasBack) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'slts-fs-back slts-fs-back-own'; b.setAttribute('aria-label', 'ย้อนกลับ');
        b.innerHTML = '<i class="fa-solid fa-arrow-left"></i>';
        b.addEventListener('click', backAction);
        ownHead.insertBefore(b, ownHead.firstChild);
      }
      return;
    }
    bar.innerHTML = '<button type="button" class="slts-fs-back" aria-label="ย้อนกลับ"><i class="fa-solid fa-arrow-left"></i></button><div class="slts-fs-t"></div>';
    bar.querySelector('.slts-fs-t').textContent = title || '';
    if (title && titleEl) titleEl.classList.add('slts-fs-moved');
    bar.querySelector('.slts-fs-back').addEventListener('click', backAction);
    popup.insertBefore(bar, popup.firstChild);
    if (o.icon) popup.classList.add('slts-fs-has-icon');
  }

  /** แป้นพิมพ์: ให้หน้าเต็มจอสูงเท่าพื้นที่ที่เหลือ + เลื่อนช่องที่กำลังพิมพ์มาให้เห็น */
  function trackViewport() {
    const vv = window.visualViewport; if (!vv) return;
    const set = () => document.documentElement.style.setProperty('--slts-vvh', Math.round(vv.height) + 'px');
    vv.addEventListener('resize', set); set();
    document.addEventListener('focusin', (e) => {
      const t = e.target;
      if (!t || !t.closest || !t.closest('.swal2-popup.slts-fs')) return;
      if (!/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      setTimeout(() => { try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {} }, 280);
    });
  }

  function install() {
    if (typeof Swal === 'undefined' || Swal.__sltsFs) return;
    const prevFire = Swal.fire;
    Swal.fire = function (...args) {
      try {
        if (!isMobile() || (this && this.__sltsMixinToast)) return prevFire.apply(this, args);
        let o = args[0];
        if (!o || typeof o !== 'object') o = { title: args[0], text: args[1], icon: args[2] };
        else o = Object.assign({}, o);
        const base = (this && this.__sltsMixinParams) || {};
        const merged = Object.assign({}, base, o);
        const mode = decide(merged);
        if (!mode) return prevFire.call(this, o);
        const cc = Object.assign({}, typeof base.customClass === 'object' ? base.customClass : {}, typeof o.customClass === 'object' ? o.customClass : {});
        cc.container = ((cc.container || '') + ' slts-fs-c slts-fs-c-' + mode).trim();
        cc.popup = ((cc.popup || '') + (mode === 'page' ? ' slts-fs' : ' slts-fs-sheet')).trim();
        o.customClass = cc;
        if (!o.showClass) o.showClass = { popup: mode === 'page' ? 'slts-fs-in' : 'slts-sh-in', backdrop: 'swal2-backdrop-show' };
        if (!o.hideClass) o.hideClass = { popup: mode === 'page' ? 'slts-fs-out' : 'slts-sh-out', backdrop: 'swal2-backdrop-hide' };
        if (mode === 'page') {
          const userOpen = o.didOpen;
          o.didOpen = function (popup) {
            try { decoratePage(popup, merged); } catch (_) {}
            if (typeof userOpen === 'function') return userOpen.apply(this, arguments);
          };
          o.heightAuto = false;
        }
        return prevFire.call(this, o);
      } catch (e) {
        console.warn('[FullScreen] fallback', e);
        return prevFire.apply(this, args);
      }
    };
    Swal.__sltsFs = true;
    trackViewport();
  }
  install();
  document.addEventListener('DOMContentLoaded', install);
  window.sltsFullscreenDialogs = { isMobile, decide };
})();
