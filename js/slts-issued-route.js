/**
 * SLTS v2.7.6 — แผนที่และหมุดจากรายการจ่ายหมาย (บัญชีจ่ายหมาย Excel ที่นำเข้าในระบบรายงานหมาย)
 *
 * - มีรายการจ่ายหมายที่ยังไม่ส่ง → ข้ามการเลือกโซน/พื้นที่ ดึงรายการมาจัดเส้นทางเลย
 * - ปักหมุด: พิกัดจริงจากประวัติ (เลขคดี / บ้านเลขที่) → หมุดใกล้เคียง (หมู่บ้านเดียวกัน) → ยังปักหมุดไม่ได้ (แสดงในรายการ ทำเครื่องหมายชัดเจน)
 * - ตำบล/อำเภอยึดตามบัญชีจ่ายหมายเสมอ (ไม่ใช้ของประวัติที่จับคู่ได้)
 * - ใช้ทั้งแท็บ "แผนที่และหมุด" (PC) และ "แผนที่เส้นทางส่งหมาย" (มือถือ) และผลค้นหาข้อมูลหมายบนมือถือ
 */
(function () {
  'use strict';
  const SLTS = window.SLTS || (window.SLTS = {});
  // state ของ app.js ประกาศด้วย const (ไม่อยู่บน window) — อ่านผ่านชื่อในขอบเขตส่วนกลาง
  const APP = () => (typeof state !== 'undefined' ? state : (window.state || null));
  const TH_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
  const arabic = (v) => String(v == null ? '' : v).replace(/[๐-๙]/g, (d) => TH_DIGITS.indexOf(d));

  async function reportApi(action, data) {
    const res = await (SLTS.nativeFetch || fetch)(SLTS.apiBase() + '/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (SLTS.auth && SLTS.auth.getToken ? SLTS.auth.getToken() : ''), 'X-App-Version': SLTS.version || '' },
      body: JSON.stringify(Object.assign({ action }, data || {})),
      cache: 'no-store',
    });
    const json = await res.json().catch(() => ({ status: 'error', message: 'HTTP ' + res.status }));
    if (json.status !== 'success') throw new Error(json.message || 'เกิดข้อผิดพลาด');
    return json;
  }

  /** เลขคดีหลัก เช่น "ต.3086 / ๒๕๖๙ (ฟ.)" → "ต3086/2569" */
  function caseKey(v) {
    const t = arabic(v).replace(/\s+/g, '').toUpperCase();
    const m = t.match(/([ก-ฮA-Z][ก-ฮA-Z.]{0,7}?)\.?(\d{1,7})\/(\d{4}|\d{2})(?!\d)/);
    if (!m) return t.replace(/[.\-_]/g, '');
    return `${m[1].replace(/\./g, '')}${parseInt(m[2], 10)}/${m[3].length === 2 ? '25' + m[3] : m[3]}`;
  }
  const caseOf = (it) => (it.kind === 'T' && it.t_no ? it.t_no : it.black_no) || '';
  const clean = (v) => String(v || '').replace(/\s*(ซ\.|ถ\.)\s*-(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
  const moo = (v) => { const m = arabic(v).match(/\d+/); return m ? String(parseInt(m[0], 10)) : ''; };
  const house = (v) => { const m = arabic(v).replace(/\s+/g, '').match(/\d+(?:[/-]\d+)*/); return m ? m[0].replace(/-/g, '/') : ''; };
  const defaultProvince = () => (APP() && APP().currentUser && APP().currentUser.assignedProvince) || 'อุดรธานี';

  function issuedLocText(it) {
    const raw = clean(it.address_raw);
    return [raw, it.subdistrict && !raw.includes('ต.' + it.subdistrict) ? 'ต.' + it.subdistrict : '', it.district && !raw.includes('อ.' + it.district) ? 'อ.' + it.district : '']
      .filter(Boolean).join(' ').trim();
  }

  /** วันที่จากคอลัมน์ "วัน-เวลาบันทึก" (dd/mm/yyyy พ.ศ.) */
  function rowDate(r) {
    const t = arabic(r['วัน-เวลาบันทึก'] || r.Timestamp || '');
    const m = t.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) { let y = Number(m[3]); if (y > 2400) y -= 543; return new Date(y, Number(m[2]) - 1, Number(m[1])); }
    const d = new Date(t); return isNaN(d) ? null : d;
  }
  const isoDay = (s) => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null; };

  /** หมายที่ส่งแล้วในรอบนี้: รายงานแล้ว หรือมีประวัติส่งหมายเลขคดีเดียวกัน (บ้านเดียวกันถ้ามีบ้านเลขที่) ตั้งแต่วันจ่ายหมาย */
  // ดัชนีเลขคดี → แถวประวัติ (สร้างครั้งเดียวต่อชุดข้อมูล)
  let idxRows = null; let idxLen = -1; let idx = new Map();
  function historyIndex(rows) {
    if (idxRows === rows && idxLen === rows.length) return idx;
    idx = new Map();
    for (const r of rows) { const k = caseKey(r['เลขคดี']); if (!k) continue; const l = idx.get(k); if (l) l.push(r); else idx.set(k, [r]); }
    idxRows = rows; idxLen = rows.length;
    return idx;
  }
  function servedInHistory(it, rows) {
    const ck = caseKey(caseOf(it)); if (!ck) return false;
    const from = isoDay(it.entry_date) || isoDay(it.period_start);
    const h = house(it.house_no);
    return (historyIndex(rows).get(ck) || []).some((r) => {
      if (h) { const rh = house(r['บ้านเลขที่'] || '') || house(String(r['ที่ตั้งส่งหมาย (เต็ม)'] || r['ที่ตั้งส่งหมาย'] || '').split(/\s/)[0]); if (rh && rh !== h) return false; }
      if (!from) return true;
      const d = rowDate(r); return !d || d >= new Date(from.getTime() - 864e5);
    });
  }

  const cache = { items: null, at: 0, pending: null };
  /** รายการจ่ายหมายที่ยังไม่ส่ง/ยังไม่รายงาน ของผู้ใช้ (เจ้าของบัญชีจ่ายหมาย) */
  async function fetchPending(opt) {
    if (!(SLTS.auth && SLTS.auth.getToken && SLTS.auth.getToken())) return [];
    const fresh = opt && opt.fresh;
    if (!fresh && cache.items && Date.now() - cache.at < 60000) return computePending();
    try {
      const r = await reportApi('sr_issued_list', {});
      cache.items = Array.isArray(r.items) ? r.items : []; cache.at = Date.now();
      try { localStorage.setItem('slts_issued_cache', JSON.stringify({ at: cache.at, items: cache.items })); } catch (_) {}
    } catch (e) {
      // ออฟไลน์ → ใช้รายการที่เก็บไว้ในเครื่อง
      try { const c = JSON.parse(localStorage.getItem('slts_issued_cache') || 'null'); if (c && Array.isArray(c.items)) { cache.items = c.items; cache.at = c.at || 0; } } catch (_) {}
      if (!cache.items) return [];
    }
    return computePending();
  }
  function computePending() {
    const rows = (APP() && Array.isArray(APP().allSheetRows)) ? APP().allSheetRows : [];
    cache.pending = (cache.items || []).filter((it) => (!it.report_status || it.report_status === 'none') && !servedInHistory(it, rows));
    return cache.pending;
  }

  /** แปลงรายการจ่ายหมาย → จุดส่งหมายบนแผนที่ */
  function stopFromIssued(it) {
    const province = String(it.province || defaultProvince()).replace(/^จ(\.|ังหวัด)\s*/, '');
    const caseNumber = caseOf(it).trim();
    const loc = issuedLocText(it);
    const h = house(it.house_no) || '';
    const m = moo(it.moo);
    let mt = null;
    const match = (cn) => { try { return typeof window.matchSingleCaseWithHistory === 'function' ? window.matchSingleCaseWithHistory(cn, h, it.subdistrict || '', it.district || '', loc, m, province) : null; } catch (_) { return null; } };
    mt = match(caseNumber);
    // คดีเดียวมีหลายที่อยู่ (ล.1/ล.2): ประวัติของเลขคดีนี้เป็นคนละบ้าน → ไม่ใช้พิกัดนั้น ให้จับคู่จากที่อยู่แทน
    if (mt && mt.hasCoords && mt.matchedRow && h) {
      const r = mt.matchedRow;
      const rh = house(r['บ้านเลขที่'] || '') || house(String(r['ที่ตั้งส่งหมาย (เต็ม)'] || r['ที่ตั้งส่งหมาย'] || '').replace(/^บ้านเลขที่\s*/, '').split(/\s/)[0]);
      if (rh && rh !== h) mt = match('');
    }
    const hasCoords = Boolean(mt && mt.hasCoords && mt.lat && mt.lng);
    const near = hasCoords && mt.matchType === 'near';
    return {
      id: 'issued_' + it.id,
      issuedId: it.id,
      source: 'issued',
      caseNumber,
      courtType: '', prefix: '', caseNo: '', caseYear: '', caseExtra: '',
      locationType: 'หมายบ้าน',
      houseNo: h, moo: m,
      localAdminName: '', customOtherLocationName: '',
      locationText: loc,
      // ตำบล/อำเภอตามบัญชีจ่ายหมายเสมอ
      subdistrict: it.subdistrict || '', district: it.district || '', province,
      recipient: it.recipient || '', summonType: it.summon_type || '', seq: it.seq || '',
      lat: hasCoords ? Number(mt.lat) : null,
      lng: hasCoords ? Number(mt.lng) : null,
      imageUrl: hasCoords ? (mt.imageUrl || '') : '',
      dateTime: '',
      deliveryStatus: 'pending',
      capturedPhotoUrl: null, uploadedAt: null, capturedAt: null,
      matchType: hasCoords ? (near ? 'near' : 'exact') : 'none',
      matchNote: hasCoords ? (near ? `หมุดใกล้เคียง — ${mt.matchNote || 'หมู่บ้านเดียวกัน'}` : (mt.matchNote || 'ตรงกับประวัติ')) : 'ยังปักหมุดไม่ได้ — ไม่พบพิกัดในระบบ',
      isMatched: hasCoords && !near,
      hasCoords,
      unpinned: !hasCoords,
    };
  }

  function orderStops(stops) {
    const st = (APP() && APP().routeStartLocation) || { lat: 17.4138, lng: 102.7872 };
    const pinned = stops.filter((s) => s.hasCoords);
    const unpinned = stops.filter((s) => !s.hasCoords);
    let ordered = pinned;
    try { if (typeof window.optimizeStopsSequence === 'function' && pinned.length > 1) ordered = window.optimizeStopsSequence(pinned, st.lat, st.lng) || pinned; } catch (_) {}
    return ordered.concat(unpinned);
  }
  function buildStops(items) { return orderStops((items || []).map(stopFromIssued)); }

  const stopKey = (s) => (s.issuedId ? 'i' + s.issuedId : 'c' + caseKey(s.caseNumber) + '|' + house(s.houseNo));
  /**
   * รวมรายการจ่ายหมายเข้ากับเส้นทางเดิม: เพิ่มหมายใหม่, ตัดหมายจากบัญชีที่ส่ง/รายงานแล้ว, คงจุดอื่นที่ผู้ใช้จัดไว้
   * คืน { stops, added, removed }
   */
  function mergeInto(existing, pendingItems) {
    const pendingIds = new Set((pendingItems || []).map((it) => it.id));
    const kept = (existing || []).filter((s) => !(s.source === 'issued' && s.issuedId && !pendingIds.has(s.issuedId) && (!s.deliveryStatus || s.deliveryStatus === 'pending')));
    const removed = (existing || []).length - kept.length;
    const have = new Set(kept.map(stopKey));
    const fresh = buildStops((pendingItems || [])).filter((s) => !have.has(stopKey(s)) && !have.has('c' + caseKey(s.caseNumber) + '|' + house(s.houseNo)));
    // จุดที่ยังปักหมุดไม่ได้ไว้ท้ายสุด
    const isPin = (s) => Boolean(s.lat && s.lng && Number(s.lat) > 0 && Number(s.lng) > 0);
    const stops = [...kept.filter(isPin), ...fresh.filter(isPin), ...kept.filter((s) => !isPin(s)), ...fresh.filter((s) => !isPin(s))];
    return { stops, added: fresh.length, removed };
  }

  function summary(stops) {
    const list = stops || [];
    const pin = (s) => s.lat && s.lng && Number(s.lat) > 0 && Number(s.lng) > 0;
    return {
      total: list.length,
      exact: list.filter((s) => pin(s) && s.matchType !== 'near').length,
      near: list.filter((s) => pin(s) && s.matchType === 'near').length,
      none: list.filter((s) => !pin(s)).length,
    };
  }
  /** แถบแจ้งรายการที่ยังปักหมุดไม่ได้ (ใช้ทั้ง PC/มือถือ) */
  function unpinnedBannerHtml(stops) {
    const sm = summary(stops);
    if (!sm.none) return '';
    return `<div class="slts-unpinned-banner" role="status">
      <i class="fa-solid fa-location-pin-lock"></i>
      <div><b>ยังปักหมุดไม่ได้ ${sm.none} รายการ</b> <span>(ไม่พบพิกัดหรือข้อมูลใกล้เคียงในระบบ — แสดงไว้ท้ายรายการ ขอบแดงประ)</span>
      <div class="slts-unpinned-sub">ไปถึงจุดส่งแล้วถ่ายภาพส่งหมาย ระบบจะบันทึกพิกัดให้ใช้ครั้งต่อไป</div></div></div>`;
  }

  /** ข้อความสรุปหลังดึงรายการ */
  function summaryText(stops) {
    const sm = summary(stops);
    return `ปักหมุดได้ ${sm.exact} · ใกล้เคียง ${sm.near} · ยังปักหมุดไม่ได้ ${sm.none}`;
  }

  SLTS.issuedRoute = { fetchPending, computePending, buildStops, stopFromIssued, mergeInto, summary, summaryText, unpinnedBannerHtml, caseKey, issuedLocText, cache };
})();

/**
 * v2.7.9: อัปโหลดภาพส่งหมายจากรายการในแผนที่เส้นทาง (มือถือ) — ไม่ต้องกรอกข้อมูล
 * - ใช้ข้อมูลคดี/ที่ตั้ง (ตำบล/อำเภอตามรายการ) ของจุดนั้น
 * - อ่านลายน้ำบนภาพ (OCR) → ติ๊ก "ภาพมีลายน้ำแล้ว" + ใช้พิกัดจากลายน้ำ / ไม่มี → พิกัดจาก GPS ในไฟล์ → หมุดของรายการ → ตำแหน่งเครื่อง
 * - ไม่มีลายน้ำและมีพิกัด → ประทับลายน้ำให้
 * - ส่งเข้าคิวอัปโหลดเดียวกับกล้อง (ออฟไลน์ได้ สถานะจุดในแผนที่อัปเดตเอง)
 * การกรอกข้อมูลยังอยู่ในเมนู "อัปโหลด" ปกติเท่านั้น
 */
(function () {
  'use strict';
  // state ของ app.js ประกาศด้วย const (ไม่อยู่บน window) — อ่านผ่านชื่อในขอบเขตส่วนกลาง
  const APP = () => (typeof state !== 'undefined' ? state : (window.state || null));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fileToDataUrl = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
  const loadImg = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  function parseCoord(t) {
    const m = String(t || '').match(/(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)/);
    if (!m) return null;
    const lat = Number(m[1]); const lng = Number(m[2]);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? { lat, lng } : null;
  }
  const fmt = (c) => `${Number(c.lat).toFixed(6)}, ${Number(c.lng).toFixed(6)}`;
  const isPin = (s) => s && s.lat && s.lng && Number(s.lat) > 0 && Number(s.lng) > 0;

  /** ข้อความที่ตั้งของจุด (ตำบล/อำเภอ/จังหวัดตามรายการ) */
  function stopLocText(stop) {
    let t = '';
    try { t = typeof window.getStopDisplayLocationText === 'function' ? window.getStopDisplayLocationText(stop) : ''; } catch (_) { t = ''; }
    t = String(t || stop.locationText || '').trim();
    const add = [];
    if (stop.subdistrict && !t.includes(stop.subdistrict)) add.push('ต.' + stop.subdistrict);
    if (stop.district && !t.includes(stop.district)) add.push('อ.' + stop.district);
    const prov = String(stop.province || (APP() && APP().selectedProvince) || 'อุดรธานี').replace(/^จ(\.|ังหวัด)\s*/, '');
    if (prov && !t.includes(prov)) add.push('จ.' + prov);
    return [t, ...add].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  window.sltsQuickStopUpload = async function (stopIndex) {
    const S = APP() || {};
    const stops = S.currentRouteStops || [];
    const stop = typeof stopIndex === 'number' ? stops[stopIndex] : stopIndex;
    if (!stop) return;
    const caseNumber = String(stop.caseNumber || '').trim();
    const locText = stopLocText(stop);
    const st = { file: null, dataUrl: '', wm: null, token: 0 };
    const nowLocal = toLocalInput(new Date());
    if (typeof window.pauseCameraStream === 'function') window.pauseCameraStream();
    const res = await Swal.fire({
      title: '<span style="font-size:16px"><i class="fa-solid fa-image"></i> อัปโหลดภาพส่งหมาย</span>',
      width: '96%',
      customClass: { popup: 'rounded-2xl' },
      html: `<div style="text-align:left;font-size:13px;line-height:1.55">
        <div style="background:#f5f3ff;border:1px solid #ddd6fe;border-radius:12px;padding:8px 10px">
          <div style="font-weight:800;color:#5b21b6">${esc(caseNumber || '-')}${stop.recipient ? ` <span style="font-weight:600;color:#6b7280">· ${esc(stop.recipient)}</span>` : ''}</div>
          <div><i class="fa-solid fa-location-dot" style="color:#e11d48"></i> ${esc(locText || '-')}</div>
          <div style="font-size:11px;color:#6b7280">ใช้ข้อมูลจากรายการนี้ — ไม่ต้องกรอกข้อมูล</div>
        </div>
        <label style="display:flex;align-items:center;justify-content:center;gap:8px;margin-top:10px;padding:12px;border:2px dashed #a78bfa;border-radius:12px;background:#faf5ff;color:#6d28d9;font-weight:800;cursor:pointer">
          <i class="fa-solid fa-images"></i> <span id="qsPickText">เลือกภาพจากเครื่อง</span>
          <input id="qsFile" type="file" accept="image/*" style="display:none">
        </label>
        <div id="qsPrevWrap" style="display:none;margin-top:8px;background:#0f172a;border-radius:10px"><img id="qsPrev" style="display:block;margin:0 auto;max-height:200px;max-width:100%;border-radius:8px" alt=""></div>
        <div id="qsStatus" style="margin-top:6px;font-size:12px;color:#6b7280">ระบบจะตรวจลายน้ำบนภาพ แล้วอ่านพิกัดและวันที่ให้เอง</div>
        <label style="display:flex;gap:8px;align-items:flex-start;margin-top:8px;padding:8px 10px;border:1px solid #e5e7eb;border-radius:10px">
          <input type="checkbox" id="qsWm" style="width:18px;height:18px;margin-top:1px">
          <span><b>ภาพมีลายน้ำแล้ว</b><br><span style="font-size:11px;color:#6b7280">ติ๊ก = ใช้ภาพตามเดิมและพิกัดจากลายน้ำ · ไม่ติ๊ก = ระบบประทับลายน้ำให้</span></span>
        </label>
        <div style="display:grid;grid-template-columns:1fr;gap:6px;margin-top:8px">
          <div><div style="font-weight:700;font-size:12px">พิกัด <span id="qsCoordSrc" style="font-weight:400;color:#6b7280"></span></div>
            <input id="qsCoord" class="swal2-input" style="margin:2px 0 0;width:100%;height:38px;font-size:14px" placeholder="lat, lng" inputmode="decimal"></div>
          <div><div style="font-weight:700;font-size:12px">วันเวลาส่งหมาย <span id="qsDateSrc" style="font-weight:400;color:#6b7280"></span></div>
            <input id="qsDate" type="datetime-local" class="swal2-input" style="margin:2px 0 0;width:100%;height:38px;font-size:14px" value="${nowLocal}" max="${nowLocal}"></div>
        </div></div>`,
      showCancelButton: true,
      confirmButtonText: '<i class="fa-solid fa-cloud-arrow-up"></i> อัปโหลด',
      cancelButtonText: 'ยกเลิก',
      confirmButtonColor: '#7c3aed',
      didOpen: (pop) => {
        const q = (id) => pop.querySelector('#' + id);
        const setCoord = (c, src, force) => {
          if (!c || (q('qsCoord').dataset.touched && !force)) return;
          q('qsCoord').value = fmt(c); q('qsCoordSrc').textContent = src ? `(${src})` : '';
        };
        // ค่าเริ่มต้น: หมุดของรายการ → ตำแหน่งเครื่อง
        if (isPin(stop)) setCoord(stop, stop.matchType === 'near' ? 'หมุดใกล้เคียงของรายการ — ตรวจสอบ' : 'หมุดของรายการ');
        else if (S.lat && S.lng) setCoord({ lat: S.lat, lng: S.lng }, 'ตำแหน่งปัจจุบันของเครื่อง');
        q('qsCoord').oninput = () => { q('qsCoord').dataset.touched = '1'; q('qsCoordSrc').textContent = '(แก้ไขเอง)'; };
        q('qsDate').oninput = () => { q('qsDate').dataset.touched = '1'; q('qsDateSrc').textContent = '(แก้ไขเอง)'; };
        q('qsWm').onchange = () => { q('qsWm').dataset.touched = '1'; if (q('qsWm').checked && st.wm) setCoord(st.wm, 'จากลายน้ำบนภาพ', true); };
        q('qsFile').onchange = async () => {
          const f = q('qsFile').files && q('qsFile').files[0]; if (!f) return;
          const tk = ++st.token; st.file = f; st.wm = null;
          q('qsPickText').textContent = f.name.length > 28 ? f.name.slice(0, 25) + '…' : f.name;
          try { st.dataUrl = await fileToDataUrl(f); } catch (_) { st.dataUrl = ''; }
          if (tk !== st.token) return;
          q('qsPrev').src = st.dataUrl; q('qsPrevWrap').style.display = st.dataUrl ? '' : 'none';
          const geo = window.SLTS && SLTS.geo;
          q('qsStatus').innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังตรวจลายน้ำบนภาพ…';
          const exif = geo && geo.readExif ? await geo.readExif(f).catch(() => null) : null;
          if (tk !== st.token) return;
          if (exif && Number(exif.lat)) setCoord(exif, 'GPS ในไฟล์ภาพ');
          (geo && geo.readPhotoDate ? geo.readPhotoDate(f, st.dataUrl).catch(() => null) : Promise.resolve(null)).then((r) => {
            if (tk !== st.token || q('qsDate').dataset.touched) return;
            if (r && r.date) { q('qsDate').value = toLocalInput(r.date); q('qsDateSrc').textContent = r.source === 'exif' ? '(จากข้อมูลภาพ)' : r.source === 'ocr' ? '(อ่านจากภาพ — ตรวจสอบ)' : '(วันที่ไฟล์ — ตรวจสอบ)'; }
          });
          let wm = null;
          try { wm = geo && geo.readWatermark ? await geo.readWatermark(st.dataUrl) : null; } catch (_) { wm = null; }
          if (tk !== st.token) return;
          st.wm = wm && Number(wm.lat) && Number(wm.lng) ? wm : null;
          if (!q('qsWm').dataset.touched) q('qsWm').checked = Boolean(st.wm);
          if (st.wm) {
            setCoord(st.wm, 'จากลายน้ำบนภาพ', true);
            q('qsStatus').innerHTML = `<span style="color:#166534;font-weight:800"><i class="fa-solid fa-circle-check"></i> พบลายน้ำบนภาพ</span> — อ่านพิกัด ${Number(st.wm.lat).toFixed(4)}, ${Number(st.wm.lng).toFixed(4)} · ใช้ภาพตามเดิม`;
          } else {
            q('qsStatus').innerHTML = `<span style="color:#b45309;font-weight:800"><i class="fa-solid fa-triangle-exclamation"></i> ไม่พบลายน้ำบนภาพ</span> — ระบบจะประทับลายน้ำให้${q('qsCoord').value ? '' : ' (ใส่พิกัดก่อน)'}`;
          }
        };
      },
      preConfirm: () => {
        const pop = Swal.getPopup(); const q = (id) => pop.querySelector('#' + id);
        if (!st.file || !st.dataUrl) { Swal.showValidationMessage('กรุณาเลือกภาพส่งหมาย'); return false; }
        const raw = q('qsCoord').value.trim(); const c = raw ? parseCoord(raw) : null;
        if (raw && !c) { Swal.showValidationMessage('พิกัดไม่ถูกต้อง (ตัวอย่าง 17.4144, 102.7881)'); return false; }
        const hasWm = q('qsWm').checked;
        if (!hasWm && !c) { Swal.showValidationMessage('ไม่มีลายน้ำบนภาพ — กรุณาใส่พิกัดเพื่อประทับลายน้ำ'); return false; }
        const d = q('qsDate').value ? new Date(q('qsDate').value) : new Date();
        if (isNaN(d) || d.getTime() > Date.now() + 864e5) { Swal.showValidationMessage('วันเวลาส่งหมายไม่ถูกต้อง'); return false; }
        return { coord: c, hasWm, date: d };
      },
    });
    const resume = () => { if (typeof window.resumeCameraStream === 'function') window.resumeCameraStream(); };
    if (!res.isConfirmed) { if (typeof window.showMobileRouteMapModal === 'function') window.showMobileRouteMapModal(); else resume(); return; }
    const v = res.value;
    Swal.fire({ title: 'กำลังเตรียมภาพ…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const u = S.currentUser || {};
      const dateTime = window.WatermarkEngine && WatermarkEngine.formatThaiDateTime ? WatermarkEngine.formatThaiDateTime(v.date) : v.date.toLocaleString('th-TH');
      const fc = (x) => (typeof window.formatFullCoordinateString === 'function' ? window.formatFullCoordinateString(x, 6) : Number(x).toFixed(6));
      const payloadData = {
        caseNumber,
        courtType: stop.courtType || S.selectedCourtCategory || 'ศาลจังหวัด',
        province: String(stop.province || S.selectedProvince || 'อุดรธานี').replace(/^จ(\.|ังหวัด)\s*/, ''),
        district: stop.district || '', subdistrict: stop.subdistrict || '',
        locationType: stop.locationType || 'หมายบ้าน', locationText: locText,
        lat: v.coord ? fc(v.coord.lat) : '', lng: v.coord ? fc(v.coord.lng) : '',
        heading: 0, dateTime,
        uploader: u.username || '', uploadedBy: u.username || '', user_id: u.username || '', uploaderRole: u.role || 'user',
      };
      let dataUrl = st.dataUrl;
      if (!v.hasWm && v.coord && window.WatermarkEngine) {
        const img = await loadImg(st.dataUrl);
        const r = await WatermarkEngine.renderWatermark(img, payloadData);
        if (r && r.dataUrl) dataUrl = r.dataUrl;
      }
      const small = typeof window.compressImageToMax1MB === 'function' ? await window.compressImageToMax1MB(dataUrl) : dataUrl;
      const id = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const fileName = (caseNumber || 'summons').replace(/\//g, '-') + '.jpg';
      const uploadPayload = Object.assign({ action: 'upload_image' }, payloadData, { clientUploadId: id, fileName, imageBase64: small, isManualUpload: true });
      const enq = typeof window.enqueueBackgroundUpload === 'function' ? window.enqueueBackgroundUpload : (typeof enqueueBackgroundUpload === 'function' ? enqueueBackgroundUpload : null);
      if (!enq) throw new Error('ไม่พบคิวอัปโหลด');
      const enqueued = enq({ id, caseNumber, originalCaseNumber: caseNumber, routeStopIndex: typeof stopIndex === 'number' ? stopIndex : null, stopId: stop.id,
        capturedPhotoUrl: small, courtType: payloadData.courtType, locationText: locText, fileName, payload: uploadPayload, isManualUpload: true });
      if (typeof window.setRouteStopDeliveryStatus === 'function') {
        window.setRouteStopDeliveryStatus(caseNumber, 'captured_offline', { capturedAt: new Date().toISOString(), capturedPhotoUrl: small, originalCaseNumber: caseNumber,
          routeStopIndex: typeof stopIndex === 'number' ? stopIndex : null, locationText: locText, id: stop.id });
      }
      if (typeof window.setLastPhotoThumb === 'function') { try { window.setLastPhotoThumb(small, { caseNumber, id }); } catch (_) {} }
      if (enqueued && navigator.onLine && typeof window.processBackgroundQueue === 'function') window.processBackgroundQueue();
      Swal.close();
      if (typeof window.showMobileRouteMapModal === 'function') window.showMobileRouteMapModal();
      setTimeout(() => Swal.fire && Swal.mixin && Swal.mixin({ toast: true, position: 'top', timer: 3000, showConfirmButton: false }).fire({ icon: 'success', title: navigator.onLine ? `กำลังอัปโหลดภาพ ${caseNumber}` : `บันทึกภาพ ${caseNumber} ไว้ในเครื่อง — จะอัปโหลดเมื่อมีสัญญาณ` }), 400);
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'อัปโหลดไม่สำเร็จ', text: (e && e.message) || String(e) });
    }
  };

  // ปุ่ม "แนบภาพ" ในรายการแผนที่เส้นทาง → อัปโหลดแบบไม่ต้องกรอกข้อมูล
  const orig = window.triggerManualStopUpload;
  window.triggerManualStopUpload = function (stopIndex) {
    const stops = (APP() && APP().currentRouteStops) || [];
    const stop = typeof stopIndex === 'number' ? stops[stopIndex] : stopIndex;
    if (stop && String(stop.caseNumber || '').trim()) return window.sltsQuickStopUpload(stopIndex);
    return orig ? orig.apply(this, arguments) : undefined;
  };
})();
