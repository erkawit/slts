/**
 * js/pc-sidebar.js — เมนูด้านข้าง (Sidebar) สำหรับโหมด PC / แท็บเล็ตโหมด PC
 *
 * ย้ายปุ่มแท็บเดิม (id/onclick/สิทธิ์ซ่อน-แสดงของ app.js ทำงานเหมือนเดิม) ไปไว้ในแถบด้านซ้าย
 * จัดเป็นกลุ่ม + เมนูย่อยของ "รายงานผลหมาย" + ย่อเหลือไอคอนได้ (จำค่าไว้ในเครื่อง)
 * มือถือ และจอ PC ที่แคบกว่า 850px ใช้เมนูแบบเดิม
 */
(function () {
  'use strict';
  const MIN_WIDTH = 850;
  const KEY = 'slts_sidebar_collapsed';
  // v2.17.0: เรียงตามลำดับงาน — เตรียมข้อมูลส่งหมาย (หน้าแรก) → งานส่งหมาย → ผู้ดูแลระบบ → ช่วยเหลือ
  const GROUPS = [
    { label: 'เตรียมข้อมูลส่งหมาย', icon: 'fa-folder-open', ids: ['tabBtnRouteBatch', 'tabBtnReport', 'tabBtnZones', 'tabBtnRates'], sub: true },
    { label: 'งานส่งหมาย', icon: 'fa-paper-plane', ids: ['tabBtnForm', 'tabBtnTable', 'tabBtnMap'] },
    { label: 'ผู้ดูแลระบบ', icon: 'fa-user-shield', ids: ['tabBtnUsers', 'tabBtnSrSettings'] },
    { label: 'ช่วยเหลือ', icon: 'fa-circle-question', extras: [
      { id: 'sbManual', icon: 'fa-solid fa-book-open', text: 'คู่มือการใช้งาน', run: () => window.SltsManual && window.SltsManual.open() },
      { id: 'pcSidebarApk', icon: 'fa-brands fa-android', text: 'ดาวน์โหลดแอป Android', webOnly: true, run: () => window.SltsApk && window.SltsApk.open() },
    ] },
  ];
  const isNative = () => Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  // v2.11.0: โซนจ่ายหมาย (ทุกคน) / ผู้ลงนามและตั้งค่า + อัตราค่านำหมาย (ผู้ดูแลระบบ) แยกเป็นเมนูหลัก
  const REPORT_SUBS = [
    ['issued', 'fa-clock-rotate-left', 'ประวัติรายงานหมาย'],
    ['memos', 'fa-file-invoice', 'บันทึกข้อความ / ใบสำคัญ'],
  ];

  const html = document.documentElement;
  const isPcMode = () => (typeof window.isMobileView === 'function' ? !window.isMobileView() : html.getAttribute('data-device-mode') !== 'mobile');
  let aside = null;

  function build() {
    if (aside) return aside;
    aside = document.createElement('aside');
    aside.id = 'pcSidebar';
    aside.setAttribute('aria-label', 'เมนูหลัก');
    aside.innerHTML = `
      <div class="sb-brand" role="button" tabindex="0" title="หน้าแรก (รายงานหมาย)">
        <img src="img/logo.png" alt="">
        <div class="sb-brand-text"><b>ระบบจัดเก็บพิกัดและรายงานผลการส่งหมาย</b><em>Summons Location Tracking System</em></div>
      </div>
      <div class="sb-court">ศาลจังหวัดอุดรธานี</div>
      <div class="sb-scroll" id="pcSidebarScroll"></div>
      <div class="sb-foot">
        <button type="button" class="sb-collapse" id="pcSidebarCollapse" title="ย่อ/ขยายเมนู"><i class="fa-solid fa-angles-left"></i><span>ย่อเมนู</span></button>
      </div>`;
    const scroll = aside.querySelector('#pcSidebarScroll');
    GROUPS.forEach((g) => {
      const sec = document.createElement('div');
      sec.className = 'sb-group';
      sec.innerHTML = `<div class="sb-label" title="${g.label}"><i class="fa-solid ${g.icon}"></i><span>${g.label}</span></div><div class="sb-card"></div>`;
      const card = sec.querySelector('.sb-card');
      (g.ids || []).forEach((id) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        card.appendChild(btn); // ย้ายปุ่มเดิม — onclick และการซ่อนตามสิทธิ์ยังทำงานเหมือนเดิม
        if (g.sub && id === 'tabBtnReport') {
          const ul = document.createElement('div');
          ul.className = 'sb-sub'; ul.id = 'pcSidebarReportSub';
          ul.innerHTML = REPORT_SUBS.map(([k, ic, t]) => `<button type="button" data-sb-sub="${k}" title="${t}"><i class="fa-solid ${ic}"></i><span>${t}</span></button>`).join('');
          card.appendChild(ul);
        }
      });
      (g.extras || []).forEach((x) => {
        if (x.webOnly && isNative()) return;
        const b = document.createElement('button');
        b.type = 'button'; b.id = x.id; b.className = 'sb-extra'; b.title = x.text;
        b.innerHTML = `<i class="${x.icon}"></i><span class="tab-label-text">${x.text}</span>`;
        b.addEventListener('click', x.run);
        card.appendChild(b);
      });
      scroll.appendChild(sec);
    });
    document.body.appendChild(aside);

    aside.querySelector('.sb-brand').addEventListener('click', () => {
      if (!window.switchTab) return;
      const rb = document.getElementById('tabBtnRouteBatch');
      if (rb && !rb.classList.contains('hidden') && window.sltsOpenPcHome) window.sltsOpenPcHome(); else window.switchTab('form');
    });
    aside.querySelector('#pcSidebarCollapse').addEventListener('click', () => {
      const v = !html.classList.contains('pc-sidebar-collapsed');
      try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (_) {}
      apply();
    });
    aside.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sb-sub]');
      if (!b) return;
      if (window.SltsReportUI && typeof window.SltsReportUI.openSub === 'function') window.SltsReportUI.openSub(b.dataset.sbSub);
      else if (window.switchTab) window.switchTab('report');
      setTimeout(sync, 50);
    });
    // ปุ่ม/สิทธิ์เปลี่ยน → ซ่อนหัวกลุ่มที่ไม่มีปุ่ม, อัปเดตเมนูย่อย
    if (window.MutationObserver) {
      new MutationObserver(sync).observe(aside, { subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    return aside;
  }

  function updateTitle() {
    if (html.classList.contains('slts-manual-open')) return; // หน้าคู่มือกำหนดหัวเรื่องเอง
    const act = aside.querySelector('.tab-nav-btn.active');
    const tEl = document.getElementById('pcPageTitle');
    if (tEl && act) {
      const lbl = (act.querySelector('.tab-label-text') || act).textContent.trim();
      const subB = act.id === 'tabBtnReport' ? aside.querySelector('[data-sb-sub].active span') : null;
      const sec = act.closest('.sb-group') && act.closest('.sb-group').querySelector('.sb-label');
      const html2 = `<span class="pt-sec">ระบบจัดเก็บพิกัดและรายงานผลการส่งหมาย${sec ? ' · ' + sec.textContent : ''}</span><b>${lbl}${subB ? ' <i class="fa-solid fa-angle-right"></i> ' + subB.textContent : ''}</b>`;
      if (tEl.innerHTML !== html2) tEl.innerHTML = html2;
    }
  }

  let syncing = false;
  function sync() {
    if (!aside || syncing) return;
    syncing = true;
    try {
      aside.querySelectorAll('.sb-group').forEach((sec) => {
        const any = Array.from(sec.querySelectorAll('.tab-nav-btn, .sb-extra')).some((b) => !b.classList.contains('hidden'));
        sec.classList.toggle('sb-empty', !any);
      });
      const rep = document.getElementById('tabBtnReport');
      const sub = document.getElementById('pcSidebarReportSub');
      if (rep && sub) {
        const open = rep.classList.contains('active');
        sub.classList.toggle('open', open);
        const cur = (window.SltsReportUI && window.SltsReportUI.R && window.SltsReportUI.R.sub) || 'issued';
        sub.querySelectorAll('[data-sb-sub]').forEach((b) => b.classList.toggle('active', open && b.dataset.sbSub === cur));
      }
      updateTitle();
      savePage();
    } finally { syncing = false; }
  }

  // v2.17.3: จำหน้าที่ใช้งานล่าสุด (ต่อผู้ใช้) — รีเฟรชแล้วกลับมาหน้าเดิม · เข้าสู่ระบบใหม่ยังเปิด "รายงานหมาย" ก่อน
  const PAGE_KEY = 'slts_pc_last_page_';
  const PAGE_MAX_AGE = 12 * 3600 * 1000; // เกิน 12 ชั่วโมง กลับไปหน้าแรก
  const curUser = () => { try { const u = (typeof state !== 'undefined' && state && state.currentUser) || null; return u && u.username && u.role !== 'guest' ? String(u.username).toLowerCase() : ''; } catch (_) { return ''; } };
  const PAGES = {
    tabBtnRouteBatch: () => window.switchTab('route_batch'),
    tabBtnReport: (sub) => window.SltsReportUI && window.SltsReportUI.openSub(['issued', 'issued_table', 'memos'].includes(sub) ? sub : 'issued'),
    tabBtnZones: () => window.SltsReportUI && window.SltsReportUI.openSub('zones'),
    tabBtnRates: () => window.SltsReportUI && window.SltsReportUI.openSub('rates'),
    tabBtnSrSettings: () => window.SltsReportUI && window.SltsReportUI.openSub('settings'),
    tabBtnForm: () => window.switchTab('form'),
    tabBtnTable: () => window.switchTab('table'),
    tabBtnMap: () => window.switchTab('map'),
    tabBtnUsers: () => window.switchTab('users'),
  };
  let lastSaved = '';
  function savePage() {
    if (!aside || html.classList.contains('slts-manual-open') || !window.__sltsPageRestored) return; // คู่มือจำผ่านลิงก์ #manual เอง
    const u = curUser(); if (!u) return;
    const act = aside.querySelector('.tab-nav-btn.active');
    if (!act || !PAGES[act.id]) return;
    const sub = act.id === 'tabBtnReport' ? ((window.SltsReportUI && window.SltsReportUI.R && window.SltsReportUI.R.sub) || '') : '';
    const key = act.id + '|' + sub;
    if (key === lastSaved) return;
    lastSaved = key;
    try { localStorage.setItem(PAGE_KEY + u, JSON.stringify({ btn: act.id, sub, at: Date.now() })); } catch (_) {}
  }
  /** เปิดหน้าที่ใช้ล่าสุด (ไม่มี/หมดอายุ/ไม่มีสิทธิ์ → หน้าแรก "รายงานหมาย") */
  window.sltsRestorePcPage = function (tries = 0) {
    if (typeof window.switchTab !== 'function') return;
    if ((!window.switchTab.__srHooked || !window.SltsReportUI) && tries < 50) { setTimeout(() => window.sltsRestorePcPage(tries + 1), 100); return; }
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(PAGE_KEY + curUser()) || 'null'); } catch (_) {}
    const btn = saved && document.getElementById(saved.btn);
    const ok = saved && PAGES[saved.btn] && btn && !btn.classList.contains('hidden') && Date.now() - (saved.at || 0) < PAGE_MAX_AGE;
    try {
      if (ok) PAGES[saved.btn](saved.sub);
      else if (window.sltsOpenPcHome) window.sltsOpenPcHome();
    } catch (_) { if (window.sltsOpenPcHome) window.sltsOpenPcHome(); }
    window.__sltsPageRestored = true;
    if (window.sltsEndPcBoot) window.sltsEndPcBoot();
    setTimeout(sync, 60);
  };

  function apply() {
    const on = isPcMode() && window.innerWidth >= MIN_WIDTH;
    if (on) build();
    html.classList.toggle('pc-sidebar', on);
    if (!on) html.classList.remove('slts-pc-boot'); // ไม่ใช่โหมด PC → ไม่ซ่อนเนื้อหา
    let collapsed = false;
    try { collapsed = localStorage.getItem(KEY) === '1'; } catch (_) {}
    // จอแคบ (เช่นแท็บเล็ตแนวตั้งโหมด PC) ย่อเหลือไอคอนอัตโนมัติ เว้นแต่ผู้ใช้เลือกขยายไว้
    let saved = null; try { saved = localStorage.getItem(KEY); } catch (_) {}
    if (window.innerWidth < 1180 && saved === null) collapsed = true;
    html.classList.toggle('pc-sidebar-collapsed', on && collapsed);
    const cb = document.getElementById('pcSidebarCollapse');
    if (cb) cb.querySelector('span').textContent = collapsed ? 'ขยายเมนู' : 'ย่อเมนู';
    if (on) {
      // ซ่อนแถบแท็บด้านบนและเมนูแบบย่อของเดิม
      const top = document.getElementById('desktopNavCompact');
      if (top) { top.classList.add('hidden'); top.classList.remove('flex'); }
    } else if (aside) {
      // กลับไปใช้แถบด้านบน: คืนปุ่มกลับที่เดิม
      const nav = document.getElementById('desktopNavTabs');
      if (nav) aside.querySelectorAll('.tab-nav-btn').forEach((b) => nav.appendChild(b));
      aside.remove(); aside = null;
      if (typeof window.updateDesktopNavCompactState === 'function') window.updateDesktopNavCompactState();
    }
    sync();
  }

  // หลังสลับแท็บ อัปเดตสถานะเมนูย่อย
  function hookSwitch() {
    const orig = window.switchTab;
    if (typeof orig !== 'function' || orig.__sbHooked) return;
    const w = function () { const r = orig.apply(this, arguments); setTimeout(sync, 30); return r; };
    w.__sbHooked = true; w.__srHooked = orig.__srHooked;
    window.switchTab = w;
  }
  // app.js จะเรียก updateDesktopNavCompactState เมื่อขนาดจอเปลี่ยน — ถ้าใช้ sidebar ให้ข้าม
  function hookCompact() {
    const orig = window.updateDesktopNavCompactState;
    if (typeof orig !== 'function' || orig.__sbHooked) return;
    const w = function () { if (html.classList.contains('pc-sidebar')) { apply(); return; } return orig.apply(this, arguments); };
    w.__sbHooked = true;
    window.updateDesktopNavCompactState = w;
  }

  // v2.17.0: แถบหัว — บทบาทเป็นภาษาไทย + อักษรแรกของชื่อในวงกลม (เฉพาะโหมด PC)
  const ROLE_TH = { admin: 'แอดมินกลาง', local_advisor: 'แอดมินของศาล', user: 'ผู้ส่งหมาย', guest: 'ผู้เยี่ยมชม' };
  function polishUserChip() {
    const r = document.getElementById('authUserRole');
    if (r) { const k = r.textContent.trim().toLowerCase().replace(/\s+/g, '_'); if (ROLE_TH[k] && html.getAttribute('data-device-mode') === 'pc') r.textContent = ROLE_TH[k]; }
    const n = document.getElementById('authUserName');
    const av = document.querySelector('#userProfileBtn > div:first-child');
    if (n && av && html.getAttribute('data-device-mode') === 'pc') {
      const name = n.textContent.trim().replace(/^(นาย|นางสาว|นาง|น\.ส\.|ว่าที่ร้อยตรี|ว่าที่ ร\.ต\.)\s*/, '');
      const m = /[ก-ฮA-Za-z0-9]/.exec(name); const ch = m ? m[0] : ''; // ข้ามสระหน้า เ แ โ ใ ไ
      if (ch && av.dataset.initial !== ch) { av.dataset.initial = ch; av.textContent = ch; }
    }
  }

  function init() {
    hookSwitch(); hookCompact(); apply();
    polishUserChip();
    const chip = document.getElementById('userProfileBtn');
    if (chip && window.MutationObserver) new MutationObserver(() => { clearTimeout(polishUserChip.t); polishUserChip.t = setTimeout(polishUserChip, 30); }).observe(chip, { subtree: true, childList: true, characterData: true });
    let t = null;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(apply, 120); });
    // สลับโหมด PC/มือถือ (แท็บเล็ต) เปลี่ยน attribute data-device-mode
    if (window.MutationObserver) new MutationObserver(apply).observe(html, { attributes: true, attributeFilter: ['data-device-mode'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.SltsSidebar = { apply, sync };
})();
