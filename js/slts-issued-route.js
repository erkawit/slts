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

  /**
   * v2.8.2: ที่อยู่ที่ใช้แสดง — ถ้าช่องบ้านเลขที่/หมู่ (แก้ไขภายหลัง) ไม่ตรงกับข้อความที่อยู่เดิม ให้ยึดช่องที่แก้แล้ว
   * (เดิมแสดง "171 ม. 9" ทั้งที่แก้เป็น 179 ม. 12 แล้ว)
   */
  function addrText(it) {
    const raw = clean(it.address_raw);
    const hn = String(it.house_no || '').trim(); const mo = moo(it.moo);
    const rawHouse = house(raw.split(/\s(?:ม\.|หมู่)/)[0]); const rawMoo = moo((raw.match(/(?:^|\s)(?:ม\.|หมู่(?:ที่)?)\s*([0-9๐-๙]+)/) || [])[1]);
    const hnNum = house(hn);
    const mismatch = (hnNum && rawHouse && hnNum !== rawHouse) || (mo && rawMoo && mo !== rawMoo) || (!raw && (hn || mo));
    if (!mismatch) return raw;
    const extra = [it.soi && it.soi !== '-' ? 'ซ.' + it.soi : '', it.road && it.road !== '-' ? 'ถ.' + it.road : ''].filter(Boolean).join(' ');
    return [hn, mo ? 'ม. ' + mo : '', extra].filter(Boolean).join(' ');
  }
  /** ประเภทสถานที่จากช่องบ้านเลขที่: ตัวเลข = หมายบ้าน, ที่ทำการ/อบต./เทศบาล = ที่ทำการปกครองส่วนท้องถิ่น, อื่น ๆ = สถานที่อื่น */
  function placeOf(it) {
    const hn = String(it.house_no || '').trim();
    const base = clean(it.address_raw).split(/\s(?:ม\.|หมู่|ต\.|อ\.)/)[0].trim();
    const name = (hn && !/^\d/.test(arabic(hn)) ? hn : (!house(base) && base ? base : '')).trim();
    if (!name) return { type: 'หมายบ้าน', admin: '', other: '' };
    if (/ที่ทำการ|อบต|อ\.บ\.ต|เทศบาล|อบจ|ปกครอง|กำนัน|ผู้ใหญ่บ้าน/.test(name)) return { type: 'ที่ทำการปกครองส่วนท้องถิ่น', admin: name, other: '' };
    return { type: 'อื่นๆ', admin: '', other: name };
  }
  function issuedLocText(it) {
    const raw = addrText(it);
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
  function servedInHistory(it, rows) { return Boolean(servedRow(it, rows)); }
  /** แถวประวัติ (ภาพส่งหมาย) ล่าสุดของหมายนี้ในรอบนี้ หรือ null */
  function servedRow(it, rows) {
    const ck = caseKey(caseOf(it)); if (!ck) return null;
    const from = isoDay(it.entry_date) || isoDay(it.period_start);
    const h = house(it.house_no);
    // v2.9.5: ภาพที่ผู้ใช้ "เอาออกจากหมายนี้" แล้ว ไม่นับว่าหมายนี้ส่งแล้ว
    let det = null; try { det = (JSON.parse(localStorage.getItem('slts_photo_detached_v1') || '{}') || {})['issued_' + it.id] || null; } catch (_) {}
    const rf = (r) => (typeof window.sltsRowFileId === 'function' ? window.sltsRowFileId(r) : String(r['Drive File ID'] || ''));
    const list = historyIndex(rows).get(ck) || [];
    for (let i = list.length - 1; i >= 0; i--) if (servedMatch(it, list[i], from, h, det, rf)) return list[i];
    return null;
  }
  function servedMatch(it, r, from, h, det, rf) {
    return ((r) => {
      if (det && det.length && det.includes(rf(r))) return false;
      const link = Number(r['รหัสหมาย (บัญชีจ่ายหมาย)'] || 0);
      if (link > 0) return link === it.id; // ภาพผูกกับหมายแล้ว → นับเฉพาะหมายนั้น
      if (link === -it.id) return false;
      const rr = String(r['ผู้รับหมาย'] || '').replace(/\(.*?\)/g, '').replace(/[\s.]+/g, '');
      if (rr && rr !== String(it.recipient || '').replace(/\(.*?\)/g, '').replace(/[\s.]+/g, '')) return false; // ผู้รับคนอื่นในคดีเดียวกัน
      if (h) { const rh = house(r['บ้านเลขที่'] || '') || house(String(r['ที่ตั้งส่งหมาย (เต็ม)'] || r['ที่ตั้งส่งหมาย'] || '').split(/\s/)[0]); if (rh && rh !== h) return false; }
      if (!from) return true;
      const d = rowDate(r); return !d || d >= new Date(from.getTime() - 864e5);
    })(r);
  }

  const cache = { items: null, at: 0, pending: null, round: null };
  /**
   * v2.10.11: รอบจ่ายหมายปัจจุบันตามตารางผู้ส่ง (โซน) — เลื่อนโซนแล้ว แผนที่แสดงเฉพาะหมายของรอบใหม่ทันที
   * ไม่อยู่ในตารางผู้ส่ง / ไม่มีตาราง → ไม่กรอง (แสดงทุกรายการที่ยังไม่ส่ง)
   * (หมายของรอบเดิมที่ยังไม่รายงาน ยังทำรายงานได้ตามปกติในหน้ารายงานหมาย — เลือกรอบเดิมได้)
   */
  function roundOk(it) {
    const r = cache.round;
    if (!r || !r.in_roster || !r.period_start) return true;
    if (!it.period_start && !it.period_end) return true;
    // รอบที่จบก่อนรอบปัจจุบันเริ่ม = โซนเดิม (เลื่อนแล้ว) → ไม่แสดง · รอบปัจจุบันและรอบถัดไป (นำเข้าล่วงหน้า) → แสดง
    // v2.20.1: หมายรอบเดิมที่เพิ่งนำเข้า (หรือนำเข้าอีกครั้ง) ในรอบนี้ → แสดงด้วย เพื่อออกส่งและรายงานในรอบใหม่ได้
    return inCurrentPeriod(it) || importedIso(it) >= r.period_start;
  }
  /** ช่วงวันที่จ่ายหมายอยู่ในรอบปัจจุบัน/รอบถัดไป */
  const inCurrentPeriod = (it) => (it.period_end || it.period_start) >= cache.round.period_start;
  /** วันที่นำเข้าล่าสุด (yyyy-mm-dd) จาก ord = มิลลิวินาทีนับจาก 1 ม.ค. 2020 × 10000 + ลำดับในไฟล์ */
  function importedIso(it) {
    if (it.ord == null || it.ord === '') return '';
    const d = new Date(Math.floor(Number(it.ord) / 10000) + 1577836800000);
    return isNaN(d) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  /** รายการจ่ายหมายที่ยังไม่ส่ง/ยังไม่รายงาน ของผู้ใช้ (เจ้าของบัญชีจ่ายหมาย) */
  async function fetchPending(opt) {
    if (!(SLTS.auth && SLTS.auth.getToken && SLTS.auth.getToken())) return [];
    const fresh = opt && opt.fresh;
    if (!fresh && cache.items && Date.now() - cache.at < 60000) return computePending();
    try {
      const [r, zc, vr] = await Promise.all([reportApi('sr_issued_list', {}), reportApi('sr_zone_current', {}).catch(() => null), reportApi('sr_issued_version', {}).catch(() => null)]);
      cache.items = Array.isArray(r.items) ? r.items : []; cache.at = Date.now();
      if (zc && zc.status === 'success') cache.round = zc.current || null;
      if (vr && vr.version) cache.ver = vr.version;
      cache.syncedAt = Date.now();
      try { localStorage.setItem('slts_issued_cache', JSON.stringify({ at: cache.at, items: cache.items, round: cache.round })); } catch (_) {}
    } catch (e) {
      // ออฟไลน์ → ใช้รายการที่เก็บไว้ในเครื่อง
      try { const c = JSON.parse(localStorage.getItem('slts_issued_cache') || 'null'); if (c && Array.isArray(c.items)) { cache.items = c.items; cache.at = c.at || 0; cache.round = c.round || cache.round || null; } } catch (_) {}
      if (!cache.items) return [];
    }
    return computePending();
  }
  // v2.8.3: รุ่นของข้อมูลประวัติ — ใช้เป็นกุญแจแคช (คำนวณหนักเฉพาะเมื่อประวัติ/บัญชีเปลี่ยนจริง)
  function histVer() {
    const rows = (APP() && Array.isArray(APP().allSheetRows)) ? APP().allSheetRows : [];
    const last = rows[rows.length - 1] || {};
    let d = ''; try { d = String((localStorage.getItem('slts_photo_detached_v1') || '').length); } catch (_) {}
    return rows.length + ':' + (last._id || last['Timestamp'] || last['วันที่บันทึก'] || '') + ':' + d;
  }
  let pendingSig = '';
  function computePending() {
    const sig = histVer() + '|' + (cache.at || 0) + '|' + ((cache.items || []).length) + '|' + ((cache.round && cache.round.stamp) || '');
    if (cache.pending && pendingSig === sig) return cache.pending;
    const rows = (APP() && Array.isArray(APP().allSheetRows)) ? APP().allSheetRows : [];
    cache.pending = (cache.items || []).filter((it) => (!it.report_status || it.report_status === 'none') && roundOk(it) && !servedInHistory(it, rows));
    pendingSig = sig;
    cache.served = null;
    return cache.pending;
  }
  /**
   * v2.12.3: หมายของรอบนี้ที่ถ่ายภาพส่งแล้ว (ยังไม่รายงาน) — ยังแสดงในแผนที่และหมุดเป็น "ส่งแล้ว"
   * ให้ค้นหาเจอและถ่ายภาพใหม่ได้ (เดิมถูกตัดออกจากเส้นทางทันทีเมื่อพบภาพในประวัติ)
   */
  /** ตั้งจุดเป็น "ส่งแล้ว" พร้อมหลักฐานภาพจากประวัติ (ระบบตรวจสถานะจะไม่ย้อนกลับเป็นยังไม่ส่ง) */
  function markServed(stop, it) {
    const rows = (APP() && Array.isArray(APP().allSheetRows)) ? APP().allSheetRows : [];
    const r = servedRow(it, rows);
    stop.deliveryStatus = 'uploaded';
    if (r) {
      const fid = typeof window.sltsRowFileId === 'function' ? window.sltsRowFileId(r) : String(r['Drive File ID'] || '');
      const link = r['ลิงก์รูปภาพใน Google Drive'] || r['ลิงก์รูปภาพ'] || '';
      stop.uploadedAt = r['วัน-เวลาบันทึก'] || stop.uploadedAt || new Date().toISOString();
      if (link) stop.capturedPhotoUrl = link;
      if (fid) stop.driveFileId = fid;
      const np = String(r['ไม่มีภาพ (เหตุผล)'] || '').trim(); // v2.14.0: รายงานผลแบบไม่มีภาพ
      if (np && !fid && !link) stop.noPhotoReason = np; else delete stop.noPhotoReason;
    } else if (!stop.uploadedAt) stop.uploadedAt = new Date().toISOString();
    return stop;
  }
  function computeServed() {
    computePending();
    if (cache.served) return cache.served;
    const pend = new Set((cache.pending || []).map((it) => it.id));
    cache.served = (cache.items || []).filter((it) => (!it.report_status || it.report_status === 'none') && roundOk(it) && !pend.has(it.id));
    return cache.served;
  }

  /** แปลงรายการจ่ายหมาย → จุดส่งหมายบนแผนที่ (แคชผลจับคู่ประวัติ — การค้นประวัติทั้งหมดหนักมาก) */
  /** เฉพาะข้อมูลที่ตั้ง/คดีจากบัญชี (ไม่ค้นประวัติ) */
  function placeFields(it) {
    const pl = placeOf(it); const h = house(it.house_no) || '';
    return {
      caseNumber: caseOf(it).trim(), houseNo: pl.type === 'หมายบ้าน' ? h : '', moo: moo(it.moo), locationText: issuedLocText(it),
      subdistrict: it.subdistrict || '', district: it.district || '', province: String(it.province || defaultProvince()).replace(/^จ(\.|ังหวัด)\s*/, ''),
      recipient: it.recipient || '', summonType: it.summon_type || '', seq: it.seq || '',
      locationType: pl.type, localAdminName: pl.admin, customOtherLocationName: pl.other,
    };
  }
  const stopMemo = new Map();
  function stopFromIssued(it) {
    const key = it.id + '|' + (it.updated_at || '') + '|' + histVer();
    const hit = stopMemo.get(key);
    if (hit) return Object.assign({}, hit);
    const out = stopFromIssuedRaw(it);
    if (stopMemo.size > 3000) stopMemo.clear();
    stopMemo.set(key, out);
    return Object.assign({}, out);
  }
  /**
   * v2.12.0: พิกัดโดยประมาณจากประวัติการส่งหมายในพื้นที่เดียวกัน (ค่าเฉลี่ยพิกัด)
   * หมู่บ้านเดียวกัน (อำเภอ + ตำบล + หมู่) → ตำบลเดียวกัน → อำเภอเดียวกัน — ใช้อ้างอิงการสร้างเส้นทาง (หมุดสีเทา)
   */
  const areaName = (v) => String(v || '').replace(/^(อำเภอ|อ\.|ตำบล|ต\.|แขวง|เขต)\s*/, '').replace(/\s+/g, '').trim();
  let areaCache = { rows: null, n: -1, m: null };
  function areaIndex() {
    const rows = (APP() && Array.isArray(APP().allSheetRows)) ? APP().allSheetRows : [];
    if (areaCache.rows === rows && areaCache.n === rows.length && areaCache.m) return areaCache.m;
    const m = new Map();
    const add = (k, lat, lng) => { const a = m.get(k) || { lat: 0, lng: 0, n: 0 }; a.lat += lat; a.lng += lng; a.n += 1; m.set(k, a); };
    rows.forEach((r) => {
      const lat = parseFloat(r['ละติจูด (Lat)'] || r['ละติจูด'] || 0); const lng = parseFloat(r['ลองจิจูด (Lng)'] || r['ลองจิจูด'] || 0);
      if (!(lat > 5 && lat < 21 && lng > 97 && lng < 106)) return;
      const d = areaName(r['อำเภอ']); const t = areaName(r['ตำบล']);
      let mo = moo(r['หมู่'] || '');
      if (!mo) { const mm = String(r['ที่ตั้งส่งหมาย (เต็ม)'] || r['ที่ตั้งส่งหมาย'] || '').match(/(?:ม\.|หมู่ที่|หมู่)\s*([0-9๐-๙]+)/); if (mm) mo = moo(mm[1]); }
      if (!d) return;
      add(`d|${d}`, lat, lng);
      if (t) { add(`t|${d}|${t}`, lat, lng); if (mo) add(`m|${d}|${t}|${mo}`, lat, lng); }
    });
    areaCache = { rows, n: rows.length, m };
    return m;
  }
  function approxCoord(it) {
    const d = areaName(it.district); const t = areaName(it.subdistrict); const mo = moo(it.moo);
    if (!d) return null;
    const m = areaIndex();
    const pick = (k, level) => { const a = m.get(k); return a && a.n ? { lat: a.lat / a.n, lng: a.lng / a.n, level, n: a.n } : null; };
    return (t && mo && pick(`m|${d}|${t}|${mo}`, `หมู่ ${mo} ต.${t}`)) || (t && pick(`t|${d}|${t}`, `ต.${t}`)) || pick(`d|${d}`, `อ.${d}`);
  }

  function stopFromIssuedRaw(it) {
    const province = String(it.province || defaultProvince()).replace(/^จ(\.|ังหวัด)\s*/, '');
    const caseNumber = caseOf(it).trim();
    const loc = issuedLocText(it);
    const pl = placeOf(it);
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
    // v2.12.0: พิกัดที่ระบุเอง (ไม่ต้องแนบภาพ) มาก่อนประวัติ
    const manual = Number(it.pin_lat) && Number(it.pin_lng) ? { lat: Number(it.pin_lat), lng: Number(it.pin_lng) } : null;
    if (manual) mt = { hasCoords: true, lat: manual.lat, lng: manual.lng, matchType: 'exact', matchNote: 'พิกัดที่ระบุเอง', manual: true };
    let approx = null;
    if (!(mt && mt.hasCoords && mt.lat && mt.lng)) { approx = approxCoord(it); if (approx) mt = { hasCoords: true, lat: approx.lat, lng: approx.lng, matchType: 'approx', matchNote: `พิกัดโดยประมาณ (${approx.level})` }; }
    const hasCoords = Boolean(mt && mt.hasCoords && mt.lat && mt.lng);
    const near = hasCoords && mt.matchType === 'near';
    // v2.9.1: ใช้ "ภาพ" จากประวัติเฉพาะเมื่อเป็นหมายเดียวกันจริง (เลขคดีเดียวกัน + บ้านเดียวกัน)
    // พิกัดจากที่อยู่ใกล้เคียง/คดีอื่นใช้ปักหมุดได้ แต่ภาพของคดีอื่นห้ามแสดงเป็นภาพของหมายนี้
    const sameCaseRow = (() => {
      const r = mt && mt.matchedRow; if (!r || near) return false;
      const rc = String(r['เลขคดี'] || r['หมายเลขคดี'] || r['caseNumber'] || '').replace(/\s+/g, '');
      if (!rc || rc !== String(caseNumber).replace(/\s+/g, '')) return false;
      const rh = house(r['บ้านเลขที่'] || '') || house(String(r['ที่ตั้งส่งหมาย (เต็ม)'] || r['ที่ตั้งส่งหมาย'] || '').replace(/^บ้านเลขที่\s*/, '').split(/\s/)[0]);
      return !h || !rh || rh === h;
    })();
    return {
      id: 'issued_' + it.id,
      issuedId: it.id,
      source: 'issued',
      caseNumber,
      courtType: '', prefix: '', caseNo: '', caseYear: '', caseExtra: '',
      locationType: pl.type,
      houseNo: pl.type === 'หมายบ้าน' ? h : '', moo: m,
      localAdminName: pl.admin, customOtherLocationName: pl.other,
      locationText: loc,
      // ตำบล/อำเภอตามบัญชีจ่ายหมายเสมอ
      subdistrict: it.subdistrict || '', district: it.district || '', province,
      recipient: it.recipient || '', summonType: it.summon_type || '', seq: it.seq || '',
      lat: hasCoords ? Number(mt.lat) : null,
      lng: hasCoords ? Number(mt.lng) : null,
      imageUrl: hasCoords && sameCaseRow && !manual && !approx ? (mt.imageUrl || '') : '',
      manualPin: Boolean(manual), approx: Boolean(approx), approxLevel: approx ? approx.level : '',
      dateTime: '',
      deliveryStatus: 'pending',
      capturedPhotoUrl: null, uploadedAt: null, capturedAt: null,
      matchType: hasCoords ? (approx ? 'approx' : near ? 'near' : 'exact') : 'none',
      matchNote: hasCoords ? (approx ? mt.matchNote : near ? `หมุดใกล้เคียง — ${mt.matchNote || 'หมู่บ้านเดียวกัน'}` : (mt.matchNote || 'ตรงกับประวัติ')) : 'ยังปักหมุดไม่ได้ — ไม่พบพิกัดในระบบ',
      isMatched: hasCoords && !near && !approx,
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
  /**
   * v2.8.2: ทำให้จุดจากรายการจ่ายหมายตรงกับบัญชีจ่ายหมายเสมอ (ข้อมูลในบัญชีคือข้อมูลจริง)
   * - เลขคดี/ผู้รับ/ที่อยู่/ตำบล/อำเภอ/ประเภทสถานที่ ดึงจากบัญชีใหม่ทุกครั้ง (เดิมถูกข้อมูลของหมายอื่นในคดีเดียวกันเขียนทับ)
   * - หมุดคำนวณใหม่จากประวัติ (ยกเว้นจุดที่ผู้ใช้ปักเอง หรือส่งแล้ว)
   * - จุดซ้ำ (issuedId เดียวกัน) ตัดออก, หมายที่ไม่อยู่ในบัญชีที่ยังไม่ส่งแล้ว (และยังไม่ส่งในเส้นทางนี้) ตัดออก
   * คืน { stops, changed, removed }
   */
  const PLACE_KEYS = ['caseNumber', 'houseNo', 'moo', 'locationText', 'subdistrict', 'district', 'province', 'recipient', 'summonType', 'seq', 'locationType', 'localAdminName', 'customOtherLocationName'];
  const PIN_KEYS = ['lat', 'lng', 'imageUrl', 'matchType', 'matchNote', 'isMatched', 'hasCoords', 'unpinned', 'manualPin', 'approx', 'approxLevel'];
  let lastQuietSig = '';
  function reconcile(stops, pendingItems) {
    const list = Array.isArray(stops) ? stops : [];
    // ข้อมูลเหมือนรอบก่อนที่ตรวจแล้วไม่มีอะไรต้องแก้ → ข้ามทันที (เรียกทุกครั้งที่ซิงค์เส้นทาง)
    let sig = '';
    if (!pendingItems) {
      let h = 0; const t = list.map((x) => x ? `${x.issuedId || ''}~${x.locationText || ''}~${x.caseNumber || ''}~${x.deliveryStatus || ''}~${x.lat || ''}` : '').join('^');
      for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
      sig = h + '|' + list.length + '|' + (cache.at || 0) + '|' + histVer();
      if (sig === lastQuietSig) return { stops: list, changed: false, removed: 0 };
    }
    if (!cache.items && !pendingItems) {
      try { const c = JSON.parse(localStorage.getItem('slts_issued_cache') || 'null'); if (c && Array.isArray(c.items)) { cache.items = c.items; cache.at = c.at || 0; cache.round = c.round || cache.round || null; } } catch (_) {}
    }
    if (!cache.items && !pendingItems) return { stops: list, changed: false, removed: 0 };
    const pend = pendingItems || cache.pending || computePending();
    const byId = new Map(pend.map((it) => [it.id, it]));
    const servedById = new Map((cache.items ? computeServed() : []).map((it) => [it.id, it])); // v2.12.3
    const allById = new Map((cache.items || pendingItems || []).map((it) => [it.id, it]));
    const seen = new Set(); const out = []; let changed = false; let removed = 0;
    for (const s of list) {
      if (!s || s.source !== 'issued' || !s.issuedId) { out.push(s); continue; }
      if (seen.has(s.issuedId)) { changed = true; removed++; continue; }
      seen.add(s.issuedId);
      // v2.12.3: ถ่ายภาพส่งแล้ว (พบในประวัติ) → คงไว้ในเส้นทางเป็น "ส่งแล้ว" ไม่ตัดทิ้ง
      if (!byId.has(s.issuedId) && servedById.has(s.issuedId) && (!s.deliveryStatus || s.deliveryStatus === 'pending')) { markServed(s, servedById.get(s.issuedId)); changed = true; }
      const done = s.deliveryStatus && s.deliveryStatus !== 'pending';
      const it = byId.get(s.issuedId) || (done ? allById.get(s.issuedId) : null);
      if (!it) { if (done) out.push(s); else { changed = true; removed++; } continue; }
      // ตรวจข้อมูลที่ตั้งก่อน (เบา ไม่ค้นประวัติ) — ค้นประวัติเพื่อปักหมุดใหม่เฉพาะจุดที่ข้อมูลผิดจริง
      const fp = placeFields(it);
      let wrong = false;
      for (const k of PLACE_KEYS) if ((s[k] == null ? '' : s[k]) !== (fp[k] == null ? '' : fp[k])) { s[k] = fp[k]; changed = true; wrong = true; }
      // v2.9.1: ภาพอ้างอิงจากประวัติที่เคยติดมาจากคดีอื่น → คำนวณใหม่ครั้งเดียว (ผลถูกจำไว้ ไม่หนัก)
      if (!wrong && !s.__imgV291 && s.imageUrl) { const f0 = stopFromIssued(it); if ((f0.imageUrl || '') !== s.imageUrl) { s.imageUrl = f0.imageUrl || ''; changed = true; } }
      s.__imgV291 = 1;
      // v2.12.0: พิกัดที่ระบุเองเปลี่ยน / จุดที่ยังไม่มีหมุดแต่หาพิกัดโดยประมาณได้ → ปักหมุดใหม่
      const pinSig = Number(it.pin_lat) && Number(it.pin_lng) ? `${it.pin_lat},${it.pin_lng}` : '';
      const pinChanged = (s.__pinSig || '') !== pinSig || (!pinSig && s.manualPin);
      const needApprox = !s.hasCoords && !s.__approxV1200;
      s.__pinSig = pinSig; s.__approxV1200 = 1;
      if ((wrong || pinChanged || needApprox) && !done && (!s.userPinned || pinSig)) {
        if (pinSig) s.userPinned = false; // พิกัดที่ระบุเองบนเซิร์ฟเวอร์ใช้แทนหมุดที่ปักไว้ในเครื่อง
        const f = stopFromIssued(it);
        for (const k of PIN_KEYS) if ((s[k] == null ? null : s[k]) !== (f[k] == null ? null : f[k])) { s[k] = f[k]; changed = true; }
      }
      out.push(s);
    }
    if (sig && !changed) lastQuietSig = sig;
    return { stops: out, changed, removed };
  }

  function mergeInto(existing, pendingItems) {
    const pendingIds = new Set((pendingItems || []).map((it) => it.id));
    const rc = reconcile(existing || [], pendingItems || []);
    const kept = rc.stops.filter((s) => !(s.source === 'issued' && s.issuedId && !pendingIds.has(s.issuedId) && (!s.deliveryStatus || s.deliveryStatus === 'pending')));
    const removed = rc.removed + (rc.stops.length - kept.length);
    const have = new Set(kept.map(stopKey));
    const notHave = (s) => !have.has(stopKey(s)) && !have.has('c' + caseKey(s.caseNumber) + '|' + house(s.houseNo));
    const fresh = buildStops((pendingItems || [])).filter(notHave);
    // v2.12.3: หมายที่ถ่ายภาพส่งแล้วแต่ไม่มีในเส้นทาง → เพิ่มเป็นจุด "ส่งแล้ว" (ค้นหาเจอ / ถ่ายภาพใหม่ได้)
    const servedStops = (cache.items ? computeServed() : []).filter((it) => !pendingIds.has(it.id)).map((it) => markServed(stopFromIssued(it), it)).filter(notHave);
    fresh.push(...servedStops);
    // จุดที่ยังปักหมุดไม่ได้ไว้ท้ายสุด
    const isPin = (s) => Boolean(s.lat && s.lng && Number(s.lat) > 0 && Number(s.lng) > 0);
    const stops = [...kept.filter(isPin), ...fresh.filter(isPin), ...kept.filter((s) => !isPin(s)), ...fresh.filter((s) => !isPin(s))];
    return { stops, added: fresh.length, removed, changed: rc.changed };
  }

  function summary(stops) {
    const list = stops || [];
    const pin = (s) => s.lat && s.lng && Number(s.lat) > 0 && Number(s.lng) > 0;
    return {
      total: list.length,
      exact: list.filter((s) => pin(s) && s.matchType !== 'near' && s.matchType !== 'approx').length,
      near: list.filter((s) => pin(s) && s.matchType === 'near').length,
      approx: list.filter((s) => pin(s) && s.matchType === 'approx').length,
      manual: list.filter((s) => pin(s) && s.manualPin).length,
      none: list.filter((s) => !pin(s)).length,
    };
  }
  /** แถบแจ้งรายการที่ยังปักหมุดไม่ได้ (ใช้ทั้ง PC/มือถือ) */
  function unpinnedBannerHtml(stops) {
    const sm = summary(stops);
    if (!sm.none) return '';
    return `<div class="slts-unpinned-banner" role="status">
      <i class="fa-solid fa-location-pin-lock"></i>
      <div><b>ยังปักหมุดไม่ได้ ${sm.none} รายการ</b> <span>(ไม่พบพิกัด/ข้อมูลอำเภอในระบบ — แสดงไว้ท้ายรายการ ขอบแดงประ)</span>
      <div class="slts-unpinned-sub">กด "ระบุพิกัด" เพื่อวางหมุดเองได้โดยไม่ต้องแนบภาพ หรือถ่ายภาพส่งหมายเมื่อถึงจุดส่ง</div></div></div>`;
  }

  /** ข้อความสรุปหลังดึงรายการ */
  function summaryText(stops) {
    const sm = summary(stops);
    return `ปักหมุดได้ ${sm.exact}${sm.manual ? ` (ระบุเอง ${sm.manual})` : ''} · ใกล้เคียง ${sm.near} · โดยประมาณ ${sm.approx} · ยังปักหมุดไม่ได้ ${sm.none}`;
  }

  /** ล้างแคช (เช่น หลังเลื่อนโซน) — ครั้งถัดไปดึงจากเซิร์ฟเวอร์ใหม่ */
  function invalidate() { cache.at = 0; cache.pending = null; pendingSig = ''; }
  /**
   * v2.10.13: มีการเปลี่ยนแปลงบัญชีจ่ายหมาย (นำเข้า/แก้ไข/รายงาน) หรือเลื่อนโซน ตั้งแต่ซิงค์ครั้งล่าสุดหรือไม่ (ถามเซิร์ฟเวอร์แบบเบา)
   * @returns {Promise<boolean|null>} null = ตรวจไม่ได้ (ออฟไลน์)
   */
  async function checkVersion() {
    if (!(SLTS.auth && SLTS.auth.getToken && SLTS.auth.getToken()) || !navigator.onLine) return null;
    try {
      const vr = await reportApi('sr_issued_version', {});
      if (!vr || !vr.version) return null;
      return !cache.ver || vr.version !== cache.ver;
    } catch (_) { return null; }
  }
  /** สถานะรอบปัจจุบัน: { round, inRound: จำนวนหมายในบัญชีของรอบนี้ (ทุกสถานะ), needImport } */
  function roundStatus() {
    const r = cache.round;
    if (!r || !r.in_roster || !r.period_start || !cache.items) return { round: r || null, inRound: -1, needImport: false };
    const n = cache.items.filter((it) => (it.period_start || it.period_end) && inCurrentPeriod(it)).length;
    return { round: r, inRound: n, needImport: n === 0 };
  }
  /** แบนเนอร์บนรายการมือถือ: เลื่อนโซนแล้วแต่ยังไม่มีบัญชีจ่ายหมายของรอบใหม่ */
  function importBannerHtml() {
    const st = roundStatus();
    if (!st.needImport) return '';
    const th = (iso) => { try { return new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }); } catch (_) { return iso; } };
    return `<div class="slts-import-banner"><div><b><i class="fa-solid fa-arrows-rotate"></i> รอบใหม่${st.round.zone_name ? ' · ' + st.round.zone_name : ''}</b><span>${th(st.round.period_start)} – ${th(st.round.period_end)} · ยังไม่มีบัญชีจ่ายหมายของรอบนี้</span></div>
      <button type="button" onclick="window.sltsImportIssuedExcel()"><i class="fa-solid fa-file-excel"></i> นำเข้าบัญชีจ่ายหมาย</button></div>`;
  }
  /** v2.12.0: บันทึกพิกัดที่ระบุเอง (null = ล้าง) */
  async function setPin(issuedId, lat, lng) {
    const r = await reportApi('sr_issued_pin', { id: issuedId, lat: lat == null ? null : lat, lng: lng == null ? null : lng });
    invalidate();
    return r;
  }
  SLTS.issuedRoute = { setPin, approxCoord, invalidate, checkVersion, syncInfo: () => ({ at: cache.syncedAt || cache.at || 0, count: (cache.items || []).length, pending: (cache.pending || []).length }), roundOf: () => cache.round, roundStatus, importBannerHtml, fetchPending, computePending, buildStops, stopFromIssued, mergeInto, reconcile, addrText, placeOf, summary, summaryText, unpinnedBannerHtml, caseKey, issuedLocText, cache, caseOf, servedRow };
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

  /**
   * v2.8.0: แผ่นอัปโหลดซ้อนบนแผนที่ (ไม่ปิดแผนที่ → กลับมาไม่ต้องโหลดใหม่)
   * แตะ "แนบภาพ" → เปิดคลังภาพทันที → ระบบอ่านลายน้ำ/พิกัด/วันที่เอง → แตะ "อัปโหลด"
   * ไม่มีช่องบังคับกรอก (แก้ไขได้เมื่อต้องการ) · เลื่อนหลบแป้นพิมพ์
   */
  window.sltsQuickStopUpload = function (stopIndex) {
    const S = APP() || {};
    const stops = S.currentRouteStops || [];
    const stop = typeof stopIndex === 'number' ? stops[stopIndex] : stopIndex;
    if (!stop) return;
    const caseNumber = String(stop.caseNumber || '').trim();
    const locText = stopLocText(stop);
    const st = { file: null, dataUrl: '', wm: null, coord: null, coordSrc: '', date: new Date(), dateSrc: 'เวลาปัจจุบัน', token: 0, busy: false, hasWm: false, wmTouched: false };
    if (window.SLTS && SLTS.geo && SLTS.geo.warmOcr) SLTS.geo.warmOcr();

    const old = document.getElementById('sltsQuickUpload'); if (old) old.remove();
    const ov = document.createElement('div');
    ov.id = 'sltsQuickUpload';
    ov.className = 'slts-qu';
    ov.innerHTML = `<div class="slts-qu-sheet" role="dialog" aria-label="อัปโหลดภาพส่งหมาย">
      <div class="slts-qu-head"><b><i class="fa-solid fa-image"></i> อัปโหลดภาพส่งหมาย</b><button type="button" class="slts-qu-x" data-qu="close" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
      <div class="slts-qu-body">
        <div class="slts-qu-info"><div class="c">${esc(caseNumber || '-')}${stop.recipient ? ` <span>· ${esc(stop.recipient)}</span>` : ''}</div>
          <div><i class="fa-solid fa-location-dot"></i> ${esc(locText || '-')}</div><div class="n">ข้อมูลคดีและที่ตั้งใช้จากรายการนี้ — ไม่ต้องกรอก</div></div>
        <input type="file" accept="image/*" data-qu="file" hidden>
        <button type="button" class="slts-qu-pick" data-qu="pick"><i class="fa-solid fa-images"></i> <span>เลือกภาพจากเครื่อง</span></button>
        <div class="slts-qu-prev" hidden><img alt=""></div>
        <div class="slts-qu-status" data-qu="status"></div>
        <div class="slts-qu-sum" hidden>
          <label class="slts-qu-wm"><input type="checkbox" data-qu="wm"> <span><b>ภาพมีลายน้ำแล้ว</b><small>ติ๊ก = ใช้ภาพตามเดิม · ไม่ติ๊ก = ระบบประทับลายน้ำให้</small></span></label>
          <div class="slts-qu-row"><i class="fa-solid fa-location-crosshairs"></i> <span data-qu="coordTxt">-</span></div>
          <div class="slts-qu-row"><i class="fa-regular fa-calendar"></i> <span data-qu="dateTxt">-</span></div>
          <button type="button" class="slts-qu-edit" data-qu="edit"><i class="fa-solid fa-pen"></i> แก้ไขพิกัด / วันเวลา</button>
          <div class="slts-qu-fields" hidden>
            <label>พิกัด (lat, lng)<input data-qu="coord" inputmode="decimal" autocomplete="off" placeholder="17.4144, 102.7881"></label>
            <label>วันเวลาส่งหมาย<input data-qu="date" type="datetime-local"></label>
          </div>
        </div>
      </div>
      <div class="slts-qu-foot"><button type="button" class="slts-qu-btn" data-qu="close">ยกเลิก</button><button type="button" class="slts-qu-btn primary" data-qu="go" disabled><i class="fa-solid fa-cloud-arrow-up"></i> อัปโหลด</button></div>
    </div>`;
    document.body.appendChild(ov);
    const $q = (k) => ov.querySelector(`[data-qu="${k}"]`);
    const fileIn = $q('file');

    // ---- หลบแป้นพิมพ์: ความสูงแผ่น = พื้นที่ที่มองเห็นจริง และเลื่อนช่องที่พิมพ์มากลางจอ ----
    const vv = window.visualViewport;
    const fit = () => { const h = vv ? vv.height : window.innerHeight; ov.style.height = h + 'px'; ov.style.top = (vv ? vv.offsetTop : 0) + 'px'; };
    fit();
    if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
    ov.addEventListener('focusin', (e) => { if (/INPUT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'checkbox') setTimeout(() => { try { e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {} }, 300); });
    const close = () => { if (vv) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); } ov.remove(); };

    const showSummary = () => {
      $q('coordTxt').innerHTML = st.coord ? `${st.coord.lat.toFixed(6)}, ${st.coord.lng.toFixed(6)} <small>(${esc(st.coordSrc)})</small>` : '<span style="color:#b45309">ไม่มีพิกัด — บันทึกภาพได้ แต่จะไม่มีพิกัด</span>';
      $q('dateTxt').innerHTML = `${esc(window.WatermarkEngine && WatermarkEngine.formatThaiDateTime ? WatermarkEngine.formatThaiDateTime(st.date) : st.date.toLocaleString('th-TH'))} <small>(${esc(st.dateSrc)})</small>`;
      $q('coord').value = st.coord ? fmt(st.coord) : '';
      $q('date').value = toLocalInput(st.date); $q('date').max = toLocalInput(new Date());
      $q('wm').checked = st.hasWm;
    };
    const setCoord = (c, src) => { if (c && Number(c.lat) && Number(c.lng)) { st.coord = { lat: Number(c.lat), lng: Number(c.lng) }; st.coordSrc = src; return true; } return false; };

    $q('pick').onclick = () => fileIn.click();
    ov.querySelectorAll('[data-qu="close"]').forEach((b) => { b.onclick = close; });
    $q('edit').onclick = () => { const f = ov.querySelector('.slts-qu-fields'); f.hidden = !f.hidden; if (!f.hidden) setTimeout(() => $q('coord').focus(), 50); };
    $q('wm').onchange = () => { st.wmTouched = true; st.hasWm = $q('wm').checked; if (st.hasWm && st.wm) setCoord(st.wm, 'จากลายน้ำบนภาพ'); showSummary(); };
    $q('coord').oninput = () => { const c = parseCoord($q('coord').value); if (c) { st.coord = c; st.coordSrc = 'แก้ไขเอง'; } else if (!$q('coord').value.trim()) { st.coord = null; } $q('coordTxt').innerHTML = st.coord ? `${fmt(st.coord)} <small>(แก้ไขเอง)</small>` : 'ไม่มีพิกัด'; };
    $q('date').oninput = () => { const d = new Date($q('date').value); if (!isNaN(d)) { st.date = d; st.dateSrc = 'แก้ไขเอง'; } };

    fileIn.onchange = async () => {
      const f = fileIn.files && fileIn.files[0]; if (!f) return;
      const tk = ++st.token; st.file = f; st.wm = null; st.coord = null; st.wmTouched = false;
      $q('go').disabled = true;
      $q('pick').querySelector('span').textContent = 'เลือกภาพใหม่';
      try { st.dataUrl = await fileToDataUrl(f); } catch (_) { st.dataUrl = ''; }
      if (tk !== st.token) return;
      const pv = ov.querySelector('.slts-qu-prev'); pv.hidden = !st.dataUrl; pv.querySelector('img').src = st.dataUrl;
      const geo = window.SLTS && SLTS.geo;
      // ค่าเริ่มต้นทันที (ไม่ต้องรอ OCR): GPS ในไฟล์ → หมุดของรายการ → ตำแหน่งเครื่อง ; วันที่จากข้อมูลภาพ/ไฟล์
      const exif = geo && geo.readExif ? await geo.readExif(f).catch(() => null) : null;
      if (tk !== st.token) return;
      setCoord(exif, 'GPS ในไฟล์ภาพ') || (isPin(stop) && setCoord(stop, stop.matchType === 'near' ? 'หมุดใกล้เคียงของรายการ' : 'หมุดของรายการ')) || (S.lat && S.lng && setCoord({ lat: S.lat, lng: S.lng }, 'ตำแหน่งเครื่อง'));
      const pd = geo && geo.readPhotoDate ? await geo.readPhotoDate(f, null, { ocr: false }).catch(() => null) : null;
      if (pd && pd.date) { st.date = pd.date; st.dateSrc = pd.source === 'exif' ? 'จากข้อมูลภาพ' : 'วันที่ของไฟล์'; }
      st.hasWm = false; showSummary(); ov.querySelector('.slts-qu-sum').hidden = false;
      $q('go').disabled = false; // อัปโหลดได้ทันที ไม่ต้องรอผลอ่านลายน้ำ
      $q('status').innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังอ่านลายน้ำบนภาพ… (อัปโหลดได้เลยถ้าไม่ต้องการรอ)';
      let wm = null;
      const t0 = Date.now();
      try { wm = geo && geo.readWatermark ? await geo.readWatermark(st.dataUrl, null, { fast: true }) : null; } catch (_) { wm = null; }
      if (tk !== st.token || !ov.isConnected) return;
      st.wm = wm && Number(wm.lat) && Number(wm.lng) ? wm : null;
      if (!st.wmTouched) st.hasWm = Boolean(st.wm);
      if (st.wm && st.hasWm) { setCoord(st.wm, 'จากลายน้ำบนภาพ'); if (st.wm.date) { st.date = st.wm.date; st.dateSrc = 'จากลายน้ำบนภาพ'; } }
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      $q('status').innerHTML = st.wm
        ? `<span class="ok"><i class="fa-solid fa-circle-check"></i> พบลายน้ำบนภาพ</span> — ใช้พิกัดจากลายน้ำ และใช้ภาพตามเดิม <small>(${sec} วินาที)</small>`
        : `<span class="warn"><i class="fa-solid fa-circle-info"></i> ไม่พบลายน้ำบนภาพ</span> — ${st.coord ? 'ระบบจะประทับลายน้ำให้' : 'บันทึกภาพตามเดิม (ไม่มีพิกัด)'} <small>(${sec} วินาที)</small>`;
      showSummary();
    };

    $q('go').onclick = async () => {
      if (st.busy || !st.file || !st.dataUrl) return;
      st.busy = true; $q('go').disabled = true; $q('go').innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังเตรียมภาพ…';
      try {
        const u = S.currentUser || {};
        const dateTime = window.WatermarkEngine && WatermarkEngine.formatThaiDateTime ? WatermarkEngine.formatThaiDateTime(st.date) : st.date.toLocaleString('th-TH');
        const fc = (x) => (typeof window.formatFullCoordinateString === 'function' ? window.formatFullCoordinateString(x, 6) : Number(x).toFixed(6));
        const payloadData = {
          caseNumber,
          courtType: stop.courtType || S.selectedCourtCategory || 'ศาลจังหวัด',
          province: String(stop.province || S.selectedProvince || 'อุดรธานี').replace(/^จ(\.|ังหวัด)\s*/, ''),
          district: stop.district || '', subdistrict: stop.subdistrict || '',
          locationType: stop.locationType || 'หมายบ้าน', locationText: locText,
          lat: st.coord ? fc(st.coord.lat) : '', lng: st.coord ? fc(st.coord.lng) : '',
          heading: 0, dateTime, recipient: stop.recipient || '',
          uploader: u.username || '', uploadedBy: u.username || '', user_id: u.username || '', uploaderRole: u.role || 'user',
        };
        let dataUrl = st.dataUrl;
        if (!st.hasWm && st.coord && window.WatermarkEngine) {
          const img = await loadImg(st.dataUrl);
          const r = await WatermarkEngine.renderWatermark(img, payloadData);
          if (r && r.dataUrl) dataUrl = r.dataUrl;
        }
        const small = typeof window.compressImageToMax1MB === 'function' ? await window.compressImageToMax1MB(dataUrl) : dataUrl;
        const id = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        const fileName = (caseNumber || 'summons').replace(/\//g, '-') + '.jpg';
        const uploadPayload = Object.assign({ action: 'upload_image' }, payloadData, { clientUploadId: id, fileName, imageBase64: small, stopId: stop.id || '' });  // v2.9.1: เป็นรายการใหม่เสมอ (ไม่แทนที่รายการอื่นของเลขคดีเดียวกัน)
        const enq = typeof window.enqueueBackgroundUpload === 'function' ? window.enqueueBackgroundUpload : null;
        if (!enq) throw new Error('ไม่พบคิวอัปโหลด');
        const idx = typeof stopIndex === 'number' ? stopIndex : null;
        const enqueued = enq({ id, caseNumber, originalCaseNumber: caseNumber, routeStopIndex: idx, stopId: stop.id, capturedPhotoUrl: small, courtType: payloadData.courtType, locationText: locText, fileName, payload: uploadPayload, isManualUpload: true });
        if (typeof window.setRouteStopDeliveryStatus === 'function') {
          window.setRouteStopDeliveryStatus(caseNumber, 'captured_offline', { capturedAt: new Date().toISOString(), capturedPhotoUrl: small, originalCaseNumber: caseNumber, routeStopIndex: idx, locationText: locText, id: stop.id });
        }
        if (typeof window.setLastPhotoThumb === 'function') { try { window.setLastPhotoThumb(small, { caseNumber, id }); } catch (_) {} }
        if (enqueued && navigator.onLine && typeof window.processBackgroundQueue === 'function') window.processBackgroundQueue();
        close();
        // แผนที่ยังเปิดอยู่ → วาดรายการใหม่ในที่เดิม (ไม่ต้องเปิดแผนที่ใหม่)
        if (document.getElementById('mobileMapRouteStopsList') && typeof window.renderMobileRouteList === 'function') { try { window.renderMobileRouteList(); } catch (_) {} }
        // v2.9.0: อัปโหลดเงียบ ๆ เบื้องหลัง (สถานะดูได้จากป้ายในรายการ / ตัวเลขคิว)
      } catch (e) {
        st.busy = false; $q('go').disabled = false; $q('go').innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> อัปโหลด';
        $q('status').innerHTML = `<span class="err"><i class="fa-solid fa-triangle-exclamation"></i> อัปโหลดไม่สำเร็จ: ${esc((e && e.message) || e)}</span>`;
      }
    };
    // เปิดคลังภาพทันที (อยู่ในจังหวะที่ผู้ใช้แตะปุ่ม)
    try { fileIn.click(); } catch (_) {}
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
