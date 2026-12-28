/**
 * v2.14.0: รายงานผลหมายจากแอป กรณีไม่มีภาพ (ส่งไม่ได้ / ผู้รับเซ็นรับหมาย / รายงานตามข้อมูลในระบบ / อื่นๆ)
 * - บันทึกผลการส่งหมาย + เหตุที่ไม่มีภาพ ไว้ที่รายการจ่ายหมาย (sr_issued.prefill.field_result)
 *   → หน้าเว็บ "รายงานผลหมาย" ใช้เป็นค่าเริ่มต้น (ผล / วันที่ส่ง / ยืนยันไม่มีภาพ) และแสดงป้ายในตาราง
 * - หมายที่ยังไม่มีภาพ → สร้างรายการ "ไม่มีภาพ (เหตุผล)" ในประวัติ (นับว่าส่งแล้ว ไม่ขึ้นเตือนว่ายังไม่มีภาพ)
 * - หมายที่มีภาพแล้ว → บันทึกเฉพาะผล (คงภาพเดิมไว้)
 */
(function () {
  'use strict';
  const APP = () => (typeof state !== 'undefined' ? state : window.state) || {};
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const L = () => window.SltsReportLogic || {};
  const IR = () => (window.SLTS && SLTS.issuedRoute) || null;

  const REASONS = {
    unserved: { label: 'ส่งไม่ได้', codes: ['005', '006', '008', '014', '015', '016', '017', '018', '019'], def: '005' },
    signed: { label: 'ผู้รับเซ็นรับหมาย / มารับหมายเอง (ไม่มีภาพถ่าย)', codes: ['002', '012', '013', '004'], def: '002' },
    db: { label: 'รายงานตามข้อมูลในระบบ', codes: null, def: '' },
    other: { label: 'อื่น ๆ (ระบุ)', codes: null, def: '009' },
  };
  const NEED_EXTRA = ['007', '008', '009'];
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  function itemOf(stop) {
    const ir = IR(); const items = (ir && ir.cache && ir.cache.items) || [];
    return items.find((x) => x.id === stop.issuedId) || null;
  }
  /** ผลที่รายงานจากแอปไว้แล้วของจุดนี้ (หรือ null) */
  function fieldResultOf(stop) {
    const it = stop && stop.issuedId ? itemOf(stop) : null;
    return (it && it.prefill && it.prefill.field_result) || null;
  }
  function resultLabel(fr) {
    if (!fr) return '';
    const t = (L().resultText && L().resultText(fr.code)) || fr.code;
    return `${t}${fr.extra ? ' ' + fr.extra : ''}`;
  }
  /** ข้อความสั้นสำหรับแสดงในรายการ/รายละเอียด */
  window.sltsFieldResultText = function (stop) {
    const fr = fieldResultOf(stop); if (!fr) return '';
    const rs = REASONS[fr.reason_type];
    if (fr.has_photo) return resultLabel(fr);
    return `${resultLabel(fr)} · ไม่มีภาพ${fr.reason_type === 'unserved' ? '' : ': ' + (fr.reason || (rs ? rs.label : ''))}`;
  };

  async function reportApi(action, data) {
    const res = await (SLTS.nativeFetch || fetch)(SLTS.apiBase() + '/api/report', {
      method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (SLTS.auth && SLTS.auth.getToken ? SLTS.auth.getToken() : '') },
      body: JSON.stringify(Object.assign({ action }, data || {})),
    });
    const j = await res.json().catch(() => ({ status: 'error', message: 'HTTP ' + res.status }));
    if (j.status !== 'success') throw new Error(j.message || 'เกิดข้อผิดพลาด');
    return j;
  }
  function thaiStamp(iso) {
    const t = todayIso(); const d = new Date(iso + 'T12:00:00'); const now = new Date();
    if (iso === t) d.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), 0);
    return (window.WatermarkEngine && WatermarkEngine.formatThaiDateTime) ? WatermarkEngine.formatThaiDateTime(d) : d.toLocaleString('th-TH');
  }
  /** แถวประวัติ "ไม่มีภาพ" ของหมายนี้ (สำหรับล้างผล) */
  function noPhotoRow(it) {
    const rows = APP().allSheetRows || [];
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (Number(r['รหัสหมาย (บัญชีจ่ายหมาย)'] || 0) === it.id && String(r['ไม่มีภาพ (เหตุผล)'] || '').trim() && !String(r['Drive File ID'] || '').trim()) return r;
    }
    return null;
  }
  async function refreshAfter() {
    try { if (typeof window.sltsQuietRefreshRows === 'function') await window.sltsQuietRefreshRows(); } catch (_) {}
    try { IR() && IR().invalidate(); } catch (_) {}
    try {
      if (typeof sltsMobileLogic === 'function' && sltsMobileLogic()) { await window.sltsEnsureMobileIssuedRoute({ fresh: true }); window.sltsRefreshMobileRouteView(); }
      else if (typeof window.sltsSyncIssuedIntoMap === 'function') await window.sltsSyncIssuedIntoMap({ fresh: true });
    } catch (_) {}
  }

  window.sltsOpenFieldReport = async function (index) {
    const st = APP();
    const stop = (st.currentRouteStops || [])[index];
    if (!stop) return;
    if (!(stop.source === 'issued' && stop.issuedId)) return Swal.fire({ icon: 'info', title: 'รายงานผลได้เฉพาะรายการจ่ายหมาย', text: 'จุดนี้ไม่ได้มาจากบัญชีจ่ายหมาย' });
    let it = itemOf(stop);
    if (!it) { try { await IR().fetchPending({ fresh: true }); } catch (_) {} it = itemOf(stop); }
    if (!it) return Swal.fire({ icon: 'warning', title: 'ไม่พบรายการในบัญชีจ่ายหมาย', text: 'ซิงค์รายการจ่ายหมายใหม่แล้วลองอีกครั้ง' });
    if (it.report_status && it.report_status !== 'none') {
      const go = await Swal.fire({ icon: 'info', title: 'หมายนี้รายงานผลในหน้าเว็บแล้ว', text: 'ผลที่บันทึกจากแอปจะใช้เมื่อเปิดแบบรายงานใหม่/กดล้างค่า เท่านั้น — ต้องการบันทึกต่อหรือไม่', showCancelButton: true, confirmButtonText: 'บันทึกต่อ', cancelButtonText: 'ยกเลิก' });
      if (!go.isConfirmed) return;
    }
    const prev = (it.prefill && it.prefill.field_result) || null;
    const pd = typeof getStopDisplayPhotoData === 'function' ? getStopDisplayPhotoData(stop) : {};
    const hasPhoto = Boolean(pd && pd.hasPhoto && !pd.isReference);
    const codes = (L().RESULT_CODES || []);
    const today = todayIso();
    const rt0 = (prev && prev.reason_type) || 'unserved';
    const res = await Swal.fire({
      title: 'รายงานผลหมาย (ไม่มีภาพ)',
      customClass: { popup: 'slts-fr-popup' },
      html: `<div class="slts-frbox">
        <div class="fr-head"><b>${esc(stop.caseNumber)}</b>${it.summon_type ? ` · ${esc(it.summon_type)}` : ''}${it.recipient ? `<div>${esc(it.recipient)}</div>` : ''}</div>
        ${hasPhoto ? '<div class="fr-note">หมายนี้มีภาพส่งหมายแล้ว — บันทึกเฉพาะผลการส่งหมาย ภาพเดิมยังอยู่</div>' : ''}
        <label>เหตุที่ไม่มีภาพ / ลักษณะการรายงาน</label>
        <div class="fr-reasons">${Object.entries(REASONS).map(([k, r]) => `<label class="fr-r"><input type="radio" name="frType" value="${k}" ${k === rt0 ? 'checked' : ''}><span>${esc(r.label)}</span></label>`).join('')}</div>
        <input id="frReason" class="swal2-input" placeholder="ระบุเหตุผลเพิ่มเติม" value="${esc(prev && prev.reason_type === 'other' ? prev.reason : '')}" style="display:none">
        <label>ผลการส่งหมาย</label>
        <select id="frCode" class="swal2-select"></select>
        <input id="frExtra" class="swal2-input" placeholder="รายละเอียดผล เช่น ส่งไม่ได้เพราะ…" value="${esc((prev && prev.extra) || '')}">
        <label>วันที่ส่งหมาย</label>
        <input id="frDate" type="date" class="swal2-input" value="${esc((prev && prev.serve_date) || today)}" max="${today}">
        <label>หมายเหตุ (ถ้ามี)</label>
        <input id="frNote" class="swal2-input" value="${esc((prev && prev.note) || '')}" placeholder="เช่น บ้านปิด ไม่มีผู้อยู่อาศัย">
      </div>`,
      showCancelButton: true, showDenyButton: Boolean(prev),
      confirmButtonText: '<i class="fa-solid fa-floppy-disk"></i> บันทึกผล', denyButtonText: 'ล้างผลที่รายงาน', cancelButtonText: 'ยกเลิก',
      focusConfirm: false,
      didOpen: () => {
        const sel = document.getElementById('frCode'); const reason = document.getElementById('frReason'); const extra = document.getElementById('frExtra');
        const fill = (keepCode) => {
          const t = document.querySelector('input[name="frType"]:checked').value; const R = REASONS[t];
          const list = R.codes ? codes.filter((c) => R.codes.includes(c[0])) : codes;
          const cur = keepCode || sel.value;
          sel.innerHTML = (R.codes ? '' : '<option value="">— เลือกผลการส่งหมาย —</option>') + list.map((c) => `<option value="${c[0]}">${c[0]} ${esc(c[1])}</option>`).join('');
          sel.value = list.some((c) => c[0] === cur) ? cur : (R.def || (list[0] ? list[0][0] : ''));
          reason.style.display = t === 'other' ? '' : 'none';
          extra.style.display = NEED_EXTRA.includes(sel.value) || extra.value ? '' : 'none';
        };
        document.querySelectorAll('input[name="frType"]').forEach((r) => r.addEventListener('change', () => fill()));
        sel.addEventListener('change', () => { extra.style.display = NEED_EXTRA.includes(sel.value) || extra.value ? '' : 'none'; });
        fill(prev && prev.code);
      },
      preConfirm: () => {
        const t = document.querySelector('input[name="frType"]:checked').value;
        const code = document.getElementById('frCode').value;
        const extra = document.getElementById('frExtra').value.trim();
        const other = document.getElementById('frReason').value.trim();
        const date = document.getElementById('frDate').value || today;
        if (!code) { Swal.showValidationMessage('เลือกผลการส่งหมาย'); return false; }
        if (NEED_EXTRA.includes(code) && !extra) { Swal.showValidationMessage('ระบุรายละเอียดผลการส่งหมาย'); return false; }
        if (t === 'other' && !other) { Swal.showValidationMessage('ระบุเหตุที่ไม่มีภาพ'); return false; }
        if (date > today) { Swal.showValidationMessage('วันที่ส่งหมายต้องไม่เกินวันนี้'); return false; }
        if (it.entry_date && date < String(it.entry_date).slice(0, 10)) { Swal.showValidationMessage('วันที่ส่งหมายต้องไม่ก่อนวันที่จ่ายหมาย'); return false; }
        return { t, code, extra, other, date, note: document.getElementById('frNote').value.trim() };
      },
    });
    if (!res.isConfirmed && !res.isDenied) return;
    if (!navigator.onLine) return Swal.fire({ icon: 'warning', title: 'ต้องเชื่อมต่ออินเทอร์เน็ต', text: 'การรายงานผลหมายต้องออนไลน์' });
    Swal.fire({ title: 'กำลังบันทึก…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      if (res.isDenied) {
        await reportApi('sr_issued_prefill', { items: [{ id: it.id, field_result: null }] });
        let row = noPhotoRow(it);
        if (!row) { try { if (typeof window.sltsQuietRefreshRows === 'function') await window.sltsQuietRefreshRows(); } catch (_) {} row = noPhotoRow(it); }
        if (row && row._id) {
          try {
            await SLTS.api('delete_photo', { recordId: row._id, fileId: '' });
            if (Array.isArray(st.allSheetRows)) st.allSheetRows = st.allSheetRows.filter((r) => r !== row); // ไม่ให้นับว่าส่งแล้วระหว่างรอโหลดใหม่
          } catch (e) { console.warn('[FieldReport] delete no-photo row', e); }
        }
        // หมายที่ "ส่งแล้ว" เพราะรายงานแบบไม่มีภาพ → กลับเป็นยังไม่ส่ง
        if (!(prev && prev.has_photo) && !hasPhoto && typeof window.sltsDetachStopPhoto === 'function') { try { window.sltsDetachStopPhoto(stop, { noPersist: true }); window.sltsPersistRoute && window.sltsPersistRoute(); } catch (_) {} }
        await refreshAfter();
        return Swal.fire({ toast: true, position: 'top', timer: 2500, showConfirmButton: false, icon: 'success', title: 'ล้างผลที่รายงานแล้ว' });
      }
      const v = res.value; const R = REASONS[v.t];
      const reasonText = v.t === 'other' ? v.other : v.t === 'db' ? 'รายงานตามข้อมูลในระบบ' : R.label;
      const rText = (L().resultText && L().resultText(v.code)) || '';
      const fr = { code: v.code, extra: v.extra, reason_type: v.t, reason: reasonText, serve_date: v.date, note: v.note, has_photo: hasPhoto,
        lat: Number(st.lat) || null, lng: Number(st.lng) || null };
      await reportApi('sr_issued_prefill', { items: [{ id: it.id, field_result: fr }] });
      if (!hasPhoto) {
        // รายการ "ไม่มีภาพ (เหตุผล)" ในประวัติ — หมายนี้นับว่าส่งแล้ว (แทนรายการไม่มีภาพเดิมของหมายนี้)
        const rFull = `${rText}${v.extra ? ' ' + v.extra : ''}`;
        const reason = (v.t === 'unserved' ? `${rFull} (ไม่มีภาพถ่าย)` : `${reasonText}: ${rFull}`).slice(0, 200);
        await SLTS.api('upload_image', {
          caseNumber: stop.caseNumber || (IR().caseOf ? IR().caseOf(it) : ''), courtType: (st.currentUser && (st.currentUser.assignedCourt || st.currentUser['ศาลที่สังกัด'])) || '',
          province: stop.province || 'อุดรธานี', district: it.district || stop.district || '', subdistrict: it.subdistrict || stop.subdistrict || '',
          locationType: 'หมายบ้าน', locationText: (IR().issuedLocText ? IR().issuedLocText(it) : stop.locationText) || stop.locationText || '',
          issuedId: it.id, recipient: it.recipient || stop.recipient || '',
          dateTime: thaiStamp(v.date), noPhoto: true, noPhotoReason: reason, clientUploadId: 'nophoto-' + it.id + '-' + Date.now(),
        });
      }
      await refreshAfter();
      Swal.fire({ toast: true, position: 'top', timer: 3000, showConfirmButton: false, icon: 'success', title: 'บันทึกผลหมายแล้ว', text: 'หน้าเว็บรายงานผลหมายจะใช้ผลนี้' });
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'บันทึกไม่สำเร็จ', text: e.message || String(e) });
    }
  };
})();
