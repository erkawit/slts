/**
 * report-exports.js — ส่งออกเอกสารของระบบรายงานผลหมาย (พอร์ตจาก summon-report)
 *   - ใบสำคัญรับเงินหมายฟรี / บัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ (.xlsx + หน้าพิมพ์ PDF)
 *   - อัตราค่านำหมาย หมายเงิน/หมายฟรี (.xlsx + หน้าพิมพ์ PDF)
 *   - บันทึกข้อความขออนุมัติเบิก (Word จากแม่แบบเดิม + หน้าพิมพ์ PDF)
 *   - บัญชีรายการหมาย (.xlsx)
 * หน้าพิมพ์ PDF ใช้ฟอนต์ TH SarabunPSK / TH SarabunIT๙ จากโฟลเดอร์ fonts/ แล้วสั่ง "บันทึกเป็น PDF" จากหน้าต่างพิมพ์
 */
(function (root) {
  'use strict';
  const L = root.SltsReportLogic || (typeof require === 'function' ? require('./report-logic.js') : null);
  const X = root.SltsXlsx || (typeof require === 'function' ? require('./report-xlsx.js') : null);
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // -------------------------------------------------------------
  // ใบสำคัญรับเงินหมายฟรี (บัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ)
  // -------------------------------------------------------------
  function receiptWorkbook(memo, items) {
    const wb = X.workbook();
    const ws = wb.sheet('ใบรับเงินหมายฟรี', {
      landscape: true,
      widths: [4.5, 4.2, 5.5, 11.5, 9.5, 9.5, 15, 9.5, 4.8, 5, 3.8, 4, 3.5, 11, 3.5, 13, 9.5, 9.8, 9.8],
    });
    const base = { size: 15 }; const bold = { size: 15, bold: true };
    ws.cell('B1', 'ศาลจังหวัดอุดรธานี', Object.assign({ align: 'center' }, bold)).merge('B1:S1');
    ws.cell('B2', 'บัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ', Object.assign({ align: 'center' }, bold)).merge('B2:S2');
    const rec = L.thaiDateText(memo.receipt_date || L.receiptFriday(memo.period_start, memo.period_end)); // ว่าง → วันศุกร์สัปดาห์ที่ 3 ของรอบ
    ws.cell('J4', rec ? `                    วันที่  ${rec}` : '                    วันที่.........เดือน...........................พ.ศ..................', base).merge('J4:S4');
    const repName = (memo.reporter_name || '').trim();
    const repAddr = (memo.reporter_address || '2 ถ.อธิบดี ตำบลหมากแข้ง อำเภอเมือง จังหวัดอุดรธานี').trim();
    const payer = (memo.payer_name || '').trim(); const payerPos = (memo.payer_position || '').trim();
    ws.cell('B6', `นามผู้รับเงิน............................${repName}.................................................................................`, base).merge('B6:S6');
    ws.cell('B7', `ที่อยู่ ..${repAddr}............................................`, base).merge('B7:S7');
    ws.cell('B8', 'ได้รับเงินจาก  สำนักอำนวยการประจำศาลจังหวัดอุดรธานี  ดังรายการต่อไปนี้', base).merge('B8:S8');
    const hd = { size: 14, bold: true, align: 'center', border: true, wrap: true };
    ws.styleRange('B10:S11', hd);
    ws.cell('B10', 'รายละเอียดการเบิกจ่ายเงิน ค่าตอบแทนในการส่งคำคู่ความหรือเอกสาร', hd).merge('B10:Q10');
    ws.cell('R10', 'จำนวนเงิน', hd).merge('R10:S10');
    [['B11', 'ลำดับ'], ['C11', 'หมายเลขคดี'], ['E11', 'วันที่จ่ายหมาย'], ['F11', 'วันที่ส่งหมาย'], ['G11', 'หมายอะไร'], ['H11', 'ส่งหมายให้ใคร'],
      ['I11', 'ที่อยู่'], ['R11', 'ราคาหมาย'], ['S11', 'ราคาเบิก']].forEach(([r, v]) => ws.cell(r, v, hd));
    ws.merge('C11:D11').merge('I11:Q11'); ws.height(10, 22).height(11, 24);
    let row = 12; let sumBase = 0; let sumClaim = 0;
    const cellS = (al, fmt) => ({ size: 15, border: true, shrink: true, align: al, fmt });
    (items || []).forEach((it, i) => {
      const b = Number(it.base_rate) || 0; const c = Number(it.claim_rate) || 0; sumBase += b; sumClaim += c;
      ws.height(row, 21);
      ws.at(row, 1, i + 1, cellS('center'));
      ws.at(row, 2, (it.case_prefix || 'คดีดำ').trim(), cellS('left'));
      ws.at(row, 3, (it.case_no || '').trim(), cellS('left'));
      ws.at(row, 4, L.thaiDateShort(it.issue_date), cellS('center'));
      ws.at(row, 5, L.thaiDateShort(it.serve_date), cellS('center'));
      ws.at(row, 6, (it.summon_type || '').trim(), cellS('left'));
      ws.at(row, 7, (it.recipient_role || '').trim(), cellS('left'));
      ws.at(row, 8, 'เลขที่', cellS('left')); ws.at(row, 9, (it.house_no || '').trim(), cellS('left'));
      ws.at(row, 10, 'หมู่', cellS('left')); ws.at(row, 11, (it.moo || '').trim(), cellS('center'));
      ws.at(row, 12, 'ต.', cellS('left')); ws.at(row, 13, L.cleanSubdistrict(it.subdistrict), cellS('left'));
      ws.at(row, 14, 'อ.', cellS('left')); ws.at(row, 15, L.cleanDistrict(it.district), cellS('left'));
      ws.at(row, 16, (it.province || 'จ.อุดรธานี').trim(), cellS('left'));
      ws.at(row, 17, b, cellS('right', '#,##0.00')); ws.at(row, 18, c, cellS('right', '#,##0.00'));
      row++;
    });
    if (!items || !items.length) { ws.styleRange(`B${row}:S${row}`, { border: true }); row++; }
    const last = row - 1;
    ws.styleRange(`B${row}:S${row}`, { size: 15, bold: true, border: true });
    ws.cell(`B${row}`, `จำนวนเงิน (ตัวอักษร) ……${L.bahtText(sumClaim)}.....`, { size: 15, bold: true, border: true }).merge(`B${row}:Q${row}`);
    ws.cell(`R${row}`, items && items.length ? { formula: `SUM(R12:R${last})` } : 0, { size: 15, bold: true, border: true, align: 'right', fmt: '#,##0.00' });
    ws.cell(`S${row}`, items && items.length ? { formula: `SUM(S12:S${last})` } : 0, { size: 15, bold: true, border: true, align: 'right', fmt: '#,##0.00' });
    ws.height(row, 23);
    const sig = row + 2;
    ws.cell(`B${sig}`, '(ลงชื่อ)....................................................... ผู้จ่ายเงิน                                                                                           (ลงชื่อ)....................................................... ผู้รับเงิน', Object.assign({ align: 'center' }, base)).merge(`B${sig}:S${sig}`);
    ws.cell(`B${sig + 1}`, `                ( ${payer} )                                                                                                                                    ( ${repName} )`, Object.assign({ align: 'center' }, base)).merge(`B${sig + 1}:S${sig + 1}`);
    ws.cell(`B${sig + 2}`, payerPos, Object.assign({ align: 'center' }, base)).merge(`B${sig + 2}:I${sig + 2}`);
    ws.cell(`N${sig + 2}`, (memo.reporter_position || '').trim(), Object.assign({ align: 'center' }, base)).merge(`N${sig + 2}:S${sig + 2}`);
    return { wb, sumBase, sumClaim };
  }

  // -------------------------------------------------------------
  // อัตราค่านำหมาย (Excel)
  // -------------------------------------------------------------
  function ratesWorkbook(rates, settings, scope) {
    const wb = X.workbook();
    const types = scope === 'paid' ? ['paid'] : scope === 'free' ? ['free'] : ['paid', 'free'];
    types.forEach((type) => {
      const ws = wb.sheet(type === 'paid' ? 'อัตราหมายเงิน' : 'อัตราหมายฟรี', { widths: [8, 26, 30, 26, 14] });
      const heads = type === 'paid' ? [settings.paid_header] : [settings.free_header_1, settings.free_header_2, settings.free_header_3];
      let r = 1;
      heads.filter(Boolean).forEach((h) => { ws.cell(`A${r}`, h, { size: 16, bold: true, align: 'center', wrap: true }).merge(`A${r}:E${r}`).height(r, 26); r++; });
      r++;
      const hd = { size: 15, bold: true, border: true, align: 'center', fill: 'E8EDF5' };
      ['ลำดับ', 'อำเภอ', 'ตำบล', 'หมายเหตุ/ข้อยกเว้น', 'ค่าหมาย (บาท)'].forEach((h, i) => ws.at(r, i, h, hd));
      r++;
      const list = rates.filter((x) => x.rate_type === type);
      let lastD = ''; let n = 0;
      list.forEach((x) => {
        const d = L.cleanDistrict(x.district);
        if (d !== lastD) { ws.cell(`A${r}`, 'อำเภอ' + d, { size: 15, bold: true, border: true, fill: 'F6F7F9' }).merge(`A${r}:E${r}`).styleRange(`B${r}:E${r}`, { border: true, fill: 'F6F7F9' }); r++; lastD = d; n = 0; }
        n++;
        ws.at(r, 0, n, { size: 15, border: true, align: 'center' });
        ws.at(r, 1, d, { size: 15, border: true });
        ws.at(r, 2, 'ตำบล' + L.cleanSubdistrict(x.subdistrict), { size: 15, border: true });
        ws.at(r, 3, x.exception_note || '', { size: 15, border: true });
        ws.at(r, 4, Number(x.rate_amount) || 0, { size: 15, border: true, align: 'right', fmt: '#,##0.00' });
        r++;
      });
      const notes = type === 'paid' ? settings.paid_notes : settings.free_notes;
      if (notes) { r++; String(notes).split('\n').forEach((line) => { ws.cell(`A${r}`, line, { size: 14, wrap: true }).merge(`A${r}:E${r}`); r++; }); }
    });
    return wb;
  }

  /** บัญชีรายการหมายที่นำเข้า (สำหรับตรวจทาน) */
  function issuedWorkbook(items) {
    const wb = X.workbook();
    const ws = wb.sheet('รายการจ่ายหมาย', { landscape: true, widths: [6, 14, 16, 22, 30, 34, 12, 12, 10, 12, 14] });
    const hd = { size: 14, bold: true, border: true, align: 'center', fill: 'E8EDF5', wrap: true };
    ['ที่', 'เลขหมาย ต.', 'คดีหมายเลขดำ', 'หมายอะไร', 'หมายถึงใคร', 'ที่อยู่', 'ประเภท', 'หมายเงิน/ฟรี', 'ราคา', 'สถานะรายงาน', 'ใบเสร็จ'].forEach((h, i) => ws.at(1, i, h, hd));
    items.forEach((it, i) => {
      const r = i + 2; const c = { size: 14, border: true };
      ws.at(r, 0, it.seq || i + 1, Object.assign({ align: 'center' }, c));
      ws.at(r, 1, it.t_no, c); ws.at(r, 2, it.black_no, c); ws.at(r, 3, it.summon_type, c); ws.at(r, 4, it.recipient, c);
      ws.at(r, 5, `${it.address_raw || ''} ต.${it.subdistrict} อ.${it.district}`, c);
      ws.at(r, 6, it.kind === 'T' ? 'หมาย ต.' : 'หมายศาล', c); ws.at(r, 7, it.money_type === 'paid' ? 'หมายเงิน' : 'หมายฟรี', c);
      ws.at(r, 8, Number(it.price) || 0, Object.assign({ align: 'right', fmt: '#,##0.00' }, c));
      ws.at(r, 9, it.report_status === 'printed' ? 'พิมพ์แล้ว' : it.report_status === 'saved' ? 'บันทึกแล้ว' : 'ยังไม่รายงาน', c);
      ws.at(r, 10, it.receipt_ref || '', c);
    });
    return wb;
  }

  // -------------------------------------------------------------
  // บันทึกข้อความ (Word) — เติมแม่แบบเดิมของ summon-report
  // -------------------------------------------------------------
  function memoVars(m) {
    const acting = String(m.director_acting || '').trim();
    const amount = Number(m.total_amount) || 0;
    return {
      doc_no: (m.doc_no || '').trim(),
      doc_date: L.thaiDateText(m.doc_date),
      order_text: (m.order_text || '').trim(),
      period_start: L.thaiDateText(m.period_start),
      period_end: L.thaiDateText(m.period_end),
      item_count: String(Number(m.item_count) || 0),
      amount: L.moneyShort(amount),
      amount_text: (m.amount_text || '').trim() || L.bahtText(amount),
      reporter_name: (m.reporter_name || '').trim(), reporter_position: (m.reporter_position || '').trim(),
      officer_name: (m.officer_name || '').trim(), officer_position: (m.officer_position || '').trim(),
      director_name: (m.director_name || '').trim(), director_acting: acting ? 'รักษาราชการแทน ' : '',
    };
  }

  // -------------------------------------------------------------
  // หน้าพิมพ์ (PDF) — เปิดหน้าต่างใหม่แล้วสั่งพิมพ์/บันทึกเป็น PDF
  // -------------------------------------------------------------
  function fontCss(base) {
    const f = (fam, file, w) => `@font-face{font-family:'${fam}';src:url('${base}fonts/${file}') format('truetype');font-weight:${w};}`;
    return f('TH SarabunPSK', 'THSarabun.ttf', 400) + f('TH SarabunPSK', 'THSarabun-Bold.ttf', 700) +
      f('TH SarabunIT9', 'THSarabunIT9.ttf', 400) + f('TH SarabunIT9', 'THSarabunIT9-Bold.ttf', 700);
  }
  function printHtml(title, body, opt) {
    opt = opt || {};
    const base = opt.base || '';
    return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
${fontCss(base)}
@page{size:A4 ${opt.landscape ? 'landscape' : 'portrait'};margin:${opt.margin || '14mm 14mm 14mm 18mm'}}
*{box-sizing:border-box}body{margin:0;font-family:'TH SarabunPSK','Sarabun',sans-serif;font-size:16pt;color:#000;line-height:1.25}
.it9{font-family:'TH SarabunIT9','TH SarabunPSK',sans-serif}
h1,h2,h3{margin:0;font-weight:700}.c{text-align:center}.r{text-align:right}.b{font-weight:700}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:1px 4px;vertical-align:middle}
th{background:#f4f6fa;font-weight:700}.nob td{border:none}
.dot{border-bottom:1px dotted #000;display:inline-block;min-width:60px;padding:0 4px}
.grp td{background:#f6f7f9;font-weight:700}.small{font-size:14pt}
.toolbar{position:fixed;top:8px;right:8px;font-family:sans-serif;font-size:13px}
.toolbar button{padding:6px 14px;border:1px solid #1e3a5f;background:#1e3a5f;color:#fff;border-radius:6px;cursor:pointer}
@media print{.toolbar{display:none}}
</style></head><body><div class="toolbar"><button onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button></div>${body}
<script>document.fonts&&document.fonts.ready.then(function(){setTimeout(function(){window.print()},300)})</script></body></html>`;
  }

  function receiptPrintHtml(memo, items, base) {
    let sumB = 0; let sumC = 0;
    const rows = (items || []).map((it, i) => {
      const b = Number(it.base_rate) || 0; const c = Number(it.claim_rate) || 0; sumB += b; sumC += c;
      return `<tr><td class="c">${i + 1}</td><td>${esc((it.case_prefix || 'คดีดำ') + ' ' + (it.case_no || ''))}</td><td class="c">${esc(L.thaiDateShort(it.issue_date))}</td><td class="c">${esc(L.thaiDateShort(it.serve_date))}</td><td>${esc(it.summon_type)}</td><td>${esc(it.recipient_role)}</td><td>เลขที่ ${esc(it.house_no || '-')} หมู่ ${esc(it.moo || '-')} ต.${esc(L.cleanSubdistrict(it.subdistrict))} อ.${esc(L.cleanDistrict(it.district))} ${esc(it.province || 'จ.อุดรธานี')}</td><td class="r">${L.money2(b)}</td><td class="r">${L.money2(c)}</td></tr>`;
    }).join('');
    const rec = L.thaiDateText(memo.receipt_date || L.receiptFriday(memo.period_start, memo.period_end)); // ว่าง → วันศุกร์สัปดาห์ที่ 3 ของรอบ
    const body = `<h2 class="c">ศาลจังหวัดอุดรธานี</h2><h2 class="c">บัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ</h2>
<p class="r" style="margin:4px 30px 6px 0">${rec ? 'วันที่ ' + esc(rec) : 'วันที่.........เดือน...........................พ.ศ..................'}</p>
<p style="margin:0">นามผู้รับเงิน&nbsp;&nbsp; ${esc(memo.reporter_name)}</p><p style="margin:0">ที่อยู่&nbsp;&nbsp; ${esc(memo.reporter_address || '2 ถ.อธิบดี ตำบลหมากแข้ง อำเภอเมือง จังหวัดอุดรธานี')}</p>
<p style="margin:0 0 6px">ได้รับเงินจาก&nbsp;&nbsp; สำนักอำนวยการประจำศาลจังหวัดอุดรธานี&nbsp;&nbsp; ดังรายการต่อไปนี้</p>
<table class="small"><thead><tr><th colspan="7">รายละเอียดการเบิกจ่ายเงิน ค่าตอบแทนในการส่งคำคู่ความหรือเอกสาร</th><th colspan="2">จำนวนเงิน</th></tr>
<tr><th>ลำดับ</th><th>หมายเลขคดี</th><th>วันที่จ่ายหมาย</th><th>วันที่ส่งหมาย</th><th>หมายอะไร</th><th>ส่งหมายให้ใคร</th><th>ที่อยู่</th><th>ราคาหมาย</th><th>ราคาเบิก</th></tr></thead>
<tbody>${rows}<tr class="b"><td colspan="7">จำนวนเงิน (ตัวอักษร) ……${esc(L.bahtText(sumC))}.....</td><td class="r">${L.money2(sumB)}</td><td class="r">${L.money2(sumC)}</td></tr></tbody></table>
<table class="nob" style="margin-top:28px"><tr><td class="c">(ลงชื่อ).......................................................ผู้จ่ายเงิน<br>( ${esc(memo.payer_name)} )<br>${esc(memo.payer_position)}</td>
<td class="c">(ลงชื่อ).......................................................ผู้รับเงิน<br>( ${esc(memo.reporter_name)} )<br>${esc(memo.reporter_position)}</td></tr></table>`;
    return printHtml('ใบสำคัญรับเงินหมายฟรี', body, { landscape: true, base, margin: '10mm' });
  }

  function ratesPrintHtml(rates, settings, scope, base) {
    const types = scope === 'paid' ? ['paid'] : scope === 'free' ? ['free'] : ['paid', 'free'];
    const body = types.map((type, ti) => {
      const heads = type === 'paid' ? [settings.paid_header] : [settings.free_header_1, settings.free_header_2, settings.free_header_3];
      const list = rates.filter((x) => x.rate_type === type);
      let lastD = ''; let n = 0;
      const rows = list.map((x) => {
        const d = L.cleanDistrict(x.district); let pre = '';
        if (d !== lastD) { pre = `<tr class="grp"><td colspan="4">อำเภอ${esc(d)}</td></tr>`; lastD = d; n = 0; }
        n++;
        return `${pre}<tr><td class="c">${n}</td><td>ตำบล${esc(L.cleanSubdistrict(x.subdistrict))}</td><td>${esc(x.exception_note || '')}</td><td class="r">${L.money2(x.rate_amount)}</td></tr>`;
      }).join('');
      const notes = (type === 'paid' ? settings.paid_notes : settings.free_notes) || '';
      return `<section style="${ti ? 'page-break-before:always' : ''}">${heads.filter(Boolean).map((h) => `<h3 class="c">${esc(h)}</h3>`).join('')}
<table style="margin-top:8px"><thead><tr><th style="width:12%">ลำดับ</th><th>ตำบล</th><th>หมายเหตุ</th><th style="width:20%">ค่าหมาย (บาท)</th></tr></thead><tbody>${rows}</tbody></table>
<p class="small" style="white-space:pre-line">${esc(notes)}</p></section>`;
    }).join('');
    return printHtml('อัตราค่านำหมาย', body, { base });
  }

  function memoPrintHtml(m, base) {
    const v = memoVars(m); const isPaid = m.report_type === 'paid';
    const subject = isPaid ? 'รายงานผลการส่งคำคู่ความและขออนุมัติเบิกจ่ายค่าส่งคำคู่ความ' : 'รายงานผลการส่งคำคู่ความและขออนุมัติเบิกจ่ายค่าส่งคำคู่ความตามระเบียบ';
    const p2 = isPaid
      ? `บัดนี้ ข้าพเจ้าได้ส่งคำคู่ความสำหรับรอบระหว่างวันที่ ${esc(v.period_start)} ถึงวันที่ ${esc(v.period_end)} จำนวน ${esc(v.item_count)} เรื่อง ทั้งนี้ จะดำเนินการสแกนรายงานผลการส่งคำคู่ความเข้าสู่ระบบเทคโนโลยีสารสนเทศตามระเบียบของสำนักงานศาลยุติธรรม ได้แก่ ระบบรายงานผลการส่งหมาย (Summons) การส่งหมายในระบบคดีที่มีการยื่นฟ้องอิเล็กทรอนิกส์ (e-filling) ระบบการจัดทำสารบบและสำนวนความอิเล็กทรอนิกส์ (E-CMS) ภายใน 3 วันทำการ นับถัดจากวันเบิกจ่ายค่าส่งคำคู่ความแล้วเสร็จ`
      : `บัดนี้ ข้าพเจ้า ได้ส่งคำคู่ความตามคำสั่งศาล จำนวน ${esc(v.item_count)} เรื่อง ทั้งนี้จะดำเนินการสแกนรายงานผลการส่งคำคู่ความเข้าสู่ระบบเทคโนโลยีสารสนเทศตามระเบียบของสำนักงานศาลยุติธรรม ได้แก่ ระบบรายงานผลการส่งหมาย (Summons) การส่งหมายในระบบคดีที่มีการยื่นฟ้องอิเล็กทรอนิกส์ (e-filling), ระบบการจัดทำสารบบและสำนวนความอิเล็กทรอนิกส์ (E-CMS) ภายใน 3 วันทำการ นับถัดจากวันเบิกจ่ายค่าส่งคำคู่ความแล้วเสร็จ`;
    const p3 = isPaid
      ? `ข้าพเจ้าจึงขออนุมัติเบิกจ่ายค่าส่งคำคู่ความที่คู่ความได้วางเงิน จำนวน ${esc(v.amount)} บาท (${esc(v.amount_text)}) รายละเอียดปรากฏตามเอกสารที่แนบมาพร้อมนี้ ข้าพเจ้า ขอรับรองว่าได้เบิกจ่ายค่าคำคู่ความถูกต้องตามระเบียบและประกาศของศาลจังหวัดอุดรธานีแล้ว`
      : `ข้าพเจ้าจึงขออนุมัติเบิกจ่ายค่าส่งคำคู่ความตามระเบียบคณะกรรมการบริหารศาลยุติธรรมว่าด้วยค่าตอบแทนในการส่งคำคู่ความหรือเอกสารโดยเจ้าพนักงานศาล พ.ศ.2562 จำนวน ${esc(v.amount)} บาท (${esc(v.amount_text)}) ข้าพเจ้าขอรับรองว่าได้เบิกจ่ายค่าคำคู่ความถูกต้องตามระเบียบและประกาศของศาลจังหวัดอุดรธานีแล้ว และผลหมายดังกล่าวยังไม่เคยมีการเบิก ค่าส่งคำคู่ความ รายละเอียดปรากฏตามเอกสารที่แนบมาพร้อมนี้`;
    const dirTitle = String(m.director_acting || '').trim() ? 'รักษาราชการแทน ผู้อำนวยการสำนักอำนวยการประจำศาลจังหวัดอุดรธานี' : 'ผู้อำนวยการสำนักอำนวยการประจำศาลจังหวัดอุดรธานี';
    const body = `<div class="it9" style="font-size:16.5pt">
<div style="display:flex;align-items:center;gap:0;margin-bottom:8px"><img src="${base}img/garuda.png" style="width:52px;height:54px" alt=""><h1 style="flex:1;text-align:center;font-size:29pt;font-family:'TH SarabunPSK'">บันทึกข้อความ</h1><span style="width:52px"></span></div>
<p style="margin:0"><b style="font-family:'TH SarabunPSK';font-size:17pt">ส่วนราชการ</b>&nbsp;&nbsp;&nbsp;&nbsp; ศาลจังหวัดอุดรธานี</p>
<p style="margin:0;display:flex"><span style="flex:1"><b>ที่</b>&nbsp; ${esc(v.doc_no)}</span><span style="flex:1"><b>วันที่</b>&nbsp; ${esc(v.doc_date)}</span></p>
<p style="margin:0"><b>เรื่อง</b>&nbsp;&nbsp;&nbsp; ${esc(subject)}</p>
<p style="margin:10px 0 6px">เรียน&nbsp;&nbsp;&nbsp;&nbsp; ผู้อำนวยการสำนักอำนวยการประจำศาลจังหวัดอุดรธานี</p>
<p style="text-indent:2.5cm;margin:0 0 4px;text-align:justify">ตาม${esc(v.order_text)} ได้แต่งตั้งข้าพเจ้าเป็นเจ้าพนักงานศาลในการส่งคำคู่ความหรือเอกสารประจำศาลจังหวัดอุดรธานี นั้น</p>
<p style="text-indent:2.5cm;margin:0 0 4px;text-align:justify">${p2}</p>
<p style="text-indent:2.5cm;margin:0 0 4px;text-align:justify">${p3}</p>
<p style="text-indent:2.5cm;margin:0">จึงเรียนมาเพื่อโปรดพิจารณา</p>
<div style="margin:46px 0 0 45%;text-align:center">(${esc(v.reporter_name)})<br>${esc(v.reporter_position)}</div>
<table class="nob" style="margin-top:28px"><tr><td style="width:50%;vertical-align:top"><b>เรียน&nbsp; ผู้อำนวยการฯ</b><br>- เพื่อโปรดทราบและพิจารณา<br>- เห็นควรให้ส่วนคลังตรวจสอบและเบิกจ่ายต่อไป<br><br><br><div class="c">(${esc(v.officer_name)})<br>${esc(v.officer_position)}</div></td>
<td style="vertical-align:top"><b>- ทราบ&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; - เบิกจ่ายตามระเบียบ</b><br><br><br><br><br><div class="c">(${esc(v.director_name)})<br>${esc(dirTitle)}</div></td></tr></table></div>`;
    return printHtml('บันทึกข้อความ', body, { base, margin: '15mm 20mm 12mm 30mm' });
  }

  // -------------------------------------------------------------
  // แบบ 25. บัญชีขอเบิกจ่ายเงิน (หมายเงิน) — ตามรูปแบบ litigant_rpt_accexpense ของระบบงานศาล
  // rows: [{ entry_date, black_no, t_no, red_no, summon_type, recipient, subdistrict, district, price, server, rcpt_out, rcpt_in }]
  // -------------------------------------------------------------
  /** วันที่แบบ "17-พ.ย. -69" */
  function accDate(v) {
    const iso = L.toIso(v); if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return `${d}-${['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][m]} -${String(y + 543).slice(-2)}`;
  }
  const accBlack = (r) => (r.t_no ? `${r.t_no}\n${r.black_no || ''}` : (r.black_no || '')).trim();
  function accTitle(meta) {
    const a = L.thaiDateText(meta.period_start); const b = L.thaiDateText(meta.period_end);
    return a || b ? `ตั้งแต่วันที่ ${a || '-'} ถึงวันที่ ${b || '-'}` : '';
  }
  function accExpenseWorkbook(meta, rows) {
    const wb = X.workbook();
    const ws = wb.sheet('บัญชีขอเบิกจ่ายเงิน', { landscape: true, widths: [4.5, 10.5, 13.5, 12, 18, 22, 11, 12, 9.5, 17, 14, 14] });
    const W = [4.5, 10.5, 13.5, 12, 18, 22, 11, 12, 9.5, 17, 14, 14];
    const t = { size: 16, bold: true, align: 'center' };
    ws.cell('A1', meta.court || 'ศาลจังหวัดอุดรธานี', t).merge('A1:L1');
    ws.cell('A2', 'บัญชีขอเบิกจ่ายเงิน', { size: 16, bold: true, align: 'left' }).merge('A2:D2');
    ws.cell('A3', accTitle(meta), t).merge('A3:L3');
    ws.cell('L4', 'หน้าที่  1', { size: 15, bold: true, align: 'right' });
    ws.height(1, 24).height(2, 22).height(3, 24).height(4, 22);
    const hd = { size: 14, bold: true, align: 'center', border: true, wrap: true };
    ['ที่', 'วันที่ลงข้อมูล', 'เลขคดีที่', 'เลขแดงที่', 'หมายอะไร', 'ส่งหมายให้ใคร', 'ตำบล', 'อำเภอ', 'ราคาหมาย', 'ผู้ส่งหมาย', 'ใบเสร็จ จ่ายออก', 'ใบเสร็จ รับมา']
      .forEach((h, i) => ws.at(5, i, h, hd));
    ws.height(5, 36);
    const c = (al, fmt) => ({ size: 14, border: true, wrap: true, align: al, valign: 'top', fmt });
    let row = 6; let sum = 0;
    (rows || []).forEach((r, i) => {
      const price = Number(r.price) || 0; sum += price;
      const vals = [[i + 1, 'center'], [accDate(r.entry_date), 'center'], [accBlack(r), 'center'], [r.red_no || '', 'center'], [r.summon_type || '', 'left'],
        [r.recipient || '', 'left'], [L.cleanSubdistrict(r.subdistrict || ''), 'center'], [L.cleanDistrict(r.district || ''), 'center'], [price, 'right', '#,##0.00'],
        [r.server || '', 'left'], [r.rcpt_out || '', 'center'], [r.rcpt_in || r.rcpt_out || '', 'center']];
      vals.forEach(([v, al, fmt], k) => ws.at(row, k, v, c(al, fmt)));
      // ความสูงแถวตามจำนวนบรรทัดที่ต้องตัดคำ (ภาษาไทย ~1.25 ตัวอักษร/หน่วยความกว้าง)
      const lines = Math.max(1, ...vals.map(([v], k) => String(v == null ? '' : v).split('\n')
        .reduce((a, part) => a + Math.max(1, Math.ceil(part.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length / (W[k] * 1.2))), 0)));
      ws.height(row, Math.max(24, lines * 19 + 4));
      row++;
    });
    const tb = { size: 15, bold: true, align: 'center' };
    row += 1; // เว้น 1 แถวใต้ตาราง (ตามแบบ)
    ws.cell(`F${row}`, `รวมทั้งสิ้น  =  ${(rows || []).length}  หมาย`, tb).merge(`F${row}:H${row}`);
    ws.cell(`I${row}`, `รวม  ${L.money2(sum)}  บาท`, tb).merge(`I${row}:K${row}`);
    ws.height(row, 26);
    return { wb, sum };
  }
  /**
   * v2.11.5: บัญชีขอเบิกจ่ายเงิน (แบบ 25.) ตามแบบของระบบงานศาล (litigant_rpt_accexpense)
   * หน้าแรก: ชื่อศาล (กลาง) · "บัญชีขอเบิกจ่ายเงิน" (ซ้าย) · ช่วงวันที่ (กลาง) · หน้าที่ 1 (ขวา)
   * หน้าถัดไป: "หน้าที่ N" (ขวา) + หัวตาราง · หน้าแรก 10 รายการ หน้าถัดไปหน้าละ 12 รายการ (ตามแบบ)
   * หน้าสุดท้าย: ท้ายตาราง "รวมทั้งสิ้น  =  N  หมาย" และ "รวม  x,xxx.xx  บาท"
   */
  // v2.17.5: ช่องราคาหมายกว้างขึ้น (เดิม 6.3% ตัวเลขหลักพันตัดขึ้นบรรทัดใหม่) — รวม 100%
  const ACC_COLS = [['ที่', 3.3, 'c'], ['วันที่ลงข้อมูล', 7.6, 'c'], ['เลขคดีที่', 8.6, 'c'], ['เลขแดงที่', 8.2, 'c'], ['หมายอะไร', 9.2, 'l'], ['ส่งหมายให้ใคร', 11.5, 'l'],
    ['ตำบล', 7.2, 'c'], ['อำเภอ', 7.2, 'c'], ['ราคาหมาย', 7.8, 'r'], ['ผู้ส่งหมาย', 8.8, 'l'], ['ใบเสร็จ จ่ายออก', 10.3, 'c'], ['ใบเสร็จ รับมา', 10.3, 'c']];
  /**
   * v2.17.5: ตารางเดียว (หัวตารางซ้ำทุกหน้าเมื่อพิมพ์จากเบราว์เซอร์) — ตอนสร้าง PDF ใช้ accPaginate() แบ่งหน้าตามความสูงจริงของแถว
   * (เดิมตายตัว 10/12 รายการต่อหน้า แถวที่ตัดหลายบรรทัดล้นหน้า → หน้าว่าง/ข้อมูลไปต่อหน้าถัดไป)
   */
  function accExpensePrintHtml(meta, rows, base) {
    rows = rows || [];
    const sum = rows.reduce((a, r) => a + (Number(r.price) || 0), 0);
    const colg = `<colgroup>${ACC_COLS.map(([, w]) => `<col style="width:${w}%">`).join('')}</colgroup>`;
    const head = `<thead><tr>${ACC_COLS.map(([h]) => `<th>${esc(h)}</th>`).join('')}</tr></thead>`;
    const cell = (v, al) => `<td class="${al === 'c' ? 'c' : al === 'r' ? 'r nw' : ''}">${v}</td>`;
    const caseWrap = (v) => `<span class="cs">${v.replace(/\//g, '/<wbr>')}</span>`; // v2.17.5: เลขคดียาว ตัดบรรทัดหลัง "/" เท่านั้น ไม่ตัดกลางตัวเลข
    const rowHtml = (r, i) => {
      const price = Number(r.price) || 0;
      const v = [i + 1, esc(accDate(r.entry_date)), caseWrap(esc(accBlack(r))).replace(/\n/g, '<br>'), caseWrap(esc(r.red_no || '')), esc(r.summon_type || ''), esc(r.recipient || ''),
        esc(L.cleanSubdistrict(r.subdistrict || '')), esc(L.cleanDistrict(r.district || '')), L.money2(price), esc(r.server || ''), esc(r.rcpt_out || ''), esc(r.rcpt_in || r.rcpt_out || '')];
      return `<tr>${v.map((x, k) => cell(x, ACC_COLS[k][2])).join('')}</tr>`;
    };
    const total = `<table class="acc-tot">${colg}<tr><td colspan="5"></td><td colspan="3" class="c b">รวมทั้งสิ้น&nbsp; = &nbsp;${rows.length}&nbsp; หมาย</td><td colspan="3" class="c b">รวม&nbsp; ${L.money2(sum)}&nbsp; บาท</td><td></td></tr></table>`;
    const html = `<section class="acc-page">
<div class="acc-top"><div class="acc-court">${esc(meta.court || 'ศาลจังหวัดอุดรธานี')}</div><div class="acc-name">บัญชีขอเบิกจ่ายเงิน</div><div class="acc-period">${esc(accTitle(meta))}</div></div>
<div class="acc-pno">หน้าที่&nbsp; 1</div>
<table class="acc" data-acc="1">${colg}${head}<tbody>${rows.map(rowHtml).join('') || '<tr><td colspan="12" class="c">ไม่มีรายการ</td></tr>'}</tbody></table>
${total}</section>
<style>
.acc-court{text-align:center;font-weight:700;font-size:17pt;line-height:1.2}
.acc-name{font-weight:700;font-size:16pt;line-height:1.1;margin-left:2px}
.acc-period{text-align:center;font-weight:700;font-size:17pt;line-height:1.3;margin-top:2px}
.acc-pno{text-align:right;font-weight:700;font-size:15pt;padding:8px 10px 4px 0}
table.acc{table-layout:fixed;font-size:14pt}table.acc th{background:#fff;font-weight:700;padding:3px 2px;line-height:1.15}
table.acc thead{display:table-header-group}table.acc tr{page-break-inside:avoid;break-inside:avoid}
table.acc td{vertical-align:top;padding:2px 4px;line-height:1.2;overflow-wrap:break-word}table.acc td:first-child{white-space:nowrap;padding:2px 1px}
table.acc td.nw{white-space:nowrap;padding:2px 3px}table.acc .cs{overflow-wrap:normal;word-break:keep-all}
table.acc-tot{table-layout:fixed;font-size:15pt}table.acc-tot td{border:none;padding:10px 0 0}
</style>`;
    return printHtml('บัญชีขอเบิกจ่ายเงิน', html, { landscape: true, base, margin: '10mm' });
  }
  /**
   * v2.17.5: แบ่งหน้าบัญชีเบิก (แบบ 25.) ตามความสูงจริง — เรียกใน iframe ก่อนแปลงเป็น PDF
   * หน้าแรก: หัวเอกสาร + หน้าที่ 1 + หัวตาราง · หน้าถัดไป: หน้าที่ N + หัวตาราง · ท้ายตารางอยู่หน้าสุดท้ายเสมอ (ไม่แยกไว้หน้าเปล่า)
   * @returns จำนวนหน้า (0 = ไม่ใช่เอกสารบัญชีเบิก)
   */
  function accPaginate(doc, hpx) {
    const src = doc.querySelector('table.acc[data-acc]'); if (!src || !src.tBodies[0]) return 0;
    const page0 = src.closest('section'); const tot = page0.querySelector('table.acc-tot');
    const rows = Array.from(src.tBodies[0].rows);
    const limit = hpx - 3; // กันปัดเศษ
    const sections = [];
    const newPage = () => {
      const first = !sections.length;
      const sec = first ? page0 : doc.createElement('section');
      if (!first) {
        sec.className = 'acc-page'; sec.setAttribute('style', 'page-break-before:always');
        sec.innerHTML = `<div class="acc-pno">หน้าที่&nbsp; ${sections.length + 1}</div>`;
        const t = src.cloneNode(false); t.removeAttribute('data-acc');
        t.appendChild(src.querySelector('colgroup').cloneNode(true)); t.appendChild(src.tHead.cloneNode(true)); t.appendChild(doc.createElement('tbody'));
        sec.appendChild(t);
        sections[sections.length - 1].after(sec);
      }
      sections.push(sec);
      return sec.querySelector('table.acc tbody');
    };
    tot.remove(); src.tBodies[0].innerHTML = '';
    let body = newPage();
    const tall = (el) => el.getBoundingClientRect().height;
    rows.forEach((tr) => {
      body.appendChild(tr);
      if (tall(sections[sections.length - 1]) > limit && body.rows.length > 1) { tr.remove(); body = newPage(); body.appendChild(tr); }
    });
    // ท้ายตาราง: ต้องอยู่หน้าเดียวกับรายการสุดท้าย — ไม่พอให้ย้ายรายการท้ายไปหน้าใหม่พร้อมท้ายตาราง
    let last = sections[sections.length - 1]; last.appendChild(tot);
    if (tall(last) > limit && body.rows.length > 1) {
      const moved = [];
      while (tall(last) > limit && body.rows.length > 1) { moved.unshift(body.rows[body.rows.length - 1]); moved[0].remove(); }
      tot.remove(); body = newPage(); moved.forEach((tr) => body.appendChild(tr)); last = sections[sections.length - 1]; last.appendChild(tot);
    }
    return sections.length;
  }

  const api = { accExpenseWorkbook, accExpensePrintHtml, accPaginate, accDate, receiptWorkbook, ratesWorkbook, issuedWorkbook, memoVars, receiptPrintHtml, ratesPrintHtml, memoPrintHtml, printHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SltsReportExports = api;
})(typeof window !== 'undefined' ? window : globalThis);
