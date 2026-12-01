/**
 * SLTS v2.9.0 — วงจรการทำงานของแอปมือถือ (พักแอป / กลับเข้าแอป) + GPS แม่นยำ
 *
 * พักแอป (สลับแอป/ปิดจอ):
 *   - หยุด GPS (watch) ทันที, ปิดตัวอ่านลายน้ำ (OCR) คืนหน่วยความจำ
 *   - กล้องถูกพักโดย app.js อยู่แล้ว
 * กลับเข้าแอป:
 *   - ทำทีละขั้นแบบเบา: กล้อง → GPS → (หลัง 0.8 วิ) ซิงค์เซิร์ฟเวอร์ครั้งเดียว → ส่งคิวที่ค้าง
 *   - เดิม 3 ส่วนต่างคนต่างยิงคำขอเดียวกันซ้ำ และกล้องถูกสั่งเปิดซ้อนกัน 2 ทาง (ตัวเฝ้ากล้อง + ตัวฟื้นตอนกลับเข้าแอป)
 * GPS:
 *   - ระหว่างเปิดกล้องใช้ watchPosition ความแม่นยำสูงต่อเนื่อง (แทนการถามทุก 5 วิ)
 *   - ไม่ยอมให้พิกัดที่แย่กว่า (เช่น พิกัดจากเครือข่าย ±500 ม.) ทับพิกัด GPS ที่ดีกว่าที่เพิ่งได้
 */
(function () {
  'use strict';
  const SLTS = window.SLTS || (window.SLTS = {});
  const APP = () => (typeof state !== 'undefined' ? state : (window.state || null));
  const EL = () => (typeof elements !== 'undefined' ? elements : {});
  const mobile = () => (typeof window.sltsMobileLogic === 'function' ? window.sltsMobileLogic() : (SLTS.isNative || window.matchMedia('(max-width: 768px)').matches));
  const camVisible = () => { const m = document.getElementById('cameraModal'); return !!(m && !m.classList.contains('hidden')); };

  // ------------------------------------------------------------------
  // 1) คำขอเซิร์ฟเวอร์ซ้ำซ้อน → รวมเป็นครั้งเดียว (ภายใน 2.5 วิ / ระหว่างรอผล)
  // ------------------------------------------------------------------
  function coalesce(name, gap) {
    const f = window[name];
    if (typeof f !== 'function' || f.__sltsCoalesced) return;
    let inflight = null; let last = 0;
    const w = function (...args) {
      const force = args[0] === true;
      if (inflight) return inflight;
      if (!force && Date.now() - last < gap) return Promise.resolve();
      last = Date.now();
      inflight = Promise.resolve().then(() => f.apply(this, args)).finally(() => { inflight = null; });
      return inflight;
    };
    w.__sltsCoalesced = true;
    window[name] = w;
  }

  // ------------------------------------------------------------------
  // 2) เปิดกล้องได้ทีละครั้ง (กันเปิดซ้อน → กล้องค้าง/จอดำ)
  // ------------------------------------------------------------------
  function lockCamera() {
    const f = window.startCameraStream;
    if (typeof f !== 'function' || f.__sltsLocked) return;
    let inflight = null;
    const w = function (...args) {
      if (inflight) return inflight;
      inflight = Promise.resolve().then(() => f.apply(this, args)).finally(() => { setTimeout(() => { inflight = null; }, 250); });
      return inflight;
    };
    w.__sltsLocked = true;
    window.startCameraStream = w;
  }

  // ------------------------------------------------------------------
  // 3) GPS แม่นยำ: watchPosition + เลือกพิกัดที่ดีที่สุด
  // ------------------------------------------------------------------
  const gps = { watchId: null, best: null, lastUi: 0 };
  const GOOD = 25;        // ±25 ม. ถือว่าดี
  const FRESH = 20000;    // พิกัดอายุไม่เกิน 20 วิ ถือว่ายังใหม่

  /** ควรรับพิกัดใหม่นี้หรือไม่ (เทียบกับพิกัดที่ดีที่สุดล่าสุด) */
  function better(pos) {
    const b = gps.best; const acc = pos.coords.accuracy || 9999;
    if (!b) return true;
    const age = Date.now() - b.t;
    if (age > FRESH) return true;                 // ของเดิมเก่าแล้ว
    if (acc <= b.acc) return true;                // แม่นยำเท่าหรือดีกว่า
    if (acc <= GOOD && age > 5000) return true;   // ยังดีพอ และของเดิมเริ่มเก่า (กำลังเดินอยู่)
    return acc <= b.acc * 1.5 && age > 10000;
  }
  SLTS.gpsAccept = function (pos) {
    if (!pos || !pos.coords) return false;
    if (!better(pos)) return false;
    gps.best = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || 9999, t: Date.now() };
    return true;
  };

  function applyFix(pos) {
    if (!SLTS.gpsAccept(pos)) return;
    const S = APP(); const E = EL(); if (!S) return;
    S.locationSource = 'gps';
    S.lat = Number(pos.coords.latitude.toFixed(6));
    S.lng = Number(pos.coords.longitude.toFixed(6));
    S.accuracy = Math.round(pos.coords.accuracy);
    S.lastLocationTime = new Date();
    try { localStorage.setItem('slts_last_known_lat', String(S.lat)); localStorage.setItem('slts_last_known_lng', String(S.lng)); } catch (_) {}
    const locked = !!(S.attachedManualUpload && S.attachedManualUpload.attachedImage);
    if (!locked && !S.isManuallyEditedCoords) {
      const v = `${S.lat.toFixed(6)}, ${S.lng.toFixed(6)}`;
      if (E.coordinatesInput) E.coordinatesInput.value = v;
      const m = document.getElementById('m_coords'); if (m) m.value = v;
    }
    // วาดหน้าจอไม่เกินวินาทีละครั้ง (ประหยัดแบต)
    if (Date.now() - gps.lastUi > 1000) {
      gps.lastUi = Date.now();
      if (E.locationStatus) {
        E.locationStatus.textContent = `● อัปเดตล่าสุด ${S.lastLocationTime.toLocaleTimeString('th-TH')} (ความแม่นยำ ±${S.accuracy}ม.)`;
        E.locationStatus.className = 'text-xs text-emerald-600 font-medium';
      }
      try { if (typeof window.updateLiveMapHUD === 'function') window.updateLiveMapHUD(); } catch (_) {}
    }
  }
  function startWatch() {
    if (gps.watchId != null || !navigator.geolocation || !mobile() || document.hidden) return;
    try {
      gps.watchId = navigator.geolocation.watchPosition(applyFix, () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    } catch (_) { gps.watchId = null; }
  }
  function stopWatch() {
    if (gps.watchId == null) return;
    try { navigator.geolocation.clearWatch(gps.watchId); } catch (_) {}
    gps.watchId = null;
  }
  SLTS.gps = {
    start: startWatch, stop: stopWatch,
    watching: () => gps.watchId != null,
    fresh: () => !!(gps.best && Date.now() - gps.best.t < 10000),
    best: () => gps.best,
  };

  // ------------------------------------------------------------------
  // 4) พัก / กลับเข้าแอป
  // ------------------------------------------------------------------
  let hiddenAt = 0; let resumeTimer = 0;
  function onHidden() {
    hiddenAt = Date.now();
    clearTimeout(resumeTimer);
    stopWatch();
    try { if (SLTS.geo && SLTS.geo.releaseOcr) SLTS.geo.releaseOcr(); } catch (_) {}
  }
  function onVisible() {
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (camVisible()) startWatch();
    // หน้าแผนที่เปิดค้างไว้ → ปรับขนาดแผนที่ (กันแผนที่ว่าง/เทา)
    try {
      const S = APP();
      if (window.sltsRouteScreenVisible && window.sltsRouteScreenVisible() && S && S.mobileModalMapInstance && S.mobileModalMapInstance.invalidateSize) S.mobileModalMapInstance.invalidateSize();
    } catch (_) {}
    if (away < 3000) return; // สลับไปมาแป๊บเดียว ไม่ต้องซิงค์
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (document.hidden) return;
      try { if (typeof window.fetchActiveRouteFromServer === 'function') window.fetchActiveRouteFromServer(); } catch (_) {}
    }, 800);
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? onHidden() : onVisible()));
  window.addEventListener('pagehide', onHidden);

  // เปิด/ปิดกล้อง → เปิด/ปิด GPS ตาม
  function watchCameraModal() {
    const m = document.getElementById('cameraModal');
    if (!m || !window.MutationObserver) return;
    const sync = () => { if (camVisible() && !document.hidden) startWatch(); else stopWatch(); };
    new MutationObserver(sync).observe(m, { attributes: true, attributeFilter: ['class'] });
    sync();
  }

  // ------------------------------------------------------------------
  // 5) หน้าเต็มจอบังกล้อง → พักกล้องแบบเบา (หยุดภาพ/HUD, ฮาร์ดแวร์ยังเปิด กลับมาได้ทันที)
  //    เปิดค้างเกิน 20 วิ → ปิดฮาร์ดแวร์กล้อง (ประหยัดแบต/ความร้อน) กลับมาแล้วเปิดใหม่
  // ------------------------------------------------------------------
  let soft = false; let hardTimer = 0;
  SLTS.cameraCover = function (on) {
    const E = EL(); const v = E.videoPreview || document.getElementById('videoPreview');
    if (on) {
      if (!camVisible() || soft) return;
      soft = true;
      try { if (typeof stopLiveCameraHUD === 'function') stopLiveCameraHUD(); } catch (_) {}
      try { if (v && !v.paused) v.pause(); } catch (_) {}
      clearTimeout(hardTimer);
      hardTimer = setTimeout(() => { if (soft && typeof window.pauseCameraStream === 'function') { window.pauseCameraStream(); soft = 'hard'; } }, 20000);
      return;
    }
    clearTimeout(hardTimer);
    if (!soft) return;
    const was = soft; soft = false;
    if (!camVisible() || document.hidden) return;
    if (window.sltsRouteScreenVisible && window.sltsRouteScreenVisible()) return; // หน้าแผนที่บังกล้องอยู่ (หน้าแผนที่จัดการกล้องเอง)
    if (was === 'hard') { if (typeof window.resumeCameraStream === 'function') window.resumeCameraStream(); return; }
    try { if (v) { v.style.display = ''; const p = v.play(); if (p && p.catch) p.catch(() => {}); } } catch (_) {}
    try { if (typeof startLiveCameraHUD === 'function') startLiveCameraHUD(); } catch (_) {}
  };

  function install() {
    coalesce('fetchActiveRouteFromServer', 2500);
    coalesce('checkHandoffForCurrentUser', 2500);
    lockCamera();
    watchCameraModal();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();

// v2.9.1: จำเวลาที่ผู้ใช้แก้ฟอร์มเอง (แยกจากระบบเปลี่ยนค่า) — ใช้ตรวจก่อนบันทึกภาพว่าฟอร์มตรงกับหมายที่เลือก
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!e.isTrusted || !t || !/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
  try { const S = (typeof state !== 'undefined' ? state : window.state); if (S) S.formTouchedAt = Date.now(); } catch (_) {}
}, true);
