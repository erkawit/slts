/**
 * SLTS v2.21.0 — อัปเดตรายการจ่ายหมายจากไฟล์ Excel บนมือถือ / แอป Android
 *
 * เลือกไฟล์จากเครื่อง → ตรวจรายการในไฟล์ → กด "อัปเดตรายการ" → บันทึก → ดึงเข้าแผนที่เส้นทางทันที
 * ใช้ตัวอ่านไฟล์และ API ชุดเดียวกับหน้ารายงานหมายบน PC (importExcelFlow → sr_issued_import)
 * จึงได้ผลเหมือนกัน: รายการที่มีอยู่แล้วในรอบเดียวกันไม่ถูกสร้างซ้ำ และผลที่รายงานไว้ไม่เปลี่ยน
 */
(function () {
  'use strict';
  const SLTS = window.SLTS || (window.SLTS = {});
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const thDay = (iso) => {
    const d = iso ? new Date(iso + 'T00:00:00') : null;
    return d && !isNaN(d) ? d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : '';
  };
  const periodText = (p) => {
    const a = thDay(p && p.start); const b = thDay(p && p.end);
    return a ? (b && b !== a ? `${a} – ${b}` : a) : '';
  };
  const addr = (it) => [it.house_no, it.moo ? 'ม.' + it.moo : '', it.subdistrict ? 'ต.' + it.subdistrict : '', it.district ? 'อ.' + it.district : ''].filter(Boolean).join(' ') || it.address_raw || '-';

  /** หน้าตรวจรายการก่อนบันทึก */
  async function review(issued, acc) {
    const total = issued.reduce((n, p) => n + p.items.length, 0);
    const files = issued.map((p) => {
      const period = periodText(p.period);
      const paid = p.items.filter((x) => x.money_type === 'paid').length;
      const servers = [...new Set(p.items.map((x) => x.server_name).filter(Boolean))];
      return `<section class="slts-mi-file">
        <div class="slts-mi-name"><i class="fa-solid fa-file-excel"></i> ${esc(p.file)}</div>
        <dl>
          <dt>รอบจ่ายหมาย</dt><dd>${period ? esc(period) : '<span class="slts-mi-warn">ไม่พบช่วงวันที่ในไฟล์</span>'}</dd>
          <dt>จำนวน</dt><dd><b>${p.items.length} รายการ</b> · หมายเงิน ${paid} · หมายฟรี ${p.items.length - paid}</dd>
          ${servers.length ? `<dt>ผู้ส่งหมาย</dt><dd>${esc(servers.slice(0, 3).join(', '))}${servers.length > 3 ? ` และอีก ${servers.length - 3} คน` : ''}</dd>` : ''}
        </dl>
        <ol class="slts-mi-list">${p.items.map((it, i) => `<li><span class="n">${esc(it.seq || i + 1)}</span><div><b>${esc(it.t_no || it.black_no || '-')}</b>${it.summon_type ? ` <small>${esc(it.summon_type)}</small>` : ''}<div>${esc(it.recipient || '-')}</div><div class="a">${esc(addr(it))}</div></div></li>`).join('')}</ol>
      </section>`;
    }).join('');
    const receipts = acc.map((a) => `<section class="slts-mi-file"><div class="slts-mi-name"><i class="fa-solid fa-receipt"></i> ${esc(a.file)}</div><p>บัญชีใบเสร็จ ${a.items.length} รายการ — ใช้เติมเลขใบเสร็จให้หมายที่ตรงกัน</p></section>`).join('');
    const r = await Swal.fire({
      title: 'ตรวจรายการก่อนอัปเดต',
      html: `<div class="slts-mi"><p class="slts-mi-note">รายการใหม่จะถูกเพิ่ม ส่วนรายการที่มีอยู่แล้วในรอบเดียวกันจะไม่ซ้ำ และผลที่รายงานไว้ไม่เปลี่ยน</p>${files}${receipts}</div>`,
      showCancelButton: true, cancelButtonText: 'ยกเลิก', allowOutsideClick: false,
      confirmButtonText: total ? `อัปเดตรายการ (${total})` : 'บันทึกใบเสร็จ',
    });
    return Boolean(r.isConfirmed);
  }

  function resultHtml(res) {
    const sum = (list, k) => list.reduce((n, r) => n + (Number(r[k]) || 0), 0);
    const skipped = res.results.reduce((a, r) => a.concat(r.skippedList || []), []);
    const deleted = skipped.filter((x) => x.reason === 'ถูกลบไว้');
    const rows = [];
    if (res.results.length) {
      rows.push(['เพิ่มใหม่', sum(res.results, 'inserted')], ['มีอยู่แล้ว (ไม่ซ้ำ)', sum(res.results, 'skipped') - deleted.length]);
      if (deleted.length) rows.push(['เคยลบไว้ (ไม่เพิ่มกลับ)', deleted.length]);
    }
    if (res.receipts.length) rows.push(['จับคู่ใบเสร็จได้', sum(res.receipts, 'matched')]);
    return `<div class="slts-mi-res">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
  }

  async function run() {
    const UI = window.SltsReportUI;
    const res = await UI.importExcel({ review });
    // ยกเลิก หรือไฟล์ใช้ไม่ได้ (แจ้งเหตุผลไปแล้ว)
    if (!res || !Array.isArray(res.results)) return null;
    let synced = true;
    try {
      const changed = await window.sltsEnsureMobileIssuedRoute({ fresh: true });
      if (changed) window.sltsRefreshMobileRouteView();
    } catch (e) { synced = false; console.warn('[mobile-import] sync', e); }
    const onMap = typeof window.sltsRouteScreenVisible === 'function' && window.sltsRouteScreenVisible();
    const canMap = !onMap && typeof window.showMobileRouteMapModal === 'function';
    const r = await Swal.fire({
      icon: 'success', title: 'อัปเดตรายการจ่ายหมายแล้ว',
      html: resultHtml(res) + (synced ? '' : '<p>บันทึกแล้ว แต่ยังดึงเข้าแผนที่ไม่ได้ กด "ซิงค์ตอนนี้" ในหน้าแผนที่อีกครั้ง</p>'),
      customClass: { popup: 'slts-mi-done' },
      confirmButtonText: canMap ? 'เปิดแผนที่เส้นทาง' : 'ตกลง', showCancelButton: canMap, cancelButtonText: 'ปิด',
    });
    if (canMap && r.isConfirmed) window.showMobileRouteMapModal();
    return res;
  }

  SLTS.mobileImport = { run };
})();
