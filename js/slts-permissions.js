/**
 * SLTS v2.8.3 — สิทธิ์ของแอป Android (กล้อง / ตำแหน่ง GPS / คลังภาพ)
 *
 * - แอปขอสิทธิ์ทั้งหมดครั้งเดียวตอนเปิดครั้งแรก (MainActivity) — หน้าเว็บไม่ถามซ้ำ
 * - ถ้าสิทธิ์ใดยังไม่ได้ / ปิด GPS ไว้: หน้าเดียวแสดงสถานะทุกสิทธิ์ พร้อมปุ่มแก้ตรงจุด
 *   (ขออนุญาตอีกครั้ง → ถ้าเคยปฏิเสธถาวร เปิดหน้าตั้งค่าแอปให้, เปิด GPS → หน้าตั้งค่าตำแหน่ง)
 * - กลับมาจากหน้าตั้งค่า → ตรวจใหม่อัตโนมัติ ครบแล้วปิดหน้าและเปิดกล้อง/หาพิกัดต่อเอง
 * - แทนหน้าแนะนำเดิมในแอป ("เปิดด้วย Chrome", "แตะแม่กุญแจที่แถบ URL") ซึ่งใช้ไม่ได้ในแอป
 * เว็บเบราว์เซอร์ใช้หน้าเดิม
 */
(function () {
  'use strict';
  const SLTS = window.SLTS || (window.SLTS = {});
  const plugin = () => (SLTS.isNative && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SltsNative) || null;
  if (!plugin()) return;

  const IOS = SLTS.platform === 'ios';
  const ROWS = [
    ['camera', 'fa-camera', 'กล้อง', 'ถ่ายภาพส่งหมายพร้อมลายน้ำ'],
    ['location', 'fa-location-crosshairs', 'ตำแหน่ง (GPS)', 'บันทึกพิกัดสถานที่ส่งหมาย'],
    ['locationService', 'fa-satellite-dish', 'บริการตำแหน่งของเครื่อง', 'เปิด GPS ที่แถบตั้งค่าด่วน'],
    ['photos', 'fa-images', 'คลังภาพ', 'แนบภาพจากเครื่อง และอ่านพิกัดในภาพ'],
  ];
  let open = false;
  let onDone = null;
  let asked = 0;

  async function status() {
    try { return await plugin().permissionStatus(); } catch (_) { return null; }
  }
  const allOk = (s) => s && s.camera && s.location && s.locationService;

  function render(s) {
    return `
      <div class="slts-perm">
        <p class="slts-perm-lead">แอปต้องใช้สิทธิ์ต่อไปนี้ — อนุญาตครั้งเดียว ครั้งต่อไปไม่ถามอีก</p>
        ${ROWS.map(([k, ic, name, why]) => {
          const ok = s ? Boolean(s[k]) : false;
          return `<div class="slts-perm-row ${ok ? 'ok' : 'no'}">
            <i class="fa-solid ${ic} slts-perm-ic"></i>
            <div class="slts-perm-t"><b>${name}</b><span>${why}${k === 'location' && ok && s && !s.preciseLocation ? ' · <em>ตำแหน่งแบบคร่าว ๆ — แนะนำเปิด "ตำแหน่งที่แน่นอน"</em>' : ''}</span></div>
            ${ok ? '<span class="slts-perm-st"><i class="fa-solid fa-circle-check"></i> พร้อม</span>'
              : `<button type="button" class="slts-perm-fix" data-fix="${k}">${k === 'locationService' ? (IOS ? 'ตั้งค่า' : 'เปิด GPS') : 'อนุญาต'}</button>`}
          </div>`;
        }).join('')}
        <p class="slts-perm-note"><i class="fa-solid fa-circle-info"></i> ${IOS
          ? 'ถ้ากด "อนุญาต" แล้วไม่มีหน้าต่างขึ้น แปลว่าเคยเลือก "ไม่อนุญาต" ไว้ — ระบบจะเปิดหน้าตั้งค่าของแอปให้ เปิด <b>กล้อง</b>, <b>ตำแหน่ง</b> (เลือก "ขณะใช้แอป" และเปิด "ตำแหน่งที่แน่นอน") และ <b>รูปภาพ</b> · ปิดบริการตำแหน่งทั้งเครื่อง: ตั้งค่า → ความเป็นส่วนตัวและความปลอดภัย → บริการหาตำแหน่ง'
          : 'ถ้ากด "อนุญาต" แล้วไม่มีหน้าต่างขึ้น แปลว่าเคยเลือก "ไม่อนุญาต" ไว้ — ระบบจะเปิดหน้าตั้งค่าแอปให้ เลือก <b>สิทธิ์</b> แล้วเปิดสิทธิ์ที่ขาด'}</p>
      </div>`;
  }

  async function fix(k) {
    const p = plugin();
    if (k === 'locationService') { try { await p.openLocationSettings(); } catch (_) {} return; }
    asked++;
    let s = null;
    try { s = await p.requestAppPermissions(); } catch (_) {}
    // ระบบไม่ถาม (เคยปฏิเสธถาวร) หรือยังไม่ได้ → เปิดหน้าตั้งค่าแอป
    if (!s || !s[k]) { try { await p.openAppSettings(); } catch (_) {} }
    refresh();
  }

  async function refresh() {
    if (!open) return;
    const s = await status();
    const box = Swal.getHtmlContainer && Swal.getHtmlContainer();
    if (box && box.querySelector('.slts-perm')) box.innerHTML = render(s);
    if (allOk(s)) {
      // ได้สิทธิ์ครบ → ส่งภาพที่ค้างในคิวต่อทันที
      try { if (typeof window.processBackgroundQueue === 'function' && navigator.onLine) window.processBackgroundQueue(); } catch (_) {}
      open = false;
      Swal.close();
      const cb = onDone; onDone = null;
      if (typeof cb === 'function') setTimeout(cb, 150);
    }
  }

  /** แสดงหน้าสิทธิ์ (ถ้าสิทธิ์ครบแล้วไม่แสดง) — after: ทำต่อเมื่อครบ */
  async function show(after) {
    const s = await status();
    if (allOk(s)) { if (typeof after === 'function') after(); return true; }
    onDone = after || onDone;
    if (open) { refresh(); return false; }
    open = true;
    Swal.fire({
      title: 'อนุญาตการใช้งานของแอป',
      html: render(s),
      showConfirmButton: true,
      confirmButtonText: '<i class="fa-solid fa-arrows-rotate"></i> ตรวจอีกครั้ง',
      showCancelButton: true,
      cancelButtonText: 'ภายหลัง',
      allowOutsideClick: false,
      preConfirm: async () => { await refresh(); return false; },
      didOpen: (popup) => {
        popup.addEventListener('click', (e) => {
          const b = e.target.closest('[data-fix]');
          if (b) fix(b.dataset.fix);
        });
      },
    }).then(() => { open = false; });
    return false;
  }

  // กลับเข้าแอป (จากหน้าตั้งค่า) → ตรวจใหม่
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(refresh, 300); });

  // แทนหน้าแนะนำของเว็บเบราว์เซอร์ในแอป
  const origCam = window.handleCameraAccessError;
  let camRetryAt = 0;
  window.handleCameraAccessError = async function (err) {
    const s = await status();
    // สิทธิ์ครบแล้ว = กล้องเสียด้วยเหตุอื่น (แอปอื่นใช้อยู่ ฯลฯ) → หน้าแจ้งเดิม ไม่วนเปิดกล้องซ้ำ
    if (allOk(s) || (s && s.camera)) { if (typeof origCam === 'function') return origCam.call(this, err); return; }
    try { const st = document.getElementById('cameraStatus'); if (st) st.textContent = 'รอสิทธิ์ใช้กล้อง'; } catch (_) {}
    show(() => {
      if (Date.now() - camRetryAt < 4000) return; // กันวนซ้ำ
      camRetryAt = Date.now();
      if (typeof window.startCameraStream === 'function') window.startCameraStream();
    });
  };
  const origLoc = window.showLocationServiceDisabledModal;
  window.showLocationServiceDisabledModal = async function (errorType) {
    const s = await status();
    // สิทธิ์และ GPS พร้อม แต่ยังหาพิกัดไม่ได้ (อยู่ในอาคาร/สัญญาณอ่อน) → ใช้หน้าแนะนำเดิม
    if (allOk(s)) { if (errorType !== 'PERMISSION_DENIED' && typeof origLoc === 'function') origLoc(errorType); return; }
    show(() => { if (typeof window.fetchCurrentLocation === 'function') window.fetchCurrentLocation(true); });
  };

  SLTS.permissions = { status, show, refresh };
})();
