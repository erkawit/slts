/**
 * SLTS v2.9.4 — ตรวจภาพส่งหมาย (หน้าแผนที่เส้นทาง → ปุ่ม "ตรวจภาพ")
 *
 * 1) รีเฟรช: ดึงประวัติล่าสุดแบบเบา + ซิงค์สถานะทุกหมายในรายการ
 * 2) ตรวจแบบเร็ว (ไม่ดาวน์โหลดภาพ — ใช้ข้อมูลที่มีในเครื่อง):
 *    - ภาพถูกบันทึกเป็นเลขคดีอื่น / ที่อยู่อื่น (เทียบระดับบ้าน: บ้านเลขที่ + หมู่)
 *    - ภาพเดียวกันถูกใช้กับหลายหมาย/หลายคดี
 *    - จุดที่ถ่ายห่างจากหมุดของหมาย (> 0.5 กม. เตือน)
 *    - บันทึกไม่มีพิกัด / ส่งแล้วแต่ไม่พบบนเซิร์ฟเวอร์
 * 3) ตรวจลายน้ำ (กดทีละภาพ เพื่อประหยัดเครื่อง):
 *    - ภาพจากกล้องของแอป (v2.8.0+) มีข้อมูลฝังในไฟล์ → อ่านได้ทันที
 *    - ภาพอื่น → อ่านตัวอักษรลายน้ำ (OCR) แล้วเทียบเลขคดี/พิกัด
 * 4) แก้ไขได้ทันที: ดูภาพ · ถ่ายใหม่ · แก้ข้อมูลบันทึกให้ตรงกับหมายนี้ · ยืนยันว่าถูกต้อง (ไม่เตือนซ้ำ)
 */
(function () {
  'use strict';
  const SLTS = window.SLTS || (window.SLTS = {});
  const APP = () => (typeof state !== 'undefined' ? state : (window.state || null));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const VKEY = 'slts_photo_verified_v1';
  const readV = () => { try { return JSON.parse(localStorage.getItem(VKEY) || '{}'); } catch (_) { return {}; } };
  const saveV = (o) => { try { localStorage.setItem(VKEY, JSON.stringify(o)); } catch (_) {} };

  const rowCase = (r) => String(r['เลขคดี'] || r['หมายเลขคดี'] || r.caseNumber || '').trim();
  const rowLoc = (r) => String(r['ที่ตั้งส่งหมาย (เต็ม)'] || r['ที่ตั้งส่งหมาย'] || r.locationText || '').trim();
  const rowLat = (r) => Number(r['ละติจูด (Lat)'] || r['ละติจูด'] || r.lat) || 0;
  const rowLng = (r) => Number(r['ลองจิจูด (Lng)'] || r['ลองจิจูด'] || r.lng) || 0;
  function fileIdOf(v) {
    const s = String(v || '').trim(); if (!s) return '';
    const m = s.match(/[?&]f=([^&]+)/) || s.match(/id=([a-zA-Z0-9_-]{10,})/) || s.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
    if (m) return decodeURIComponent(m[1]);
    return /^[\w-]{10,}$/.test(s) ? s : '';
  }
  const rowFile = (r) => String(r['Drive File ID'] || '').trim() || fileIdOf(r['ลิงก์รูปภาพใน Google Drive'] || r['ลิงก์รูปภาพ'] || '');
  function km(a, b, c, d) {
    const R = 6371, t = Math.PI / 180;
    const x = Math.sin((c - a) * t / 2) ** 2 + Math.cos(a * t) * Math.cos(c * t) * Math.sin((d - b) * t / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  const caseSame = (a, b) => (typeof sltsCaseSame === 'function' ? sltsCaseSame(a, b) : String(a).replace(/\s+/g, '') === String(b).replace(/\s+/g, ''));
  const locSame = (a, b) => (typeof sltsLocSame === 'function' ? sltsLocSame(a, b) : String(a).replace(/\s+/g, '') === String(b).replace(/\s+/g, ''));

  // ------------------------------------------------------------------ ตรวจแบบเร็ว
  function audit() {
    const S = APP() || {};
    const stops = (S.currentRouteStops || []).filter((s) => s && !s.isStart && (s.caseNumber || s.locationText));
    const rows = Array.isArray(S.allSheetRows) ? S.allSheetRows : [];
    const byFile = new Map();
    rows.forEach((r) => { const f = rowFile(r); if (!f) return; if (!byFile.has(f)) byFile.set(f, []); byFile.get(f).push(r); });
    const stopFile = (s) => String(s.driveFileId || '').trim() || fileIdOf(s.capturedPhotoUrl) || fileIdOf(s.uploadedPhotoUrl);
    const fileUse = new Map();
    stops.forEach((s) => { const f = stopFile(s); if (f) { if (!fileUse.has(f)) fileUse.set(f, []); fileUse.get(f).push(s); } });
    const verified = readV();
    const out = [];
    for (const s of stops) {
      const st = s.deliveryStatus || 'pending';
      if (st === 'pending' && !s.capturedPhotoUrl && !s.driveFileId) continue;
      const fid = stopFile(s);
      const item = { stop: s, id: s.id, fid, issues: [], level: 'ok', rec: null, photo: '' };
      const add = (lv, msg) => { item.issues.push({ lv, msg }); if (lv === 'err' || (lv === 'warn' && item.level === 'ok')) item.level = lv; };
      if (st === 'captured_offline') { item.level = 'wait'; item.issues.push({ lv: 'info', msg: 'ถ่ายแล้ว รอส่งขึ้นระบบ' }); }
      // บันทึกบนเซิร์ฟเวอร์ของภาพนี้: ตามไฟล์ภาพก่อน แล้วค่อยตามตัวตนของหมาย
      let rec = fid && byFile.get(fid) ? byFile.get(fid)[byFile.get(fid).length - 1] : null;
      if (!rec && st === 'uploaded') {
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          if (rowFile(r) && typeof matchStopWithSheetRow === 'function' && matchStopWithSheetRow(s, r)) { rec = r; break; }
        }
      }
      item.rec = rec;
      item.photo = (fid && typeof window.sltsImgUrl === 'function' ? window.sltsImgUrl(fid, 400) : '') || s.capturedPhotoUrl || '';
      if (st === 'uploaded' && !rec) add('warn', 'ไม่พบบันทึกภาพนี้บนเซิร์ฟเวอร์ (อาจถูกลบหรือถูกแทนที่) — ควรถ่ายใหม่');
      if (rec) {
        const rc = rowCase(rec), rl = rowLoc(rec);
        if (rc && s.caseNumber && !caseSame(rc, s.caseNumber)) add('err', `ภาพนี้ถูกบันทึกเป็นเลขคดี <b>${esc(rc)}</b> (หมายนี้ ${esc(s.caseNumber)})`);
        else if (rl && s.locationText && !locSame(rl, s.locationText)) add('err', `ที่อยู่ในบันทึกภาพ: <b>${esc(rl)}</b> — ไม่ตรงกับที่อยู่ของหมายนี้`);
        const la = rowLat(rec), ln = rowLng(rec);
        if (!la || !ln) add('warn', 'บันทึกภาพไม่มีพิกัด');
        else if (Number(s.lat) && Number(s.lng) && s.matchType !== 'near') {
          const d = km(la, ln, Number(s.lat), Number(s.lng));
          if (d > 0.5) add('warn', `จุดที่ถ่ายห่างจากหมุดของหมายนี้ ${d < 10 ? d.toFixed(1) : Math.round(d)} กม.`);
        }
        const others = (fid && byFile.get(fid) || []).filter((r) => r !== rec && rowCase(r) && !caseSame(rowCase(r), s.caseNumber));
        if (others.length) add('err', `ภาพเดียวกันถูกใช้กับคดี <b>${esc([...new Set(others.map(rowCase))].join(', '))}</b>`);
      }
      const dupStops = fid ? (fileUse.get(fid) || []).filter((x) => x !== s) : [];
      if (dupStops.length) add('err', `ภาพซ้ำกับหมาย <b>${esc(dupStops.map((x) => `${x.caseNumber} (${(x.locationText || '').split(' ต.')[0]})`).join(', '))}</b>`);
      const vk = s.id + '|' + (fid || '');
      if (verified[vk] && item.level !== 'wait') { item.level = 'ok'; item.verified = true; }
      out.push(item);
    }
    const rank = { err: 0, warn: 1, wait: 2, ok: 3 };
    out.sort((a, b) => rank[a.level] - rank[b.level]);
    return out;
  }

  // ------------------------------------------------------------------ ตรวจลายน้ำ (ทีละภาพ)
  async function deepCheck(item) {
    const s = item.stop;
    const url = item.fid && typeof window.sltsImgUrl === 'function' ? window.sltsImgUrl(item.fid, 1600) : (s.capturedPhotoUrl || '');
    if (!url) return ['ไม่มีภาพให้ตรวจ'];
    let blob;
    try {
      if (/^data:/.test(url)) blob = await (await fetch(url)).blob();
      else { const r = await fetch(url, { mode: 'cors', cache: 'force-cache' }); if (!r.ok) throw new Error('HTTP ' + r.status); blob = await r.blob(); }
    } catch (e) { return ['อ่านไฟล์ภาพไม่ได้ (ภาพเก่าที่เก็บบน Google Drive ตรวจลายน้ำจากแอปไม่ได้)']; }
    const lines = [];
    const G = SLTS.geo || {};
    const meta = G.readEmbeddedMeta ? await G.readEmbeddedMeta(blob) : null;
    let wLat = 0, wLng = 0, wCase = '', wLoc = '', how = '';
    if (meta) { wLat = Number(meta.lat); wLng = Number(meta.lng); wCase = meta.case || ''; wLoc = meta.loc || ''; how = 'ข้อมูลในไฟล์ภาพ'; }
    else if (G.readWatermark) {
      const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(''); fr.readAsDataURL(blob); });
      const wm = dataUrl ? await G.readWatermark(dataUrl, null, { fast: true }) : null;
      if (wm) {
        wLat = Number(wm.lat) || 0; wLng = Number(wm.lng) || 0; how = 'อ่านตัวอักษรลายน้ำ';
        const raw = String(wm.raw || '').replace(/\s+/g, '');
        const num = String(s.caseNumber || '').replace(/[^0-9/]/g, '');
        if (num && raw) wCase = raw.includes(num) ? s.caseNumber : (raw.match(/[ก-ฮA-Za-z]{0,4}\d{1,6}\/\d{4}/) || [''])[0];
      }
      try { if (G.releaseOcr && SLTS.platform === 'ios') G.releaseOcr(); } catch (_) {}
    }
    if (!how) return ['ไม่พบลายน้ำในภาพ'];
    lines.push(`ตรวจจาก${how}`);
    if (wCase) lines.push(caseSame(wCase, s.caseNumber) ? `✓ ลายน้ำระบุเลขคดีตรง (${esc(wCase)})` : `✗ ลายน้ำระบุเลขคดี <b>${esc(wCase)}</b> ไม่ตรงกับหมายนี้`);
    else lines.push('อ่านเลขคดีจากลายน้ำไม่ได้');
    if (wLoc) lines.push(locSame(wLoc, s.locationText) ? '✓ ที่อยู่ในลายน้ำตรง' : `✗ ที่อยู่ในลายน้ำ: <b>${esc(wLoc)}</b>`);
    if (wLat && wLng) {
      if (Number(s.lat) && Number(s.lng)) { const d = km(wLat, wLng, Number(s.lat), Number(s.lng)); lines.push(d > 0.5 ? `✗ พิกัดลายน้ำห่างจากหมุด ${d.toFixed(1)} กม.` : `✓ พิกัดลายน้ำอยู่ใกล้หมุด (${Math.round(d * 1000)} ม.)`); }
      else lines.push(`พิกัดลายน้ำ ${wLat.toFixed(5)}, ${wLng.toFixed(5)}`);
    }
    return lines;
  }

  // ------------------------------------------------------------------ แก้ข้อมูลบันทึกให้ตรงกับหมาย
  async function fixRecord(item) {
    const s = item.stop, r = item.rec;
    if (!r || !r._id) return Swal.fire({ icon: 'info', title: 'แก้ไขไม่ได้', text: 'ไม่พบรหัสบันทึกบนเซิร์ฟเวอร์' });
    const ok = await Swal.fire({
      icon: 'question', title: 'แก้ข้อมูลบันทึกภาพนี้?', showCancelButton: true, confirmButtonText: 'แก้ไข', cancelButtonText: 'ยกเลิก',
      html: `<div style="text-align:left;font-size:13px">เลขคดี: ${esc(rowCase(r))} → <b>${esc(s.caseNumber)}</b><br>ที่อยู่: ${esc(rowLoc(r))} → <b>${esc(s.locationText)}</b><br><span style="color:#b45309">ทำเมื่อดูภาพแล้วว่าเป็นภาพของหมายนี้จริงเท่านั้น</span></div>`,
    });
    if (!ok.isConfirmed) return false;
    try {
      const res = await SLTS.api('edit_record', { recordId: r._id, caseNumber: s.caseNumber, locationText: s.locationText, district: s.district || '', subdistrict: s.subdistrict || '', province: s.province || '' });
      if (res && res.status === 'error') throw new Error(res.message);
      r['เลขคดี'] = s.caseNumber; r['ที่ตั้งส่งหมาย (เต็ม)'] = s.locationText;
      return true;
    } catch (e) {
      await Swal.fire({ icon: 'error', title: 'แก้ไขไม่สำเร็จ', text: (e && e.message) || String(e) });
      return false;
    }
  }

  // ------------------------------------------------------------------ หน้าผลตรวจ
  const LV = { err: ['ปัญหา', '#dc2626', 'fa-circle-xmark'], warn: ['ควรตรวจ', '#d97706', 'fa-triangle-exclamation'], wait: ['รอส่ง', '#2563eb', 'fa-clock'], ok: ['ถูกต้อง', '#059669', 'fa-circle-check'] };
  let lastResult = [];

  function cardHtml(it, i) {
    const s = it.stop; const lv = LV[it.level];
    return `<div class="slts-au-card lv-${it.level}" data-i="${i}">
      <div class="slts-au-top">
        ${it.photo ? `<img class="slts-au-img" data-au="view" loading="lazy" decoding="async" src="${esc(it.photo)}" alt="">` : '<div class="slts-au-img slts-au-noimg"><i class="fa-solid fa-image"></i></div>'}
        <div class="slts-au-info">
          <div class="slts-au-case">${esc(s.caseNumber || '-')} <span class="slts-au-lv" style="color:${lv[1]}"><i class="fa-solid ${lv[2]}"></i> ${it.verified ? 'ยืนยันแล้ว' : lv[0]}</span></div>
          <div class="slts-au-loc">${esc(s.locationText || '-')}</div>
        </div>
      </div>
      ${it.issues.length ? `<ul class="slts-au-iss">${it.issues.map((x) => `<li class="${x.lv}">${x.msg}</li>`).join('')}</ul>` : ''}
      <div class="slts-au-deep" hidden></div>
      <div class="slts-au-act">
        ${it.photo ? '<button type="button" data-au="view"><i class="fa-solid fa-eye"></i> ดูภาพ</button>' : ''}
        ${it.photo && it.level !== 'wait' ? '<button type="button" data-au="deep"><i class="fa-solid fa-magnifying-glass"></i> ตรวจลายน้ำ</button>' : ''}
        <button type="button" data-au="retake"><i class="fa-solid fa-camera"></i> ถ่ายใหม่</button>
        ${it.rec && it.issues.some((x) => x.lv === 'err' && /เลขคดี|ที่อยู่ใน/.test(x.msg)) ? '<button type="button" data-au="fix"><i class="fa-solid fa-pen-to-square"></i> แก้ให้ตรงหมายนี้</button>' : ''}
        ${it.level === 'err' || it.level === 'warn' ? '<button type="button" data-au="ok"><i class="fa-solid fa-check"></i> ถูกต้องแล้ว</button>' : ''}
      </div>
    </div>`;
  }

  function pageHtml(list, filter) {
    const n = (lv) => list.filter((x) => x.level === lv).length;
    const shown = filter === 'all' ? list : list.filter((x) => (filter === 'issue' ? (x.level === 'err' || x.level === 'warn') : x.level === filter));
    const tab = (k, label, cnt) => `<button type="button" class="slts-au-tab${filter === k ? ' on' : ''}" data-au-f="${k}">${label}${cnt != null ? ` <b>${cnt}</b>` : ''}</button>`;
    return `<div class="slts-au">
      <div class="slts-au-sum">ตรวจ ${list.length} หมายที่มีภาพ · <span style="color:#dc2626">ปัญหา ${n('err')}</span> · <span style="color:#d97706">ควรตรวจ ${n('warn')}</span> · <span style="color:#2563eb">รอส่ง ${n('wait')}</span></div>
      <div class="slts-au-tabs">${tab('issue', 'ต้องตรวจ', n('err') + n('warn'))}${tab('wait', 'รอส่ง', n('wait'))}${tab('ok', 'ถูกต้อง', n('ok'))}${tab('all', 'ทั้งหมด', list.length)}</div>
      <div class="slts-au-list">${shown.length ? shown.map((it) => cardHtml(it, list.indexOf(it))).join('') : '<div class="slts-au-empty"><i class="fa-solid fa-circle-check"></i><br>ไม่มีรายการในหมวดนี้</div>'}</div>
      <p class="slts-au-note"><i class="fa-solid fa-circle-info"></i> ตรวจจากข้อมูลในเครื่องโดยไม่ดาวน์โหลดภาพ · "ตรวจลายน้ำ" อ่านภาพทีละภาพเมื่อกด (ภาพจากกล้องของแอปอ่านได้ทันที)</p>
    </div>`;
  }

  function flagList() {
    const list = document.getElementById('mobileMapRouteStopsList'); if (!list) return;
    const lv = new Map(lastResult.filter((x) => x.level === 'err' || x.level === 'warn').map((x) => [String(x.id || '').replace(/[^\w-]/g, ''), x.level]));
    list.querySelectorAll('.slts-mstop[data-stop-id]').forEach((c) => {
      const l = lv.get(c.getAttribute('data-stop-id'));
      let f = c.querySelector(':scope > .slts-au-flag');
      if (!l) { if (f) f.remove(); return; }
      if (!f) { f = document.createElement('span'); f.className = 'slts-au-flag'; c.appendChild(f); }
      f.className = 'slts-au-flag ' + l;
      f.innerHTML = `<i class="fa-solid ${LV[l][2]}"></i> ${l === 'err' ? 'ภาพไม่ตรง' : 'ตรวจภาพ'}`;
    });
    const dot = document.querySelector('[data-rs="auditdot"]');
    const c = lv.size;
    if (dot) { dot.hidden = !c; dot.textContent = c > 9 ? '9+' : String(c); }
  }

  async function open() {
    const S = APP() || {};
    Swal.fire({ title: 'กำลังตรวจภาพ…', allowOutsideClick: false, showConfirmButton: false, didOpen: () => Swal.showLoading() });
    try {
      if (navigator.onLine && typeof window.sltsQuietRefreshRows === 'function') await Promise.race([window.sltsQuietRefreshRows(), new Promise((r) => setTimeout(r, 8000))]);
    } catch (_) {}
    try { if (typeof window.syncStopsWithDeliveryStatus === 'function') window.syncStopsWithDeliveryStatus(S.currentRouteStops || []); } catch (_) {}
    try { if (typeof window.renderMobileRouteList === 'function') window.renderMobileRouteList(); } catch (_) {}
    lastResult = audit();
    flagList();
    let filter = lastResult.some((x) => x.level === 'err' || x.level === 'warn') ? 'issue' : 'all';
    const rerender = () => { const h = Swal.getHtmlContainer(); if (h) h.innerHTML = pageHtml(lastResult, filter); };
    Swal.fire({
      title: 'ตรวจภาพส่งหมาย',
      html: pageHtml(lastResult, filter),
      showConfirmButton: false,
      customClass: { popup: 'slts-au-popup' },
      didOpen: (popup) => {
        popup.addEventListener('click', async (e) => {
          const f = e.target.closest('[data-au-f]');
          if (f) { filter = f.getAttribute('data-au-f'); rerender(); return; }
          const b = e.target.closest('[data-au]'); if (!b) return;
          const card = b.closest('[data-i]'); const it = card && lastResult[Number(card.getAttribute('data-i'))]; if (!it) return;
          const a = b.getAttribute('data-au'); const s = it.stop;
          if (a === 'view') {
            const full = it.fid && window.sltsImgUrl ? window.sltsImgUrl(it.fid, 1600) : it.photo;
            if (typeof window.openFullScreenImage === 'function') window.openFullScreenImage(full);
          } else if (a === 'deep') {
            const box = card.querySelector('.slts-au-deep');
            box.hidden = false; box.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังอ่านลายน้ำ…';
            b.disabled = true;
            const lines = await deepCheck(it).catch((er) => ['ตรวจไม่สำเร็จ: ' + esc(er && er.message)]);
            box.innerHTML = lines.map((l) => `<div class="${/^✗/.test(l) ? 'bad' : /^✓/.test(l) ? 'good' : ''}">${l}</div>`).join('');
            b.disabled = false;
          } else if (a === 'retake') {
            Swal.close();
            const idx = (APP().currentRouteStops || []).findIndex((x) => x && x.id === s.id);
            if (idx >= 0 && typeof window.loadRouteStopIntoSummonsFormAndCamera === 'function') window.loadRouteStopIntoSummonsFormAndCamera(idx);
          } else if (a === 'ok') {
            const v = readV(); v[s.id + '|' + (it.fid || '')] = Date.now(); saveV(v);
            it.level = 'ok'; it.verified = true; rerender(); flagList();
          } else if (a === 'fix') {
            if (await fixRecord(it)) { lastResult = audit(); rerender(); flagList(); }
          }
        });
      },
    });
  }

  // ป้ายเตือนบนการ์ดรายการ (คงอยู่หลังรายการถูกวาดใหม่)
  function watchList() {
    const list = document.getElementById('mobileMapRouteStopsList');
    if (!list || list.__auWatch) return;
    list.__auWatch = true;
    let t = 0;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(flagList, 60); }).observe(list, { childList: true });
  }
  setInterval(watchList, 2000);

  SLTS.photoAudit = { open, audit, deepCheck };
  window.sltsOpenPhotoAudit = open;
})();
