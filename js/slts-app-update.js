/**
 * js/slts-app-update.js — v2.20.1 อัปเดตแอป Android
 *
 * ในแอป Android (SLTS.update):
 *   - ตรวจ version.json บนเซิร์ฟเวอร์ (apk.version = APK รุ่นล่าสุดที่ลงนามแล้ว) ตอนเปิดแอป / กลับเข้าแอป / ทุก 30 นาที / กดตรวจเอง
 *   - มีรุ่นใหม่ → "อัปเดตทันที": ดาวน์โหลดในแอป → ตรวจ SHA-256 → เปิดหน้าติดตั้งของ Android (ข้อมูล/ภาพในเครื่องอยู่ครบ)
 * บนเว็บ (คอม / Android):
 *   - แถบแจ้งว่ามี APK รุ่นใหม่ พร้อมปุ่มดาวน์โหลด — ปิดแล้วไม่แสดงอีกจนกว่าจะมีรุ่นถัดไป
 */
(function () {
  'use strict';
  const SLTS = window.SLTS || (window.SLTS = {});
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isAndroidApp = () => Boolean(SLTS.isNative && SLTS.platform === 'android');
  const plugin = () => (isAndroidApp() && window.Capacitor.Plugins && window.Capacitor.Plugins.SltsNative) || null;
  const cmpVer = (a, b) => window.SltsApk._cmpVer(a, b);
  const mb = (n) => (Number(n) / 1048576).toFixed(1);
  const NOTICE_KEY = 'slts_apk_notice_closed';
  const FIRST_CHECK_MS = 8000;
  const RECHECK_MS = 30 * 60 * 1000;
  const RESUME_GAP_MS = 5 * 60 * 1000;

  // ------------------------------------------------------------------
  // ข้อมูลรุ่นล่าสุด: version.json ก่อน ถ้าไม่ได้จึงถาม API (เปิด CORS ให้แอปอยู่แล้ว)
  // ------------------------------------------------------------------
  async function fetchInfo() {
    const f = SLTS.nativeFetch || fetch;
    const base = SLTS.isNative ? SLTS.apiBase() : '';
    const get = async (url) => {
      const res = await f(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = await res.json();
      if (!info || !info.version) throw new Error('ข้อมูลเวอร์ชันไม่ถูกต้อง');
      return info;
    };
    try { return await get(`${base}/version.json?_t=${Date.now()}`); } catch (_) {
      return get(`${base}/api/slts?action=get_version&_t=${Date.now()}`);
    }
  }
  const newerApk = (info) => {
    const apk = info && info.apk;
    return apk && apk.url && cmpVer(apk.version, SLTS.version) > 0 ? apk : null;
  };

  // ------------------------------------------------------------------
  // แอป Android: ตรวจ → ดาวน์โหลด → ติดตั้ง
  // ------------------------------------------------------------------
  let running = false;
  let prompted = '';
  let lastCheck = 0;

  // ไม่แทรกระหว่างที่ผู้ใช้เปิดหน้าต่างอื่นหรือยังไม่เข้าสู่ระบบ — รอบถัดไปค่อยแจ้ง
  const uiBusy = () => Boolean((window.Swal && Swal.isVisible && Swal.isVisible())
    || document.documentElement.classList.contains('slts-need-login'));

  async function prompt(apk, info) {
    prompted = apk.version;
    const rel = (info.releases || []).find((r) => r.version === apk.version);
    const r = await Swal.fire({
      icon: 'info',
      title: `มีแอปรุ่นใหม่ v${esc(apk.version)}`,
      html: `<p>รุ่นที่ใช้อยู่ v${esc(SLTS.version)}${apk.size ? ` · ขนาด ${mb(apk.size)} MB` : ''}</p>
        ${rel && rel.title ? `<p>${esc(rel.title)}</p>` : ''}<p>ข้อมูลและภาพในเครื่องไม่หาย</p>`,
      showCancelButton: true,
      confirmButtonText: 'อัปเดตทันที', cancelButtonText: 'ภายหลัง', confirmButtonColor: '#15803d',
    });
    if (r.isConfirmed) await install(apk);
  }

  function showProgress(apk) {
    Swal.fire({
      title: `กำลังดาวน์โหลด v${esc(apk.version)}`,
      html: '<progress class="slts-upd-bar" max="100" value="0"></progress><p class="slts-upd-t">กำลังเริ่ม...</p>',
      showConfirmButton: false, allowOutsideClick: false, allowEscapeKey: false,
    });
  }
  function onProgress(p) {
    const bar = document.querySelector('.slts-upd-bar'); const t = document.querySelector('.slts-upd-t');
    if (!bar || !t || !p.total) return;
    const pct = Math.min(100, Math.floor((p.received / p.total) * 100));
    bar.value = pct;
    t.textContent = `${pct}% · ${mb(p.received)} / ${mb(p.total)} MB`;
  }

  async function install(apk) {
    const p = plugin();
    if (!p || running) return;
    running = true;
    let sub = null;
    try {
      showProgress(apk);
      sub = p.addListener('updateProgress', onProgress);
      await p.downloadUpdate({ url: apk.url, sha256: apk.sha256 || '', size: Number(apk.size) || 0 });
      if (!(await p.canInstallUpdate()).allowed) {
        const r = await Swal.fire({
          icon: 'info', title: 'อนุญาตให้ติดตั้งอัปเดต',
          text: 'หน้าถัดไปให้เปิด "อนุญาตจากแหล่งที่มานี้" แล้วกดย้อนกลับ (ทำครั้งเดียว)',
          showCancelButton: true, confirmButtonText: 'ไปตั้งค่า', cancelButtonText: 'ภายหลัง', confirmButtonColor: '#15803d',
        });
        if (!r.isConfirmed) return;
        if (!(await p.requestInstallPermission()).allowed) {
          await Swal.fire({ icon: 'warning', title: 'ยังไม่ได้อนุญาต', text: 'เมื่อพร้อม เปิดเมนู ≡ แล้วกด "ตรวจสอบอัปเดตแอป"', confirmButtonColor: '#15803d' });
          return;
        }
      }
      if (Swal.isVisible()) Swal.close();
      await p.installUpdate();
    } catch (e) {
      if (SLTS.reportError) SLTS.reportError(e, { where: 'app.update' });
      const r = await Swal.fire({
        icon: 'error', title: 'อัปเดตไม่สำเร็จ', text: (e && e.message) || String(e),
        showCancelButton: true, confirmButtonText: 'ดาวน์โหลดผ่านเบราว์เซอร์', cancelButtonText: 'ปิด', confirmButtonColor: '#15803d',
      });
      if (r.isConfirmed) await p.openUpdateInBrowser({ url: apk.url }).catch(() => {});
    } finally {
      running = false;
      Promise.resolve(sub).then((s) => s && s.remove && s.remove()).catch(() => {});
    }
  }

  /** ตรวจเบื้องหลัง: แจ้งรุ่นละครั้งต่อการเปิดแอปหนึ่งครั้ง */
  async function autoCheck() {
    if (running || uiBusy()) return;
    lastCheck = Date.now();
    let info;
    try { info = await fetchInfo(); } catch (_) { return; } // ออฟไลน์: รอบถัดไปค่อยตรวจ
    const apk = newerApk(info);
    if (apk && prompted !== apk.version && !running && !uiBusy()) await prompt(apk, info);
  }

  /** ผู้ใช้กด "ตรวจสอบอัปเดตแอป" เอง: แจ้งผลทุกกรณี */
  async function checkNow() {
    if (running) return;
    Swal.fire({ title: 'กำลังตรวจสอบ...', allowOutsideClick: false, showConfirmButton: false, didOpen: () => Swal.showLoading() });
    let info;
    try { info = await fetchInfo(); } catch (_) {
      await Swal.fire({ icon: 'error', title: 'ตรวจสอบไม่สำเร็จ', text: 'ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่', confirmButtonColor: '#15803d' });
      return;
    }
    const apk = newerApk(info);
    if (apk) { await prompt(apk, info); return; }
    await Swal.fire({ icon: 'success', title: 'เป็นรุ่นล่าสุดแล้ว', text: `แอป SLTS v${SLTS.version}`, confirmButtonColor: '#15803d' });
  }

  function startApp() {
    setTimeout(autoCheck, FIRST_CHECK_MS);
    // เปิดแอปแล้วติดหน้าต่างอื่นอยู่ → ลองใหม่ทุกนาทีจนได้ตรวจครั้งแรก จากนั้นทุก 30 นาที
    setInterval(() => { if (!lastCheck || Date.now() - lastCheck >= RECHECK_MS) autoCheck(); }, 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && lastCheck && Date.now() - lastCheck >= RESUME_GAP_MS) setTimeout(autoCheck, 2500);
    });
  }

  // ------------------------------------------------------------------
  // เว็บ: แถบแจ้ง APK รุ่นใหม่
  // ------------------------------------------------------------------
  async function showWebNotice() {
    let info;
    try { info = await fetchInfo(); } catch (_) { return; }
    const apk = info.apk;
    if (!apk || !apk.url || document.getElementById('sltsApkNotice')) return;
    let closed = '';
    try { closed = localStorage.getItem(NOTICE_KEY) || ''; } catch (_) {}
    if (closed && cmpVer(apk.version, closed) <= 0) return;

    const phone = SLTS.platform === 'android-web';
    const reinstall = window.SltsApk.needsReinstall(apk); // ต้องถอนแอปเดิม → เปิดหน้าขั้นตอนก่อน ไม่ให้ดาวน์โหลดทันที
    const box = document.createElement('div');
    box.id = 'sltsApkNotice';
    box.className = 'slts-apk-notice';
    box.setAttribute('role', 'status');
    box.innerHTML = `<i class="fa-brands fa-android" aria-hidden="true"></i>
      <div class="slts-apk-notice-t"><b>แอป Android รุ่นใหม่ v${esc(apk.version)}</b><small>${reinstall ? `แอปก่อน v${esc(apk.reinstallBefore)}: ส่งภาพให้ครบ แล้วถอนแอปเดิมก่อน` : 'ติดตั้งทับของเดิมได้ ข้อมูลไม่หาย'}</small></div>
      ${phone && !reinstall ? `<a href="${esc(apk.url)}" download rel="noopener">ดาวน์โหลด</a>` : '<button type="button" data-open>ดาวน์โหลด</button>'}
      <button type="button" class="x" data-x aria-label="ปิดการแจ้งเตือน">&times;</button>`;
    const dismiss = () => { try { localStorage.setItem(NOTICE_KEY, apk.version); } catch (_) {} box.remove(); };
    box.querySelector('[data-x]').addEventListener('click', dismiss);
    const link = box.querySelector('a');
    if (link) link.addEventListener('click', () => setTimeout(dismiss, 500));
    const open = box.querySelector('[data-open]');
    if (open) open.addEventListener('click', () => { dismiss(); window.SltsApk.open(); }); // หน้าดาวน์โหลด: ขั้นตอนติดตั้ง + QR ให้โทรศัพท์สแกน
    document.body.appendChild(box);
  }

  SLTS.update = { available: isAndroidApp, checkNow, fetchInfo, newerApk };

  function init() {
    if (isAndroidApp()) startApp();
    else if (window.SltsApk.available()) setTimeout(showWebNotice, 3000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
