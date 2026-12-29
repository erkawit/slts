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
  let warming = false;   // v2.8.1: เตรียมหน้าไว้ล่วงหน้า (ซ่อนแบบ visibility) — กดเปิดแล้วขึ้นทันที
  let idleTimer = 0;
  const canRender = () => visible || warming;
  const ric = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 2500 }) : (fn) => setTimeout(fn, 400);

  function buildScreen() {
    if (screen) return screen;
    screen = document.createElement('div');
    screen.id = 'sltsRouteScreen';
    screen.className = 'slts-rs slts-rs-off';
    screen.inert = true;
    screen.setAttribute('aria-hidden', 'true');
    screen.setAttribute('role', 'dialog');
    screen.setAttribute('aria-label', 'แผนที่เส้นทางส่งหมาย');
    screen.innerHTML = `
      <header class="slts-rs-head">
        <button type="button" class="slts-rs-ic" data-rs="back" aria-label="ย้อนกลับ"><i class="fa-solid fa-arrow-left"></i></button>
        <div class="slts-rs-title"><b>แผนที่เส้นทางส่งหมาย</b><span id="mobileRouteStopCountText">-</span></div>
        <button type="button" class="slts-rs-ic" id="btnMobileIssuedRoute" data-rs="issued" aria-label="ซิงค์รายการจ่ายหมาย" title="ซิงค์รายการจ่ายหมาย (ตรวจการนำเข้า/อัปเดตล่าสุด)"><i class="fa-solid fa-arrows-rotate"></i><span class="slts-rs-dot" data-rs="issuedot" hidden></span></button>
        <button type="button" class="slts-rs-ic" data-rs="retry" aria-label="ตรวจสอบเพื่ออัปโหลดใหม่" title="ตรวจสอบเพื่ออัปโหลดใหม่"><i class="fa-solid fa-cloud-arrow-up"></i><span class="slts-rs-dot" data-rs="queue" hidden></span></button>
        <button type="button" class="slts-rs-ic" data-rs="audit" aria-label="ตรวจภาพส่งหมาย" title="รีเฟรชและตรวจภาพส่งหมาย"><i class="fa-solid fa-images"></i><span class="slts-rs-dot slts-rs-dot-n" data-rs="auditdot" hidden></span></button>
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
      else if (a === 'issued') syncIssued(true);
      else if (a === 'retry' && typeof window.triggerCheckAndRetryUploads === 'function') window.triggerCheckAndRetryUploads();
      else if (a === 'audit' && typeof window.sltsOpenPhotoAudit === 'function') window.sltsOpenPhotoAudit();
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
    // v2.8.2: รวมลำดับ/ข้อมูลจุดปัจจุบัน — ถ้าเส้นทางเปลี่ยน (ซิงค์/แก้ไข) ต้องวาดใหม่ ไม่ให้ปุ่มชี้ผิดหมาย
    let h = 0; const cs = (S.currentRouteStops || []).map((x) => x ? `${x.id}~${x.locationText}~${x.deliveryStatus}~${x.lat}` : '').join('^');
    for (let i = 0; i < cs.length; i++) h = (h * 31 + cs.charCodeAt(i)) | 0;
    return [h, route.length, route.slice(-120), status.length, status.slice(-80), queue, rows.length, (rows[rows.length - 1] || {})._id || ''].join('|');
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
      if (screen && !canRender()) { listDirty = true; scheduleIdleRender(); return; }
      const box = document.getElementById('mobileMapRouteStopsList');
      const sig = listSig();
      if (box && !(opts && opts.force) && !listDirty && sig === lastListSig && box.childElementCount) { updateHeader(); return; }
      const out = origRender.apply(this, arguments);
      if (box) { lastListSig = listSig(); listDirty = false; } // ยังไม่มีหน้ารายการ = ยังไม่ได้วาดจริง (เดิมเปิดครั้งแรกแล้วค้างที่ "กำลังโหลด")
      updateHeader();
      return out;
    };
  }
  const origInitMap = window.initMobileModalMapInstance;
  if (typeof origInitMap === 'function') {
    window.initMobileModalMapInstance = function () {
      if (screen && !canRender()) { mapDirty = true; scheduleIdleRender(); return; }
      mapDirty = false;
      return origInitMap.apply(this, arguments);
    };
  }

  let mapDirty = true;
  /** ข้อมูลเปลี่ยนขณะซ่อน → วาดใหม่ตอนเครื่องว่าง (เปิดครั้งถัดไปไม่ต้องรอ) */
  function scheduleIdleRender() {
    if (!screen || visible || idleTimer) return;
    idleTimer = setTimeout(() => ric(() => {
      idleTimer = 0;
      if (visible || !screen) return;
      warming = true;
      try { if (listDirty) window.renderMobileRouteList(); if (mapDirty) window.initMobileModalMapInstance(); } catch (e) { console.warn('[RouteScreen] idle render', e); }
      warming = false;
    }), 1200);
  }

  /** เตรียมหน้าแผนที่ล่วงหน้าหลังเข้าสู่ระบบ (มือถือเท่านั้น) */
  function prewarm() {
    const S = APP();
    if (visible || !S || !S.currentUser || !S.currentUser.role || S.currentUser.role === 'guest') return false;
    buildScreen();
    warming = true;
    try {
      refresh(false);
      if (typeof window.sltsBindRouteSearch === 'function') window.sltsBindRouteSearch();
    } catch (e) { console.warn('[RouteScreen] prewarm', e); }
    warming = false;
    if (typeof window.sltsEnsureMobileIssuedRoute === 'function') {
      window.sltsEnsureMobileIssuedRoute({}).then((changed) => { if (changed) { listDirty = true; mapDirty = true; if (visible) refresh(true); else scheduleIdleRender(); } }).catch(() => {});
    }
    return true;
  }
  (function autoPrewarm() {
    const mobile = () => isNative() || window.matchMedia('(max-width: 768px)').matches;
    let tries = 0;
    const tick = () => {
      if (screen || ++tries > 40) return;
      if (!mobile()) return setTimeout(tick, 3000);
      const S = APP();
      const ready = S && S.currentUser && S.currentUser.role && S.currentUser.role !== 'guest' && Array.isArray(S.allSheetRows) && S.allSheetRows.length;
      if (!ready) return setTimeout(tick, 1500);
      // v2.8.3: รอให้กล้องแสดงภาพก่อน (ไม่แย่งเครื่องตอนเปิดกล้อง) — เตรียมแผนที่ตอนเครื่องว่าง
      const v = document.getElementById('videoPreview');
      const camOn = document.getElementById('cameraModal') && !document.getElementById('cameraModal').classList.contains('hidden');
      if (camOn && v && v.readyState < 2 && tries < 30) return setTimeout(tick, 1500);
      setTimeout(() => ric(() => { if (!screen) prewarm(); }), 2500);
    };
    if (document.readyState === 'complete') setTimeout(tick, 2000); else window.addEventListener('load', () => setTimeout(tick, 2000));
  })();
  window.sltsPrewarmRouteScreen = prewarm;

  function refresh(force) {
    window.renderMobileRouteList(force ? { force: true } : undefined);
    window.initMobileModalMapInstance();
    if (window.mobileModalMap) { try { window.mobileModalMap.invalidateSize(); } catch (_) {} }
  }

  function show() {
    const S = APP();
    const loggedIn = S && S.currentUser && S.currentUser.role && S.currentUser.role !== 'guest';
    if (!loggedIn) return origShow ? origShow.apply(this, arguments) : undefined; // หน้าแจ้งให้เข้าสู่ระบบเดิม
    // v2.9.2: กลับมาหน้าแผนที่ = ปิดหน้าต่าง/หน้าซ้อนที่ค้างอยู่ (เช่น รายละเอียดภาพที่เปิดจากรายการ)
    try { if (window.Swal && Swal.__sltsLite && Swal.isVisible()) Swal.close(); } catch (_) {}
    const fresh = !screen;
    buildScreen();
    const first = !visible;
    if (first) {
      visible = true;
      screen.inert = false;
      screen.removeAttribute('aria-hidden');
      screen.classList.remove('slts-rs-off');
      document.documentElement.classList.add('slts-rs-open');
      // v2.15.0: เว็บที่มีตัวจัดการปุ่มย้อนกลับกลาง (slts-web-parity) ปิดหน้านี้ผ่าน sltsHandleBack แล้ว — ไม่เพิ่มประวัติซ้อน
      if (!isNative() && !window.sltsBackGuard) { try { history.pushState({ sltsRouteScreen: 1 }, ''); histPushed = true; } catch (_) {} }
    }
    if (fresh && !document.querySelector('#mobileMapRouteStopsList > *')) {
      const box = document.getElementById('mobileMapRouteStopsList');
      if (box) box.innerHTML = '<div class="p-6 text-center text-xs text-gray-500"><i class="fa-solid fa-spinner fa-spin mr-1"></i> กำลังโหลดรายการส่งหมาย…</div>';
    }
    // หน้าแสดงทันที (เตรียมไว้แล้ว) — งานอื่นทำหลังเฟรมแรก
    requestAnimationFrame(() => setTimeout(() => {
      if (!visible) return;
      if (typeof window.pauseCameraStream === 'function') window.pauseCameraStream();
      if (listDirty || mapDirty || fresh) refresh(false);
      else { updateHeader(); if (window.mobileModalMap) { try { window.mobileModalMap.invalidateSize(); } catch (_) {} } }
      if (typeof window.sltsBindRouteSearch === 'function') window.sltsBindRouteSearch();
      if (typeof window.sltsApplyRouteSearch === 'function') window.sltsApplyRouteSearch();
    }, 0));
    if (first && fresh && typeof window.sltsEnsureMobileIssuedRoute === 'function') {
      window.sltsEnsureMobileIssuedRoute({ fresh: true }).then((changed) => { if (changed && visible) refresh(true); updateSyncLine(); }).catch(() => {});
    } else setTimeout(() => syncIssued(false), 400); // เปิดหน้านี้ทุกครั้ง: ตรวจว่ามีการนำเข้า/อัปเดตใหม่หรือไม่
    startSyncLoop();
    setTimeout(updateSyncLine, 300);
    if (first && window.SLTS && SLTS.geo && SLTS.geo.warmOcr) setTimeout(() => SLTS.geo.warmOcr(), 1500); // เตรียมตัวอ่านลายน้ำ
  }

  // ------------------------------------------------------------------
  // v2.10.13: ซิงค์รายการจ่ายหมายกับเซิร์ฟเวอร์ — กดปุ่มซิงค์ / อัตโนมัติทุก 45 วิ ขณะเปิดหน้านี้ / เมื่อกลับเข้าแอป
  // ตรวจรุ่นข้อมูลแบบเบาก่อน ดึงรายการใหม่เฉพาะเมื่อมีการนำเข้า/แก้ไข/เลื่อนโซนจริง
  // ------------------------------------------------------------------
  let syncing = false; let syncTimer = 0;
  async function syncIssued(manual) {
    if (syncing || typeof window.sltsEnsureMobileIssuedRoute !== 'function') return;
    const IR = window.SLTS && SLTS.issuedRoute; if (!IR) return;
    const btn = screen && screen.querySelector('[data-rs="issued"]');
    syncing = true; if (btn && manual) btn.classList.add('slts-rs-spin');
    try {
      const changedOnServer = manual ? true : await IR.checkVersion();
      if (changedOnServer === false && !manual) return;
      if (changedOnServer === null && !manual) return;
      const changed = await window.sltsEnsureMobileIssuedRoute({ manual, fresh: true });
      if (changed) { listDirty = true; mapDirty = true; if (visible) refresh(true); else scheduleIdleRender(); }
      const ls = window.sltsLastIssuedSync || {};
      if (!manual && changed && (ls.added || ls.removed)) {
        Swal.fire({ toast: true, position: 'top', timer: 4500, showConfirmButton: false, icon: 'info',
          title: 'รายการจ่ายหมายอัปเดตแล้ว', text: [ls.added ? `เพิ่ม ${ls.added} รายการ` : '', ls.removed ? `ตัดรายการที่ส่ง/ย้ายรอบแล้ว ${ls.removed}` : ''].filter(Boolean).join(' · ') });
      }
    } catch (_) { /* ลองใหม่รอบหน้า */ } finally {
      syncing = false; if (btn) btn.classList.remove('slts-rs-spin');
      updateSyncLine();
      // v2.10.15: ปุ่มแผนที่ (หน้ากล้อง) แสดงจำนวนหมายตามรายการล่าสุด
      if (typeof window.updateMobileRouteMapButtonBadge === 'function') { try { window.updateMobileRouteMapButtonBadge(); } catch (_) {} }
    }
  }
  function updateSyncLine() {
    const IR = window.SLTS && SLTS.issuedRoute; const box = document.getElementById('mobileMapRouteStopsList');
    if (!IR || !box) return;
    let el = document.getElementById('sltsIssuedSyncLine');
    if (!el) { el = document.createElement('div'); el.id = 'sltsIssuedSyncLine'; el.className = 'slts-sync-line'; box.parentNode.insertBefore(el, box); }
    const si = IR.syncInfo(); const t = si.at ? new Date(si.at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '-';
    el.innerHTML = `<i class="fa-solid fa-arrows-rotate"></i> ซิงค์รายการจ่ายหมายล่าสุด ${t} น. · ในบัญชี ${si.count} · ยังไม่ส่ง ${si.pending}<span class="slts-sync-btns"><button type="button" class="xls" onclick="window.sltsImportIssuedExcel()" aria-label="อัปเดตรายการจ่ายหมายจากไฟล์ Excel"><i class="fa-solid fa-file-excel"></i> Excel</button><button type="button" onclick="window.sltsSyncIssuedNow()">ซิงค์ตอนนี้</button></span>`;
  }
  window.sltsSyncIssuedNow = () => syncIssued(true);
  function startSyncLoop() {
    clearInterval(syncTimer);
    syncTimer = setInterval(() => { if (visible && !document.hidden) syncIssued(false); }, 45000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && screen) setTimeout(() => syncIssued(false), 800); });
  window.addEventListener('online', () => { if (screen) syncIssued(false); });

  function hide(fromPop) {
    if (!visible) return;
    visible = false;
    clearInterval(syncTimer);
    const qu = document.getElementById('sltsQuickUpload'); if (qu) qu.remove();
    screen.classList.add('slts-rs-off');
    screen.inert = true;
    screen.setAttribute('aria-hidden', 'true');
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
    window.loadRouteStopIntoSummonsFormAndCamera = async function (stopIndex) {
      hide(false);
      const out = await origLoad.apply(this, arguments);
      try { showCamTarget(stopIndex); } catch (e) { console.warn('[CamTarget]', e); }
      return out;
    };
  }

  // ---------------------------------------------------------------
  // v2.8.1: การ์ดรายละเอียดหมายบนหน้ากล้อง (ถ่ายภาพหมายนี้จากรายการ)
  //  เลขคดี · ประเภทหมาย · ผู้รับ · ที่ตั้งตามบัญชีจ่ายหมาย · สถานะ — ย่อ/ขยายได้, ถ่ายเสร็จแสดง "ถัดไป"
  // ---------------------------------------------------------------
  let camStopId = null, camTimer = 0;
  const escH = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function camStops() { const S = APP() || {}; return S.currentRouteStops || []; }
  function findStopIdx(id) { return camStops().findIndex((s) => s && s.id === id); }
  const isDone = (s) => s && (s.deliveryStatus === 'uploaded' || s.deliveryStatus === 'captured_offline');
  const samePlace = (a, b) => Boolean(window.sltsSamePersonHouse && window.sltsSamePersonHouse(a, b));
  /** หมายถัดไปที่ยังไม่ถ่าย: ผู้รับชื่อเดียวกันและบ้านเดียวกัน 100% ก่อน ถ้าไม่มีใช้ลำดับเส้นทาง */
  function nextPending(fromIdx) {
    const st = camStops(); const cur = st[fromIdx];
    let first = -1;
    for (let k = 1; k <= st.length; k++) {
      const i = (fromIdx + k) % st.length; const s = st[i];
      if (!s || !s.caseNumber || s.isStart || isDone(s)) continue;
      if (samePlace(cur, s)) return i;
      if (first < 0) first = i;
    }
    return first;
  }
  function camVisible() { const m = document.getElementById('cameraModal'); return !!(m && !m.classList.contains('hidden')); }
  function renderCamTarget() {
    const idx = findStopIdx(camStopId);
    let card = document.getElementById('sltsCamTarget');
    if (idx < 0 || !camVisible()) {
      if (card) card.remove();
      const cm = document.getElementById('cameraModal'); if (cm) { cm.classList.remove('has-ct'); cm.style.removeProperty('--ct-h'); }
      clearInterval(camTimer); camTimer = 0; return;
    }
    const s = camStops()[idx];
    if (!card) {
      card = document.createElement('div'); card.id = 'sltsCamTarget'; card.className = 'slts-ct';
      card.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ct]'); if (!b) { card.classList.toggle('min'); return; }
        e.stopPropagation();
        const a = b.dataset.ct;
        if (a === 'min') card.classList.toggle('min');
        else if (a === 'map') { if (typeof window.closeCameraModal === 'function') window.closeCameraModal(); show(); }
        else if (a === 'next') { const n = nextPending(findStopIdx(camStopId)); if (n >= 0) window.loadRouteStopIntoSummonsFormAndCamera(n); }
      });
      const cm = document.getElementById('cameraModal');
      cm.appendChild(card);
      cm.classList.add('has-ct');
      // ดันเข็มทิศ/ปุ่ม GPS ลงใต้การ์ด (ไม่ทับกัน)
      const fit = () => { const h = card.isConnected ? Math.round(card.getBoundingClientRect().height + 8) : 0; cm.style.setProperty('--ct-h', h + 'px'); };
      if (window.ResizeObserver) new ResizeObserver(fit).observe(card); else setTimeout(fit, 50);
    }
    const done = isDone(s);
    const n = done ? nextPending(idx) : -1;
    const nx = n >= 0 ? camStops()[n] : null;
    const sig = [s.id, done, n].join('|');
    if (card.dataset.sig === sig) return;
    card.dataset.sig = sig;
    const pos = camStops().filter((x) => x && x.caseNumber && !x.isStart);
    const order = pos.indexOf(s) + 1;
    const role = s.recipient && window.sltsRoleOf ? sltsRoleOf(s.recipient) : '';
    card.classList.toggle('done', done);
    card.innerHTML = `
      <div class="slts-ct-top">
        <span class="slts-ct-no">${order > 0 ? order : '•'}</span>
        <b class="slts-ct-case">${escH(s.caseNumber)}</b>
        ${done ? '<span class="slts-ct-ok"><i class="fa-solid fa-circle-check"></i> ถ่ายแล้ว</span>' : ''}
        <button type="button" class="slts-ct-ic" data-ct="map" aria-label="กลับแผนที่"><i class="fa-solid fa-map-location-dot"></i></button>
        <button type="button" class="slts-ct-ic" data-ct="min" aria-label="ย่อ/ขยาย"><i class="fa-solid fa-chevron-up"></i></button>
      </div>
      <div class="slts-ct-body">
        ${role || s.summonType ? `<div class="slts-ct-sub">${role ? `<span class="slts-ct-role">${escH(role)}</span>` : ''}${s.summonType ? `<span class="slts-ct-tag">${escH(s.summonType)}</span>` : ''}</div>` : ''}
        ${s.recipient ? `<div class="slts-ct-recip"><i class="fa-solid fa-user"></i> ผู้รับหมาย: <b>${escH(s.recipient)}</b></div>` : ''}
        <div><i class="fa-solid fa-location-dot"></i> ${escH(s.locationText || '-')}</div>
        ${s.lat ? '' : '<div class="slts-ct-warn"><i class="fa-solid fa-circle-exclamation"></i> ยังไม่มีหมุด — ถ่ายแล้วระบบปักหมุดจากตำแหน่งที่ถ่าย</div>'}
        ${nx ? `<button type="button" class="slts-ct-next" data-ct="next"><i class="fa-solid fa-forward"></i> หมายถัดไป: ${escH(nx.caseNumber)}${samePlace(s, nx) ? '<small class="slts-ct-same">ผู้รับและบ้านเดียวกัน</small>' : ''}</button>` : ''}
      </div>`;
  }
  function showCamTarget(stopIndex) {
    const s = camStops()[typeof stopIndex === 'number' ? stopIndex : 0];
    if (!s) return;
    camStopId = s.id;
    const old = document.getElementById('sltsCamTarget'); if (old) { old.dataset.sig = ''; old.classList.remove('min'); }
    renderCamTarget();
    clearInterval(camTimer);
    camTimer = setInterval(renderCamTarget, 1200);
  }
  window.sltsShowCameraTarget = showCamTarget;
  // ลบจุด / แก้ไขจุด → วาดใหม่ทันที
  const origRefreshView = window.sltsRefreshMobileRouteView;
  window.sltsRefreshMobileRouteView = function () { if (visible) { refresh(true); updateSyncLine(); } else { listDirty = true; mapDirty = true; scheduleIdleRender(); } if (!screen && origRefreshView) origRefreshView(); };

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
