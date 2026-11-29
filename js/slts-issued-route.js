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
  const defaultProvince = () => (window.state && state.currentUser && state.currentUser.assignedProvince) || 'อุดรธานี';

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
    const rows = (window.state && Array.isArray(state.allSheetRows)) ? state.allSheetRows : [];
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
    const st = (window.state && state.routeStartLocation) || { lat: 17.4138, lng: 102.7872 };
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
