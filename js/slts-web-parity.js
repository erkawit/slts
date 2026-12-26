/**
 * v2.15.0: เว็บบนมือถือ ให้ทำงานใกล้เคียงแอป Android (APK)
 *
 * 1) ปุ่มย้อนกลับของเบราว์เซอร์/ปัดย้อนกลับ → ปิดหน้าต่าง/หน้าเต็มจอทีละชั้น (เหมือนปุ่มย้อนกลับในแอป)
 *    ใช้ window.sltsHandleBack ตัวเดียวกับแอป · ไม่มีอะไรให้ปิด → กดซ้ำภายใน 2 วิ เพื่อออกจากหน้า
 * 2) ติดตั้งเป็นแอปบนหน้าจอหลัก (PWA) → เปิดแบบเต็มจอ ไม่มีแถบเบราว์เซอร์ เหมือนแอป
 * 3) หน้า "ตรวจความพร้อมเครื่อง" (กล้อง / ตำแหน่ง / GPS / หน่วยความจำ) + วิธีแก้ตามเบราว์เซอร์ — แทนหน้าสิทธิ์ของแอป
 *
 * ทำงานเฉพาะเว็บ (ไม่ใช่แอป) · ทุกส่วนห่อ try/catch ล้มเหลว = ทำงานแบบเดิม
 */
(function () {
  'use strict';
  const SLTS = (window.SLTS = window.SLTS || {});
  if (SLTS.isNative) return;
  const mobile = () => (typeof window.sltsMobileLogic === 'function' ? window.sltsMobileLogic() : window.matchMedia('(max-width: 768px)').matches);
  const standalone = () => { try { return window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true; } catch (_) { return false; } };
  const ua = navigator.userAgent || '';
  const IOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const SAMSUNG = /SamsungBrowser/i.test(ua);
  const toast = (t, icon) => { try { Swal.fire({ toast: true, position: 'top', timer: 1800, showConfirmButton: false, icon: icon || undefined, title: t }); } catch (_) {} };

  // ---------------------------------------------------------------- 1) ปุ่มย้อนกลับ
  const GUARD = { sltsGuard: 1 };
  let armed = false; let exitAt = 0; let leaving = false;
  function arm() {
    if (armed || !mobile()) return;
    try { if (!(history.state && history.state.sltsGuard)) history.pushState(GUARD, ''); armed = true; window.sltsBackGuard = true; } catch (_) {}
  }
  window.addEventListener('popstate', () => {
    if (!armed || leaving) return;
    let handled = false;
    try { handled = Boolean(window.sltsHandleBack && window.sltsHandleBack()); } catch (_) {}
    if (handled) { try { history.pushState(GUARD, ''); } catch (_) {} return; }
    if (Date.now() - exitAt < 2000) { leaving = true; armed = false; try { history.back(); } catch (_) {} return; }
    exitAt = Date.now();
    try { history.pushState(GUARD, ''); } catch (_) {}
    toast('กดย้อนกลับอีกครั้งเพื่อออก');
  });
  // ต้องมีการแตะหน้าจอก่อน เบราว์เซอร์จึงนับประวัติที่เพิ่ม (กันข้ามหน้า)
  ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, arm, { once: true, passive: true, capture: true }));

  // ---------------------------------------------------------------- 2) ติดตั้งเป็นแอป
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; maybeOfferInstall(); });
  window.addEventListener('appinstalled', () => { deferred = null; toast('ติดตั้งแอปบนหน้าจอหลักแล้ว', 'success'); });
  const canInstall = () => !standalone() && (Boolean(deferred) || IOS);
  async function install() {
    if (standalone()) return toast('เปิดแบบแอปอยู่แล้ว');
    if (deferred) {
      try { deferred.prompt(); const r = await deferred.userChoice; if (r && r.outcome === 'accepted') deferred = null; } catch (_) {}
      return;
    }
    const steps = IOS
      ? ['เปิดเว็บนี้ด้วย <b>Safari</b>', 'แตะปุ่ม <b>แชร์</b> <i class="fa-solid fa-arrow-up-from-bracket"></i> ที่แถบล่าง', 'เลือก <b>เพิ่มไปยังหน้าจอโฮม</b> แล้วแตะ <b>เพิ่ม</b>']
      : SAMSUNG ? ['แตะเมนู <b>≡</b> มุมขวาล่าง', 'เลือก <b>เพิ่มหน้าลงใน</b> → <b>หน้าจอหลัก</b>']
        : ['แตะเมนู <b>⋮</b> มุมขวาบนของ Chrome', 'เลือก <b>ติดตั้งแอป</b> หรือ <b>เพิ่มลงในหน้าจอหลัก</b>', 'แตะ <b>ติดตั้ง</b>'];
    Swal.fire({ title: 'ติดตั้งเป็นแอปบนหน้าจอหลัก', html: `<div class="slts-wp-steps"><p>ติดตั้งแล้วเปิดจากไอคอนบนหน้าจอ จะเปิดแบบเต็มจอเหมือนแอป ไม่มีแถบเบราว์เซอร์</p><ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol></div>`, confirmButtonText: 'เข้าใจแล้ว' });
  }
  function maybeOfferInstall() {
    try {
      if (!mobile() || standalone() || !deferred) return;
      if (localStorage.getItem('slts_wp_install_dismissed')) return;
      if (document.getElementById('sltsWpInstall')) return;
      const bar = document.createElement('div');
      bar.id = 'sltsWpInstall'; bar.className = 'slts-wp-install';
      bar.innerHTML = '<i class="fa-solid fa-mobile-screen-button"></i><span><b>ติดตั้งเป็นแอป</b> เปิดเต็มจอเหมือนแอป Android</span><button type="button" data-a="ok">ติดตั้ง</button><button type="button" data-a="no" aria-label="ปิด">✕</button>';
      bar.addEventListener('click', (e) => {
        const a = e.target.closest('button') && e.target.closest('button').dataset.a; if (!a) return;
        bar.remove();
        if (a === 'ok') install(); else { try { localStorage.setItem('slts_wp_install_dismissed', '1'); } catch (_) {} }
      });
      document.body.appendChild(bar);
      setTimeout(() => { try { bar.remove(); } catch (_) {} }, 20000);
    } catch (_) {}
  }

  // ---------------------------------------------------------------- 3) ตรวจความพร้อมเครื่อง
  async function permState(name) {
    try { if (!navigator.permissions || !navigator.permissions.query) return 'unknown'; return (await navigator.permissions.query({ name })).state; } catch (_) { return 'unknown'; }
  }
  function geoTest() {
    return new Promise((res) => {
      if (!navigator.geolocation) return res({ ok: false, code: -1 });
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; res({ ok: false, code: 3 }); } }, 12000);
      navigator.geolocation.getCurrentPosition((p) => { if (done) return; done = true; clearTimeout(t); res({ ok: true, acc: Math.round(p.coords.accuracy || 0) }); },
        (e) => { if (done) return; done = true; clearTimeout(t); res({ ok: false, code: e && e.code }); }, { enableHighAccuracy: true, timeout: 11000, maximumAge: 30000 });
    });
  }
  /** ทดสอบกล้องโดยไม่รบกวนกล้องที่เปิดอยู่: กล้องทำงานอยู่ = พร้อม */
  async function camTest() {
    try {
      const st = typeof state !== 'undefined' ? state : null;
      if (st && st.cameraStream && st.cameraStream.active) return { ok: true };
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return { ok: false, err: 'unsupported' };
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      s.getTracks().forEach((t) => t.stop());
      return { ok: true };
    } catch (e) { return { ok: false, err: (e && e.name) || 'error' }; }
  }
  const HOWTO = {
    camera: IOS ? 'ตั้งค่า → Safari → กล้อง → อนุญาต (หรือแตะ aA ที่แถบที่อยู่ → การตั้งค่าเว็บไซต์ → กล้อง)'
      : SAMSUNG ? 'แตะไอคอนแม่กุญแจที่แถบที่อยู่ → สิทธิ์ → กล้อง → อนุญาต'
        : 'แตะไอคอนหน้าซ้ายของแถบที่อยู่ (⚙/แม่กุญแจ) → สิทธิ์ → กล้อง → อนุญาต แล้วโหลดหน้าใหม่',
    location: IOS ? 'ตั้งค่า → ความเป็นส่วนตัว → บริการหาตำแหน่ง → Safari → ขณะใช้แอป และเปิด "ตำแหน่งที่แม่นยำ"'
      : 'แตะไอคอนหน้าซ้ายของแถบที่อยู่ → สิทธิ์ → ตำแหน่ง → อนุญาต (ตั้งค่าแอปเบราว์เซอร์ต้องอนุญาตตำแหน่งด้วย)',
    gps: IOS ? 'ตั้งค่า → ความเป็นส่วนตัว → เปิด "บริการหาตำแหน่ง"' : 'ลากแถบด้านบนของจอลง → เปิด "ตำแหน่ง" (Location/GPS) และเลือกโหมดความแม่นยำสูง',
  };
  async function openPermCheck() {
    Swal.fire({ title: 'ตรวจความพร้อมเครื่อง', html: '<div class="slts-wp-check">กำลังตรวจ…</div>', showConfirmButton: false, didOpen: () => Swal.showLoading() });
    const [cam, geoPerm] = await Promise.all([camTest(), permState('geolocation')]);
    const geo = await geoTest();
    let storage = null;
    try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); storage = { free: Math.max(0, (e.quota || 0) - (e.usage || 0)) }; } } catch (_) {}
    let persisted = null;
    try { if (navigator.storage && navigator.storage.persisted) persisted = await navigator.storage.persisted(); } catch (_) {}
    const rows = [];
    const row = (ok, icon, name, detail, fix) => rows.push(`<div class="slts-perm-row ${ok ? 'ok' : 'no'}"><i class="fa-solid ${icon} slts-perm-ic"></i><div class="slts-perm-t"><b>${name}</b><span>${detail}</span>${!ok && fix ? `<span class="slts-wp-fix">${fix}</span>` : ''}</div><span class="slts-perm-st">${ok ? '<i class="fa-solid fa-circle-check"></i> พร้อม' : '<i class="fa-solid fa-circle-xmark"></i> ยังไม่พร้อม'}</span></div>`);
    row(cam.ok, 'fa-camera', 'กล้อง', cam.ok ? 'ใช้ถ่ายภาพส่งหมายได้' : (cam.err === 'NotAllowedError' ? 'เบราว์เซอร์ไม่อนุญาตให้ใช้กล้อง' : cam.err === 'NotReadableError' ? 'กล้องถูกแอปอื่นใช้อยู่ — ปิดแอปกล้องอื่นก่อน' : 'เปิดกล้องไม่ได้'), cam.err === 'NotAllowedError' ? HOWTO.camera : '');
    const geoDenied = geoPerm === 'denied' || (!geo.ok && geo.code === 1);
    row(!geoDenied, 'fa-location-crosshairs', 'สิทธิ์ตำแหน่ง', geoDenied ? 'เบราว์เซอร์ไม่อนุญาตให้ใช้ตำแหน่ง' : 'อนุญาตแล้ว', HOWTO.location);
    row(geo.ok, 'fa-satellite-dish', 'สัญญาณ GPS', geo.ok ? `ความแม่นยำประมาณ ${geo.acc} เมตร` : (geo.code === 2 ? 'ไม่ได้เปิดตำแหน่งของเครื่อง' : geo.code === 3 ? 'ยังจับสัญญาณไม่ได้ (ลองออกที่โล่ง)' : 'ใช้งานไม่ได้'), geoDenied ? '' : HOWTO.gps);
    if (storage) row(storage.free > 200 * 1024 * 1024, 'fa-hard-drive', 'พื้นที่เก็บภาพในเครื่อง', `ว่างประมาณ ${(storage.free / 1048576).toFixed(0)} MB${persisted === false ? ' · เบราว์เซอร์อาจล้างข้อมูลเมื่อเครื่องเต็ม ควรส่งภาพให้หมดคิว' : ''}`, 'ลบไฟล์/แอปที่ไม่ใช้ ให้มีที่ว่างมากกว่า 200 MB');
    row(standalone(), 'fa-mobile-screen-button', 'เปิดแบบแอป (เต็มจอ)', standalone() ? 'เปิดจากไอคอนบนหน้าจอหลัก' : 'กำลังเปิดในเบราว์เซอร์ — ติดตั้งเป็นแอปเพื่อเปิดเต็มจอ', '');
    const r = await Swal.fire({
      title: 'ตรวจความพร้อมเครื่อง',
      html: `<div class="slts-perm">${rows.join('')}<p class="slts-perm-note"><i class="fa-solid fa-circle-info"></i> แก้ตามคำแนะนำแล้วกด "ตรวจอีกครั้ง" · ใช้แอป Android จะขอสิทธิ์ให้อัตโนมัติ</p></div>`,
      showCancelButton: true, showDenyButton: !standalone() && canInstall(),
      confirmButtonText: 'ตรวจอีกครั้ง', denyButtonText: 'ติดตั้งเป็นแอป', cancelButtonText: 'ปิด',
    });
    if (r.isConfirmed) return openPermCheck();
    if (r.isDenied) return install();
    // อนุญาตแล้ว → ให้หน้ากล้อง/ตำแหน่งเริ่มใหม่
    try { if (cam.ok && typeof window.resumeCameraStream === 'function') window.resumeCameraStream(); } catch (_) {}
    try { if (geo.ok && typeof window.fetchCurrentLocation === 'function') window.fetchCurrentLocation(true); } catch (_) {}
    return null;
  }

  // ขอให้เบราว์เซอร์เก็บข้อมูลถาวร (คิวภาพที่ยังไม่ส่งไม่ถูกล้างเมื่อเครื่องเต็ม) — แอปได้สิทธิ์นี้อยู่แล้ว
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persisted().then((p) => { if (!p) navigator.storage.persist().catch(() => {}); }).catch(() => {}); } catch (_) {}

  SLTS.webParity = { canInstall, install, openPermCheck, standalone };
})();
