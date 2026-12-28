/**
 * SLTS v2.9.0 — ปรับการทำงานบนแอป iOS (TestFlight)
 *
 * - ตำแหน่ง (GPS): ใช้ CoreLocation ผ่านปลั๊กอิน SltsNative แทนระบบตำแหน่งของ WebView
 *   เพราะ WebView บน iOS เด้งถาม "อนุญาตให้ localhost ใช้ตำแหน่ง" ซ้ำทุกครั้งที่เปิดแอป และแม่นยำน้อยกว่า
 *   (navigator.geolocation ทั้งระบบเรียกผ่านตัวนี้อัตโนมัติ ไม่ต้องแก้โค้ดเดิม)
 * - ไม่มีผลกับ Android / เว็บ
 */
(function () {
  'use strict';
  const SLTS = window.SLTS || (window.SLTS = {});
  if (!(SLTS.isNative && SLTS.platform === 'ios')) return;
  const plugin = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SltsNative) || null;
  if (!plugin()) return;
  document.documentElement.classList.add('slts-ios');

  const ERR = { PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
  const toPos = (p) => ({
    coords: {
      latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy,
      altitude: p.altitude == null ? null : p.altitude, altitudeAccuracy: p.altitudeAccuracy == null ? null : p.altitudeAccuracy,
      heading: p.heading == null ? null : p.heading, speed: p.speed == null ? null : p.speed,
    },
    timestamp: p.timestamp || Date.now(),
  });
  const toErr = (e) => {
    const c = Number((e && (e.code || (e.data && e.data.code))) || 2);
    return Object.assign({ code: [1, 2, 3].includes(c) ? c : 2, message: (e && e.message) || 'ไม่สามารถหาตำแหน่งได้' }, ERR);
  };

  const watchers = new Map(); let seq = 0; let listening = null; let running = false;
  async function ensureStream() {
    if (!listening) {
      listening = Promise.all([
        plugin().addListener('position', (p) => watchers.forEach((w) => { try { w.ok(toPos(p)); } catch (_) {} })),
        plugin().addListener('locationError', (e) => watchers.forEach((w) => { try { if (w.err) w.err(toErr(e)); } catch (_) {} })),
      ]);
    }
    await listening;
    if (!running) { running = true; try { await plugin().startLocation(); } catch (e) { running = false; watchers.forEach((w) => w.err && w.err(toErr(e))); } }
  }

  const geo = {
    getCurrentPosition(ok, err, opts) {
      opts = opts || {};
      plugin().getPosition({ timeout: opts.timeout || 15000, maximumAge: opts.maximumAge || 0, enableHighAccuracy: opts.enableHighAccuracy !== false })
        .then((p) => ok && ok(toPos(p)))
        .catch((e) => err && err(toErr(e)));
    },
    watchPosition(ok, err) {
      const id = ++seq;
      watchers.set(id, { ok, err });
      ensureStream();
      return id;
    },
    clearWatch(id) {
      watchers.delete(id);
      if (!watchers.size && running) { running = false; plugin().stopLocation().catch(() => {}); }
    },
  };
  try {
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
  } catch (e) { console.warn('[iOS] geolocation override failed', e); }
})();
