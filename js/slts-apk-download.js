/**
 * js/slts-apk-download.js — v2.16.0 ดาวน์โหลดแอป Android (APK) จากหน้าเว็บ + ประวัติการอัปเดตระบบ
 *
 * - เปิดจากเมนูด้านข้าง (PC) ปุ่ม "ดาวน์โหลดแอป Android" และเมนู ≡ บนเว็บ (ไม่แสดงในแอป)
 * - ข้อมูลมาจาก version.json: apk = ไฟล์ APK รุ่นล่าสุดที่ลงนามแล้ว, releases = ประวัติทุกเวอร์ชัน
 * - ตารางประวัติเรียงจากใหม่สุดไปเก่าสุด (เทียบเลขเวอร์ชัน) ค้นหาได้
 * - ไม่แตะงานกล้อง/GPS/คิวภาพ — เป็นหน้าต่างอ่านอย่างเดียว
 */
(function () {
  'use strict';
  const isNative = () => Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function thDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return esc(iso || '-');
    return `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1] || ''} ${Number(m[1]) + 543}`;
  }
  const parts = (v) => String(v || '0').split('.').map((x) => parseInt(x, 10) || 0);
  function cmpVer(a, b) {
    const x = parts(a); const y = parts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d;
    }
    return 0;
  }
  // ประเภทการอัปเดตจากเลขเวอร์ชัน: x.0.0 = รุ่นใหญ่, x.y.0 = เพิ่มความสามารถ, x.y.z = แก้ไข/ปรับปรุง
  function kindOf(v) {
    const [, mi, pa] = parts(v);
    if (!mi && !pa) return { k: 'major', t: 'รุ่นใหญ่' };
    if (!pa) return { k: 'feature', t: 'เพิ่มความสามารถ' };
    return { k: 'fix', t: 'แก้ไข / ปรับปรุง' };
  }
  const mb = (n) => (Number(n) > 0 ? `${(Number(n) / 1048576).toFixed(1)} MB` : '');

  async function loadInfo() {
    const res = await fetch(`version.json?_t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function qrSvg(text) {
    if (typeof qrcode !== 'function') return '';
    try {
      const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: 'QR ดาวน์โหลด APK' });
    } catch (_) { return ''; }
  }

  // เปลี่ยนกุญแจลงนามใน v2.20.1: แอปรุ่นก่อน apk.reinstallBefore ติดตั้งทับไม่ได้ ต้องถอนก่อน
  const needsReinstall = (apk) => Boolean(apk.reinstallBefore && cmpVer(apk.version, apk.reinstallBefore) >= 0);

  function apkCard(apk) {
    if (!apk || !apk.url) {
      return `<div class="apk-card apk-card-empty"><i class="fa-solid fa-circle-info"></i> ยังไม่มีไฟล์ APK ให้ดาวน์โหลด — ติดต่อผู้ดูแลระบบ</div>`;
    }
    const file = apk.file || apk.url.split('/').pop();
    const qr = qrSvg(apk.url);
    return `<div class="apk-card">
      <div class="apk-icon"><i class="fa-brands fa-android"></i></div>
      <div class="apk-main">
        <div class="apk-title">แอป SLTS สำหรับ Android <span class="apk-ver">v${esc(apk.version)}</span></div>
        <div class="apk-meta">
          <span><i class="fa-regular fa-calendar"></i> ${thDate(apk.date)}</span>
          ${apk.size ? `<span><i class="fa-solid fa-weight-hanging"></i> ${mb(apk.size)}</span>` : ''}
          <span><i class="fa-solid fa-mobile-screen"></i> Android ${esc(apk.minAndroid || '7.0')} ขึ้นไป</span>
          <span title="ลายนิ้วมือใบรับรอง (SHA-1) ที่ใช้ลงนามแอป"><i class="fa-solid fa-shield-halved"></i> ลงนามแล้ว</span>
        </div>
        <a class="apk-dl" href="${esc(apk.url)}" download="${esc(file)}" rel="noopener"><i class="fa-solid fa-download"></i> ดาวน์โหลด APK <small>${esc(file)}</small></a>
        <ol class="apk-steps">
          <li>ดาวน์โหลดไฟล์ลงโทรศัพท์ (สแกน QR ด้านขวา) หรือดาวน์โหลดลงเครื่องนี้แล้วส่งต่อให้ผู้ใช้</li>
          <li>แตะไฟล์เพื่อติดตั้ง — ถ้าเครื่องถาม ให้อนุญาต "ติดตั้งแอปที่ไม่รู้จัก" สำหรับแอปที่เปิดไฟล์</li>
          ${needsReinstall(apk)
    ? `<li><b>ใช้แอปรุ่นก่อน v${esc(apk.reinstallBefore)} อยู่:</b> ส่งภาพที่ "รอส่ง" ให้ครบก่อน แล้วถอนแอปเดิมจึงติดตั้งรุ่นนี้ (ทำครั้งเดียว) — ถอนแอปแล้วภาพที่ยังไม่ส่งและการตั้งค่าในแอปจะหาย</li>`
    : '<li>มีแอปอยู่แล้ว ติดตั้งทับได้เลย ข้อมูลและภาพในเครื่องไม่หาย (ไม่ต้องถอนแอปเดิม)</li>'}
        </ol>
      </div>
      ${qr ? `<div class="apk-qr">${qr}<small>สแกนด้วยโทรศัพท์<br>เพื่อดาวน์โหลด</small></div>` : ''}
    </div>`;
  }

  function rowsHtml(list, latest, apkVer, q) {
    const needle = String(q || '').trim().toLowerCase();
    const shown = needle
      ? list.filter((r) => [r.version, r.date, thDate(r.date), r.title, ...(r.notes || [])].join(' ').toLowerCase().includes(needle))
      : list;
    if (!shown.length) return { html: '<tr><td colspan="4" class="apk-none">ไม่พบรายการที่ค้นหา</td></tr>', n: 0 };
    const html = shown.map((r) => {
      const k = kindOf(r.version);
      const tags = [
        r.version === latest ? '<span class="apk-tag new">ล่าสุด</span>' : '',
        apkVer && r.version === apkVer ? '<span class="apk-tag apk"><i class="fa-brands fa-android"></i> APK</span>' : '',
      ].join('');
      const notes = (r.notes || []).map((n) => `<li>${esc(n)}</li>`).join('');
      return `<tr class="${r.version === latest ? 'is-latest' : ''}">
        <td class="apk-c-ver"><b>v${esc(r.version)}</b>${tags ? `<div class="apk-tags">${tags}</div>` : ''}</td>
        <td class="apk-c-date">${thDate(r.date)}</td>
        <td class="apk-c-kind"><span class="apk-kind ${k.k}">${k.t}</span></td>
        <td class="apk-c-detail">${r.title ? `<div class="apk-rt">${esc(r.title)}</div>` : ''}${notes ? `<ul>${notes}</ul>` : ''}</td>
      </tr>`;
    }).join('');
    return { html, n: shown.length };
  }

  async function open() {
    if (typeof Swal === 'undefined') return;
    Swal.fire({ title: 'กำลังโหลด...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    let info;
    try { info = await loadInfo(); } catch (e) {
      Swal.fire({ icon: 'error', title: 'โหลดข้อมูลไม่สำเร็จ', text: 'ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่', confirmButtonColor: '#1e3a5f' });
      return;
    }
    const list = (info.releases || []).slice().sort((a, b) => cmpVer(b.version, a.version) || String(b.date || '').localeCompare(String(a.date || '')));
    const latest = list.length ? list[0].version : info.version;
    const apk = info.apk || null;
    const first = rowsHtml(list, latest, apk && apk.version, '');
    Swal.fire({
      title: '<i class="fa-brands fa-android"></i> ดาวน์โหลดแอป Android และประวัติการอัปเดต',
      html: `<div class="apk-wrap">
        ${apkCard(apk)}
        <div class="apk-hist-head">
          <div><b>ประวัติการอัปเดตระบบ</b> <span class="apk-count" id="apkCount">${first.n} รายการ</span>
            <small>ใหม่สุด → เก่าสุด · เว็บปัจจุบัน v${esc(info.version)}</small></div>
          <label class="apk-search"><i class="fa-solid fa-magnifying-glass"></i><input type="search" id="apkSearch" placeholder="ค้นหาเวอร์ชัน วันที่ หรือรายละเอียด"></label>
        </div>
        <div class="apk-table-wrap">
          <table class="apk-table">
            <thead><tr><th>เวอร์ชัน</th><th>วันที่</th><th>ประเภท</th><th>รายละเอียดการแก้ไข / อัปเดต</th></tr></thead>
            <tbody id="apkRows">${first.html}</tbody>
          </table>
        </div>
      </div>`,
      width: 'min(1180px, 96vw)',
      showCloseButton: true,
      confirmButtonText: 'ปิด', confirmButtonColor: '#1e3a5f',
      customClass: { popup: 'apk-pop' },
      didOpen: (pop) => {
        const inp = pop.querySelector('#apkSearch');
        let t = null;
        if (inp) inp.addEventListener('input', () => {
          clearTimeout(t);
          t = setTimeout(() => {
            const r = rowsHtml(list, latest, apk && apk.version, inp.value);
            pop.querySelector('#apkRows').innerHTML = r.html;
            pop.querySelector('#apkCount').textContent = `${r.n} รายการ`;
          }, 120);
        });
      },
    });
  }

  // ปุ่มในแถบเมนูด้านข้าง (PC) — สร้างใหม่ทุกครั้งที่ sidebar ถูกสร้าง
  function ensureSidebarButton() {
    if (isNative()) return;
    const foot = document.querySelector('#pcSidebar .sb-foot');
    if (!foot || document.getElementById('pcSidebarApk')) return; // v2.17.0: อยู่ในกลุ่ม ช่วยเหลือ แล้ว
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'pcSidebarApk'; b.className = 'sb-apk';
    b.title = 'ดาวน์โหลดแอป Android และประวัติการอัปเดต';
    b.innerHTML = '<i class="fa-brands fa-android"></i><span>ดาวน์โหลดแอป Android</span>';
    b.addEventListener('click', open);
    foot.insertBefore(b, foot.firstChild);
  }

  function init() {
    ensureSidebarButton();
    if (window.MutationObserver) {
      new MutationObserver(() => { if (document.getElementById('pcSidebar')) ensureSidebarButton(); })
        .observe(document.body, { childList: true });
    }
  }

  window.SltsApk = { open, needsReinstall, available: () => !isNative() && !isIOS(), _cmpVer: cmpVer, _kindOf: kindOf, _thDate: thDate };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
