/**
 * SLTS v2.8.0 — แผนที่เส้นทางส่งหมาย (มือถือ) แบบหน้าเต็มจอ
 *
 * เดิมเป็นหน้าต่าง SweetAlert: เปิดทุกครั้งต้องสร้างหน้าต่าง + แผนที่ + รายการใหม่ทั้งหมด (จอดำค้าง)
 * ตอนนี้: หน้าเต็มจอที่สร้างครั้งเดียวและเก็บไว้ในหน่วยความจำ — ย้อนกลับมาแสดงทันที
 *  - วาดรายการใหม่เฉพาะเมื่อข้อมูลเปลี่ยน (เส้นทาง / สถานะส่ง / คิวอัปโหลด / ข้อมูลประวัติ)
 *  - แผนที่ไม่ถูกทำลาย, เส้นทางถนนจำไว้ตามชุดจุด (initMobileModalMapInstance)
 *  - ปุ่มย้อนกลับบนหัวหน้า + ปุ่มย้อนกลับของเครื่อง (window.sltsHandleBack ← MainActivity) + ปุ่มย้อนกลับของเบราว์เซอร์
 *  - หน้าต่างอื่น (ดูภาพ / แก้ไข) ยังซ้อนด้านบนได้ตามเดิม
 */
(function () {
  'use strict';
  const APP = () => (typeof state !== 'undefined' ? state : (window.state || null));
  const isNative = () => Boolean(window.SLTS && SLTS.isNative);
  let screen = null;
  let visible = false;
  let listDirty = true;
  let lastListSig = '';
  let histPushed = false;

  function buildScreen() {
    if (screen) return screen;
    screen = document.createElement('div');
    screen.id = 'sltsRouteScreen';
    screen.className = 'slts-rs';
    screen.hidden = true;
    screen.setAttribute('role', 'dialog');
    screen.setAttribute('aria-label', 'แผนที่เส้นทางส่งหมาย');
    screen.innerHTML = `
      <header class="slts-rs-head">
        <button type="button" class="slts-rs-ic" data-rs="back" aria-label="ย้อนกลับ"><i class="fa-solid fa-arrow-left"></i></button>
        <div class="slts-rs-title"><b>แผนที่เส้นทางส่งหมาย</b><span id="mobileRouteStopCountText">-</span></div>
        <button type="button" class="slts-rs-ic" id="btnMobileIssuedRoute" data-rs="issued" aria-label="ดึงรายการจ่ายหมาย" title="ดึงรายการจ่ายหมายที่ยังไม่ส่ง"><i class="fa-solid fa-file-import"></i></button>
        <button type="button" class="slts-rs-ic" data-rs="retry" aria-label="ตรวจสอบเพื่ออัปโหลดใหม่" title="ตรวจสอบเพื่ออัปโหลดใหม่"><i class="fa-solid fa-cloud-arrow-up"></i><span class="slts-rs-dot" data-rs="queue" hidden></span></button>
        <button type="button" class="slts-rs-ic" data-rs="nav" aria-label="นำทางทั้งหมด" title="นำทางทั้งหมดใน Google Maps"><i class="fa-solid fa-diamond-turn-right"></i></button>
      </header>
      <div class="slts-rs-map">
        <div id="mobileModalLeafletMap" class="w-full h-full z-0"></div>
        <button type="button" class="slts-rs-fab" data-rs="center" aria-label="จัดกึ่งกลางแผนที่"><i class="fa-solid fa-location-crosshairs"></i></button>
        <button type="button" class="slts-rs-fab slts-rs-fab2" data-rs="share" aria-label="แชร์เส้นทาง"><i class="fa-solid fa-share-nodes"></i></button>
      </div>
      <div class="slts-route-search">
        <div class="box"><i class="fa-solid fa-magnifying-glass" style="color:#9ca3af"></i>
          <input id="mobileRouteSearchInput" type="search" enterkeyhint="search" autocomplete="off" placeholder="ค้นหาเลขคดี / ผู้รับ / ที่อยู่">
          <button type="button" id="mobileRouteSearchClear" class="clr" aria-label="ล้างคำค้นหา" style="visibility:hidden"><i class="fa-solid fa-circle-xmark"></i></button></div>
        <div class="chips"><button type="button" class="chip" data-f="todo">ยังไม่ส่ง</button><button type="button" class="chip" data-f="nopin">ไม่มีหมุด</button></div>
      </div>
      <div id="mobileRouteSearchCount" class="slts-route-search-count" hidden></div>
      <div id="mobileMapRouteStopsList" class="slts-rs-list"></div>`;
    document.body.appendChild(screen);
    screen.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rs]'); if (!b) return;
      const a = b.dataset.rs;
      if (a === 'back') hide();
      else if (a === 'issued') window.sltsEnsureMobileIssuedRoute({ manual: true, fresh: true }).then((c) => { if (c) refresh(true); });
      else if (a === 'retry' && typeof window.triggerCheckAndRetryUploads === 'function') window.triggerCheckAndRetryUploads();
      else if (a === 'nav' && typeof window.openFullRouteInGoogleMaps === 'function') window.openFullRouteInGoogleMaps();
      else if (a === 'center' && typeof window.centerMobileModalMap === 'function') window.centerMobileModalMap();
      else if (a === 'share' && typeof window.openShareRouteModal === 'function') window.openShareRouteModal();
    });
    // ช่องค้นหา: เลื่อนให้เห็นเมื่อแป้นพิมพ์ขึ้น
    screen.addEventListener('focusin', (e) => { if (e.target.id === 'mobileRouteSearchInput') screen.classList.add('typing'); });
    screen.addEventListener('focusout', (e) => { if (e.target.id === 'mobileRouteSearchInput') setTimeout(() => screen.classList.remove('typing'), 150); });
    if (typeof window.sltsBindRouteSearch === 'function') window.sltsBindRouteSearch();
    return screen;
  }

  /** ลายเซ็นข้อมูลที่มีผลต่อรายการ — ไม่เปลี่ยน = ไม่ต้องวาดใหม่ */
  function listSig() {
    const S = APP() || {};
    const uid = String((S.currentUser && S.currentUser.username) || '').trim().toLowerCase();
    let route = '', status = '', queue = '';
    try {
      route = localStorage.getItem('slts_user_route_' + uid) || localStorage.getItem('slts_device_handoff_' + uid) || '';
      status = localStorage.getItem('slts_route_stop_status_' + uid) || '';
      const q = typeof window.getBackgroundQueue === 'function' ? window.getBackgroundQueue() : [];
      queue = q.map((x) => x.id + ':' + x.status).join(',');
    } catch (_) {}
    const rows = Array.isArray(S.allSheetRows) ? S.allSheetRows : [];
    return [route.length, route.slice(-120), status.length, status.slice(-80), queue, rows.length, (rows[rows.length - 1] || {})._id || ''].join('|');
  }

  function updateHeader() {
    const S = APP() || {};
    const stops = S.currentRouteStops || [];
    let dist = 0; stops.forEach((s) => { if (s.legDistanceKm) dist += s.legDistanceKm; });
    const d = S.calculatedRoadDistanceKm || dist;
    const done = stops.filter((s) => s.deliveryStatus === 'uploaded' || s.deliveryStatus === 'captured_offline').length;
    const el = document.getElementById('mobileRouteStopCountText');
    if (el) el.textContent = stops.length ? `${stops.length} จุด · ส่งแล้ว ${done}${d > 0 ? ` · ${Number(d).toFixed(1)} กม.` : ''}` : 'ยังไม่มีรายการ';
    const q = typeof window.getBackgroundQueue === 'function' ? window.getBackgroundQueue().filter((x) => x.status !== 'failed').length : 0;
    const dot = screen && screen.querySelector('[data-rs="queue"]');
    if (dot) { dot.hidden = !q; dot.textContent = q > 9 ? '9+' : String(q); }
  }

  // ---- หุ้มฟังก์ชันเดิม: ไม่วาดขณะซ่อน / ไม่วาดซ้ำเมื่อข้อมูลเดิม ----
  const origRender = window.renderMobileRouteList;
  if (typeof origRender === 'function') {
    window.renderMobileRouteList = function (opts) {
      if (screen && !visible) { listDirty = true; return; }
      const box = document.getElementById('mobileMapRouteStopsList');
      const sig = listSig();
      if (box && !(opts && opts.force) && !listDirty && sig === lastListSig && box.childElementCount) { updateHeader(); return; }
      const out = origRender.apply(this, arguments);
      lastListSig = listSig(); listDirty = false;
      updateHeader();
      return out;
    };
  }
  const origInitMap = window.initMobileModalMapInstance;
  if (typeof origInitMap === 'function') {
    window.initMobileModalMapInstance = function () {
      if (screen && !visible) return;
      return origInitMap.apply(this, arguments);
    };
  }

  function refresh(force) {
    window.renderMobileRouteList(force ? { force: true } : undefined);
    window.initMobileModalMapInstance();
    if (window.mobileModalMap) { try { window.mobileModalMap.invalidateSize(); } catch (_) {} }
  }

  function show() {
    const S = APP();
    const loggedIn = S && S.currentUser && S.currentUser.role && S.currentUser.role !== 'guest';
    if (!loggedIn) return origShow ? origShow.apply(this, arguments) : undefined; // หน้าแจ้งให้เข้าสู่ระบบเดิม
    buildScreen();
    if (typeof window.pauseCameraStream === 'function') window.pauseCameraStream();
    const first = !visible;
    if (first) {
      visible = true;
      screen.hidden = false;
      document.documentElement.classList.add('slts-rs-open');
      if (!isNative()) { try { history.pushState({ sltsRouteScreen: 1 }, ''); histPushed = true; } catch (_) {} }
    }
    // แสดงหน้าก่อน แล้วค่อยวาด (ไม่ค้าง)
    if (listDirty && !document.querySelector('#mobileMapRouteStopsList .slts-mstop, #mobileMapRouteStopsList > div')) {
      const box = document.getElementById('mobileMapRouteStopsList');
      if (box) box.innerHTML = '<div class="p-6 text-center text-xs text-gray-500"><i class="fa-solid fa-spinner fa-spin mr-1"></i> กำลังโหลดรายการส่งหมาย…</div>';
    }
    requestAnimationFrame(() => setTimeout(() => {
      refresh(false);
      if (typeof window.sltsBindRouteSearch === 'function') window.sltsBindRouteSearch();
      if (typeof window.sltsApplyRouteSearch === 'function') window.sltsApplyRouteSearch();
    }, 0));
    if (first) {
      if (typeof window.sltsEnsureMobileIssuedRoute === 'function') {
        window.sltsEnsureMobileIssuedRoute({}).then((changed) => { if (changed && visible) refresh(true); }).catch(() => {});
      }
      if (window.SLTS && SLTS.geo && SLTS.geo.warmOcr) setTimeout(() => SLTS.geo.warmOcr(), 1500); // เตรียมตัวอ่านลายน้ำ
    }
  }

  function hide(fromPop) {
    if (!visible) return;
    visible = false;
    const qu = document.getElementById('sltsQuickUpload'); if (qu) qu.remove();
    screen.hidden = true;
    document.documentElement.classList.remove('slts-rs-open');
    const inp = document.getElementById('mobileRouteSearchInput'); if (inp) inp.blur();
    if (histPushed && !fromPop) { histPushed = false; try { history.back(); } catch (_) {} } else if (fromPop) histPushed = false;
    if (typeof window.resumeCameraStream === 'function') window.resumeCameraStream();
  }

  window.addEventListener('popstate', () => { if (visible && histPushed) hide(true); });

  const origShow = window.showMobileRouteMapModal;
  window.showMobileRouteMapModal = show;
  window.sltsCloseRouteScreen = () => hide(false);
  window.sltsRouteScreenVisible = () => visible;

  // ถ่ายภาพหมายนี้ → ไปหน้ากล้อง (ปิดหน้าแผนที่ แต่ยังเก็บไว้ กลับมาเปิดได้ทันที)
  const origLoad = window.loadRouteStopIntoSummonsFormAndCamera;
  if (typeof origLoad === 'function') {
    window.loadRouteStopIntoSummonsFormAndCamera = function () { hide(false); return origLoad.apply(this, arguments); };
  }
  // ลบจุด / แก้ไขจุด → วาดใหม่ทันที
  const origRefreshView = window.sltsRefreshMobileRouteView;
  window.sltsRefreshMobileRouteView = function () { if (visible) refresh(true); else listDirty = true; if (!screen && origRefreshView) origRefreshView(); };

  /**
   * ปุ่มย้อนกลับของเครื่อง (เรียกจาก MainActivity) — ปิดทีละชั้น: แผ่นอัปโหลด → หน้าต่าง → หน้าแผนที่
   * คืน true เมื่อจัดการแล้ว (false → ระบบทำงานปกติ)
   */
  window.sltsHandleBack = function () {
    const qu = document.getElementById('sltsQuickUpload');
    if (qu) { qu.remove(); return true; }
    const popup = window.Swal && Swal.isVisible && Swal.isVisible() && Swal.getPopup ? Swal.getPopup() : null;
    if (popup && !popup.classList.contains('swal2-toast')) {
      if (window.mobileModalStack && window.mobileModalStack.length && typeof window.handleMobileModalBackOrClose === 'function') { window.handleMobileModalBackOrClose(); return true; }
      if (typeof window.isUserOutsideAssignedProvince === 'function' && window.isUserOutsideAssignedProvince()) return true; // ล็อกหน้าค้นหา
      Swal.close(); return true;
    }
    if (visible) { hide(false); return true; }
    const form = document.querySelector('.sr-dialog');
    if (form) { const x = form.querySelector('[data-close], .sr-x'); if (x) { x.click(); return true; } }
    return false;
  };
})();
