/**
 * js/report-receipt.js — อ่านใบเสร็จ (ใบรับเงินในราชการศาลยุติธรรม) จากไฟล์ PDF / ภาพ เพื่อบันทึกเลขใบเสร็จในรายงานหมาย
 *
 * ชนิดใบเสร็จ
 *   - ใบเสร็จชมพู (กระดาษสีชมพู ข้อมูลพิมพ์สีน้ำเงิน): หมาย ต. (เลขคดีเป็นเลข ต.) / หมายศาล (เลขคดีดำ — อาจมี E ปน)
 *   - ใบเสร็จ e-Filing (กระดาษขาว A4 พิมพ์ดำ): เล่มที่ D2570 เลขที่ ค 001066
 * ตำแหน่งข้อมูล (บนลงล่าง): เล่มที่ + เลขที่ → คดีหมายเลขดำที่ → วันที่ เดือน พ.ศ.
 *
 * วิธีอ่าน: แยกสีหมึก (ชมพู: เก็บเฉพาะหมึกน้ำเงินที่กรอก ตัดแบบฟอร์มสีชมพูทิ้ง / e-Filing: เก็บเฉพาะตัวอักษรดำ ตัดตราประทับสี)
 * → OCR (Tesseract, sparse text) ได้คำพร้อมตำแหน่ง → parseWords() จัดแถวและหาค่าตามรูปแบบ (ไม่ยึดตำแหน่งตายตัว ทนการสแกนเอียง/เลื่อน)
 *
 * ส่วน parseWords / matchIssued / classifyPink ไม่พึ่ง DOM — ทดสอบด้วย node ได้
 */
(function (root) {
  'use strict';

  const TH_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
  const ar = (v) => String(v == null ? '' : v).replace(/[๐-๙]/g, (d) => String(TH_DIGITS.indexOf(d)));
  const MONTHS = [
    ['มกราคม', 'มค'], ['กุมภาพันธ์', 'กพ'], ['มีนาคม', 'มีค'], ['เมษายน', 'เมย'], ['พฤษภาคม', 'พค'], ['มิถุนายน', 'มิย'],
    ['กรกฎาคม', 'กค'], ['สิงหาคม', 'สค'], ['กันยายน', 'กย'], ['ตุลาคม', 'ตค'], ['พฤศจิกายน', 'พย'], ['ธันวาคม', 'ธค'],
  ];
  /** ตัวอักษรที่ OCR มักอ่านสลับในตัวเลข */
  const digitFix = (t) => ar(t).replace(/[Oo]/g, '0').replace(/[Il|!]/g, '1').replace(/[Ss](?=\d)/g, '5');
  const onlyDigits = (t) => digitFix(t).replace(/\D+/g, '');

  function lev(a, b) {
    const m = a.length; const n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  /** ตัดสระ/วรรณยุกต์ที่ OCR มักแยก/หาย เพื่อเทียบชื่อเดือนแบบยืดหยุ่น */
  const thaiSkeleton = (t) => String(t).replace(/[ัิ-ฺ็-๎.\s]/g, '');

  /** จัดคำเป็นแถว (ตามแนวตั้ง) แล้วเรียงซ้าย→ขวา */
  function toRows(words) {
    const ws = words.filter((w) => w && String(w.text || '').trim()).map((w) => ({ ...w, text: String(w.text).trim(), yc: (w.y0 + w.y1) / 2, h: Math.max(1, w.y1 - w.y0) }));
    if (!ws.length) return [];
    const hs = ws.map((w) => w.h).sort((a, b) => a - b);
    const mh = hs[Math.floor(hs.length / 2)] || 20;
    ws.sort((a, b) => a.yc - b.yc);
    const rows = [];
    ws.forEach((w) => {
      const r = rows.find((x) => Math.abs(x.yc - w.yc) <= mh * 0.75);
      if (r) { r.words.push(w); r.yc = (r.yc * (r.words.length - 1) + w.yc) / r.words.length; } else rows.push({ yc: w.yc, words: [w] });
    });
    rows.forEach((r) => { r.words.sort((a, b) => a.x0 - b.x0); r.text = r.words.map((w) => w.text).join(' '); });
    return rows.sort((a, b) => a.yc - b.yc);
  }

  function findMonth(row) {
    // เทียบทั้งคำเดี่ยวและคำที่ติดกันในแถว (OCR มักแยกเป็นตัวอักษร)
    const ws = row.words;
    let best = null;
    for (let i = 0; i < ws.length; i++) {
      let joined = '';
      for (let j = i; j < Math.min(ws.length, i + 14); j++) {
        joined += ws[j].text;
        const sk = thaiSkeleton(joined);
        if (!sk || /\d/.test(sk)) break;
        MONTHS.forEach(([full, abbr], mi) => {
          const fs = thaiSkeleton(full);
          const d = lev(sk, fs);
          const tol = Math.max(1, Math.floor(fs.length / 4));
          let score = d <= tol ? d / fs.length : 9;
          if (sk === abbr) score = 0.05;
          if (score < 9 && (!best || score < best.score)) best = { month: mi + 1, score, i, j, x0: ws[i].x0, x1: ws[j].x1 };
        });
      }
    }
    return best;
  }

  /**
   * แยกค่าจากคำที่ OCR ได้
   * @param {Array<{text,x0,y0,x1,y1,conf}>} words  พิกัดในกรอบที่ครอป
   * @param {'pink'|'efiling'} kind
   * @returns {{book,no,caseText,caseNum,caseYear,casePrefix,day,month,year,dateIso,warn:string[],rows:number}}
   */
  function parseWords(words, kind) {
    const rows = toRows(words || []);
    const out = { kind, book: '', no: '', caseText: '', caseNum: '', caseYear: '', casePrefix: '', day: 0, month: 0, year: 0, dateIso: '', warn: [], rows: rows.length };
    const ef = kind === 'efiling';

    // ---- 1) เล่มที่ / เลขที่ (แถวบนสุดที่มีเลขเล่ม) ----
    let bookRow = -1;
    for (let i = 0; i < rows.length && bookRow < 0; i++) {
      const ws = rows[i].words;
      for (let k = 0; k < ws.length; k++) {
        const t = digitFix(ws[k].text).replace(/[^\dA-Za-z]/g, '');
        if (ef) {
          const m = t.match(/^[D0O]?(\d{4})$/i);
          if (m && (/^[D]/i.test(ws[k].text) || t.length === 5 || /^25|^26/.test(m[1]))) {
            out.book = 'D' + m[1]; bookRow = i;
            // เลขที่: ตัวเลข 5-7 หลักทางขวาในแถวเดียวกัน (มักมี "ค" นำหน้า)
            const nx = ws.slice(k + 1).map((w) => onlyDigits(w.text)).find((d) => d.length >= 5 && d.length <= 7);
            if (nx) out.no = 'ค ' + nx.slice(-6).padStart(6, '0');
            break;
          }
        } else {
          const d = onlyDigits(ws[k].text);
          if (d.length >= 4 && d.length <= 6 && d === t.replace(/\D/g, '')) {
            out.book = d; bookRow = i;
            const nx = ws.slice(k + 1).map((w) => onlyDigits(w.text)).find((x) => x.length >= 1 && x.length <= 5);
            if (nx) out.no = String(parseInt(nx, 10));
            break;
          }
        }
      }
    }
    if (ef && out.book && !out.no) {
      // เลขที่อาจอยู่คนละแถวเล็กน้อย
      for (let i = Math.max(0, bookRow - 1); i <= Math.min(rows.length - 1, bookRow + 1) && !out.no; i++) {
        const d = rows[i].words.map((w) => onlyDigits(w.text)).find((x) => x.length === 6);
        if (d) out.no = 'ค ' + d;
      }
    }

    // ---- 2) วันที่ เดือน พ.ศ. (แถวที่มีชื่อเดือน) ----
    let dateRow = -1;
    for (let i = 0; i < rows.length; i++) {
      if (i === bookRow) continue;
      const m = findMonth(rows[i]);
      if (m && (!out.month || m.score < out._ms)) {
        out.month = m.month; out._ms = m.score; dateRow = i;
        const ws = rows[i].words;
        const y = ws.filter((w) => w.x0 >= m.x1 - 4).map((w) => onlyDigits(w.text)).find((d) => /^25\d\d$/.test(d))
          || ws.map((w) => onlyDigits(w.text)).find((d) => /^25\d\d$/.test(d));
        out.year = y ? Number(y) : 0;
        const dd = ws.filter((w) => w.x1 <= m.x0 + 4).map((w) => onlyDigits(w.text)).filter((d) => d.length >= 1 && d.length <= 2 && Number(d) >= 1 && Number(d) <= 31);
        out.day = dd.length ? Number(dd[dd.length - 1]) : 0;
        out._dateRowBox = { y0: Math.min(...ws.map((w) => w.y0)), y1: Math.max(...ws.map((w) => w.y1)), monthX0: m.x0 };
      }
    }
    delete out._ms;
    if (dateRow < 0) {
      // ไม่พบชื่อเดือน (เช่น "พ.ย." ตัวเล็ก) → จำแถวที่มีปี พ.ศ. และเลขวัน ไว้ให้อ่านซ้ำเฉพาะแถว
      for (let i = rows.length - 1; i >= 0; i--) {
        if (i === bookRow) continue;
        const ws = rows[i].words; const ds = ws.map((w) => onlyDigits(w.text));
        if (ds.some((d) => /^25\d\d$/.test(d)) && !ws.some((w) => /\d\/\d/.test(ar(w.text)))) {
          out.year = Number(ds.find((d) => /^25\d\d$/.test(d)));
          const dd = ds.filter((d) => d.length >= 1 && d.length <= 2 && Number(d) >= 1 && Number(d) <= 31);
          out.day = dd.length ? Number(dd[0]) : 0;
          out._yearRowBox = { y0: Math.min(...ws.map((w) => w.y0)), y1: Math.max(...ws.map((w) => w.y1)) };
          dateRow = i;
          break;
        }
      }
    }

    // ---- 3) คดีหมายเลขดำที่ (แถวระหว่างเลขเล่มกับวันที่ ที่มี เลข/ปี) ----
    const caseRows = rows.map((r, i) => ({ r, i })).filter(({ i }) => i !== bookRow && i !== dateRow && (bookRow < 0 || i > bookRow) && (dateRow < 0 || i <= dateRow + 1));
    for (const { r } of caseRows) {
      const ws = r.words;
      for (let k = 0; k < ws.length; k++) {
        const raw = ar(ws[k].text).replace(/\s+/g, '');
        if (/^\d{10,}$/.test(raw)) continue; // เลขที่อ้างอิง e-Filing
        let m = raw.match(/^(.*?)(\d{1,7})\/(\d{2,4})\)?$/);
        let prefix = ''; let num = ''; let year = '';
        if (m) { prefix = m[1]; num = m[2]; year = m[3]; }
        else {
          // แยกเป็น "ต" "3078" ... "/2569" หรือ "3078" "2569"
          const d = onlyDigits(raw);
          if (d.length >= 1 && d.length <= 7 && /\d/.test(raw) && !/^25\d\d$/.test(d)) {
            const yTok = ws.slice(k + 1).map((w) => onlyDigits(w.text)).find((x) => /^25\d\d$/.test(x) || /^\d{2}$/.test(x));
            if (yTok) { prefix = raw.replace(/[\d/]+$/, ''); num = d; year = yTok; }
          }
        }
        if (!num) continue;
        if (year.length === 2) year = '25' + year;
        if (!/^25\d\d$/.test(year)) continue;
        // อักษรนำหน้าอยู่คำก่อนหน้า (OCR แยก "ล" "3078")
        if (!prefix && k > 0 && /^[ก-ฮA-Za-z.]{1,4}$/.test(ws[k - 1].text) && ws[k].x0 - ws[k - 1].x1 < 40) prefix = ws[k - 1].text;
        out.caseNum = String(parseInt(num, 10)); out.caseYear = year; out.casePrefix = prefix.replace(/[^ก-ฮA-Za-z]/g, '');
        out.caseText = `${out.casePrefix}${out.caseNum}/${out.caseYear}`;
        break;
      }
      if (out.caseNum) break;
    }

    if (out.year && out.month && out.day) {
      const g = out.year - 543;
      const dt = new Date(Date.UTC(g, out.month - 1, out.day));
      if (dt.getUTCMonth() === out.month - 1) out.dateIso = `${g}-${String(out.month).padStart(2, '0')}-${String(out.day).padStart(2, '0')}`;
    }
    if (!out.book) out.warn.push('ไม่พบเล่มที่');
    if (!out.no) out.warn.push('ไม่พบเลขที่');
    if (!out.caseNum) out.warn.push('ไม่พบเลขคดี');
    if (!out.dateIso) out.warn.push(out.month ? 'อ่านวันที่ไม่ครบ' : 'ไม่พบวันที่');
    return out;
  }

  /** e-Filing ใช้เล่ม D + เลขที่ ค 6 หลัก — ถ้าอ่านได้รูปแบบนี้ ถือว่าเป็น e-Filing แน่นอน */
  const looksEfiling = (p) => /^D\d{4}$/.test(p.book || '') || /^ค \d{6}$/.test(p.no || '');

  // ---------------------------------------------------------------- จับคู่กับหมายในบัญชีจ่ายหมาย
  const caseParts = (v) => {
    const t = ar(v).replace(/\s+/g, '');
    const m = t.match(/^(.*?)(\d{1,7})\/(\d{2,4})/);
    if (!m) return null;
    return { prefix: m[1].replace(/[^ก-ฮA-Za-z]/g, ''), num: String(parseInt(m[2], 10)), year: m[3].length === 2 ? '25' + m[3] : m[3] };
  };
  /** OCR อ่าน "E" เป็นเลข 6/8/3 หรือ "ต" เป็น "ล/ด/ฅ" ได้ — ให้คะแนนตามความใกล้เคียง */
  function caseScore(rc, cand) {
    if (!rc.caseNum || !cand) return 0;
    if (rc.caseYear && cand.year !== rc.caseYear) return 0;
    let s = 0;
    if (rc.caseNum === cand.num) s = 10;
    else if (rc.caseNum.length === cand.num.length + 1 && rc.caseNum.endsWith(cand.num) && /[638]/.test(rc.caseNum[0])) s = 8; // E→6
    else return 0;
    const a = (rc.casePrefix || '').replace(/[eE]/g, ''); const b = cand.prefix.replace(/[eE]/g, '');
    if (a && b) s += a === b ? 3 : lev(a, b) <= 1 ? 1.5 : 0;
    return s;
  }
  /**
   * จับคู่ใบเสร็จกับหมาย
   * @param rc ผล parseWords + {type:'pink_t'|'pink_court'|'efiling'}
   * @param items รายการ sr_issued
   * @param used Set ของ id ที่ใบเสร็จอื่นจับคู่ไปแล้ว
   * @returns {{best:item|null, list:Array<{it,score}>}}
   */
  function matchIssued(rc, items, used) {
    const list = [];
    (items || []).forEach((it) => {
      const isT = it.kind === 'T' || Boolean(it.t_no);
      const efCase = !isT && /E/i.test(ar(it.black_no || ''));
      let sc = 0;
      if (rc.type === 'pink_t') sc = isT ? caseScore(rc, caseParts(it.t_no)) : 0;
      else if (rc.type === 'efiling') sc = caseScore(rc, caseParts(it.black_no)) + (efCase ? 1 : 0) - (isT ? 6 : 0);
      else sc = Math.max(isT ? caseScore(rc, caseParts(it.t_no)) - 1 : 0, caseScore(rc, caseParts(it.black_no)) - (isT ? 2 : 0));
      if (sc <= 0) return;
      if (it.money_type === 'paid') sc += 1;
      if (used && used.has(it.id)) sc -= 4;
      const rp = it.report || {};
      if (!rp.rcpt_book && !(it.receipt_scan && it.receipt_scan.book)) sc += 0.5;
      list.push({ it, score: sc });
    });
    list.sort((a, b) => b.score - a.score || (Number(a.it.seq) || 0) - (Number(b.it.seq) || 0));
    return { best: list.length && list[0].score >= 8 ? list[0].it : null, list };
  }
  /** ประเภทใบเสร็จ: e-Filing (ขาว) / ชมพู หมาย ต. / ชมพู หมายศาล */
  function receiptType(pinkPaper, parsed) {
    if (looksEfiling(parsed)) return 'efiling';
    if (!pinkPaper) return 'efiling';
    return /^[ตฅลดค]$/.test(parsed.casePrefix || '') || /^ต/.test(parsed.casePrefix || '') ? 'pink_t' : 'pink_court';
  }

  // ---------------------------------------------------------------- ส่วนเบราว์เซอร์ (ภาพ/OCR)
  const BOX = { pink: [0.45, 0.04, 0.98, 0.30], efiling: [0.40, 0.10, 0.98, 0.40] };
  /** ความเป็นกระดาษชมพู: ค่าเฉลี่ย (R+B)/2 - G ของพื้นที่สว่าง (ชมพู ≈ 5, ขาว ≈ 0) */
  function pinkScore(ctx, w, h) {
    const d = ctx.getImageData(0, 0, w, h).data; let tot = 0; let n = 0;
    const step = Math.max(4, Math.round(w / 200));
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4; const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
      if (r + g + b > 600) { tot += (r + b) / 2 - g; n++; }
    }
    return n ? tot / n : 0;
  }
  function maskCanvas(src, box, kind) {
    const w = src.width; const h = src.height;
    const x0 = Math.round(box[0] * w); const y0 = Math.round(box[1] * h);
    const cw = Math.round((box[2] - box[0]) * w); const ch = Math.round((box[3] - box[1]) * h);
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, x0, y0, cw, ch, 0, 0, cw, ch);
    const im = g.getImageData(0, 0, cw, ch); const d = im.data; let on = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]; const gg = d[i + 1]; const b = d[i + 2];
      let k;
      if (kind === 'pink') k = (b - r > 35 && b > 80) || (r + gg + b) < 180;
      else { const mx = Math.max(r, gg, b); const mn = Math.min(r, gg, b); k = mx < 190 && mx - mn < 60; }
      const v = k ? 0 : 255; if (k) on++;
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    return { canvas: c, inkRatio: on / (cw * ch), offset: { x: x0, y: y0 } };
  }
  /** ภาพหน้าใบเสร็จ (canvas ~200 dpi) จาก File: PDF หลายหน้า หรือ ภาพ */
  async function pagesFromFile(file, onPage) {
    const out = [];
    if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) {
      if (!root.pdfjsLib) throw new Error('ไม่พบไลบรารี pdf.js (ต้องเชื่อมต่ออินเทอร์เน็ต)');
      const pdf = await root.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const vp0 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: Math.min(3, 1650 / vp0.width) });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        await page.render({ canvasContext: c.getContext('2d', { willReadFrequently: true }), viewport: vp }).promise;
        out.push({ canvas: c, name: `${file.name} หน้า ${p}`, file: file.name, page: p });
        if (onPage) onPage(p, pdf.numPages);
      }
      return out;
    }
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
    const sc = Math.min(1, 2400 / Math.max(bmp.width, bmp.height)) * (bmp.width < 1200 ? 1650 / bmp.width : 1);
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    out.push({ canvas: c, name: file.name, file: file.name, page: 1 });
    return out;
  }

  let workerP = null; let idleT = 0;
  function ocrWorker() {
    if (!root.Tesseract) return Promise.reject(new Error('ไม่พบ Tesseract (OCR) — ต้องเชื่อมต่ออินเทอร์เน็ต'));
    clearTimeout(idleT);
    idleT = setTimeout(() => { if (workerP) workerP.then((w) => w.terminate()).catch(() => {}); workerP = null; }, 90000);
    if (!workerP) {
      workerP = root.Tesseract.createWorker('tha+eng', 1, { logger: () => {} })
        .then(async (w) => { await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' }); return w; })
        .catch((e) => { workerP = null; throw e; });
    }
    return workerP;
  }
  function wordsOf(data) {
    let ws = data && data.words;
    if ((!ws || !ws.length) && data && data.blocks) {
      ws = []; (data.blocks || []).forEach((b) => (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => (l.words || []).forEach((w) => ws.push(w)))));
    }
    return (ws || []).map((w) => ({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, conf: w.confidence }));
  }
  async function recognize(canvas, params) {
    const w = await ocrWorker();
    if (params) await w.setParameters(params);
    try {
      const r = await w.recognize(canvas, {}, { text: true, blocks: true });
      return r.data;
    } finally {
      if (params) await w.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
    }
  }
  /** อ่านวันที่ (เลขวัน) ซ้ำด้วยการอ่านเฉพาะตัวเลข — กรณีอ่านรอบแรกไม่ได้ */
  async function rereadDay(mask, box) {
    const pad = 6; const x1 = Math.max(10, box.monthX0); const x0 = Math.max(0, x1 - Math.round(mask.width * 0.32));
    const y0 = Math.max(0, box.y0 - pad); const h = Math.min(mask.height - y0, box.y1 - box.y0 + pad * 2);
    const c = document.createElement('canvas'); c.width = (x1 - x0) * 2; c.height = h * 2;
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(mask, x0, y0, x1 - x0, h, 0, 0, c.width, c.height);
    const d = await recognize(c, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789' });
    const n = (String(d.text || '').match(/\d{1,2}/g) || []).map(Number).filter((x) => x >= 1 && x <= 31);
    return n.length ? n[n.length - 1] : 0;
  }
  /** อ่านแถววันที่ซ้ำจากภาพจริง (ขาวดำ ขยาย 2 เท่า อ่านเป็นบรรทัดภาษาไทย) — ใช้เมื่อหาชื่อเดือนไม่พบ */
  async function rereadDateRow(page, boxFrac, rowBox, cropW, cropH) {
    const W = page.width; const H = page.height;
    const x0 = Math.round(boxFrac[0] * W + cropW * 0.12); const x1 = Math.round(boxFrac[0] * W + cropW);
    const y0 = Math.max(0, Math.round(boxFrac[1] * H + rowBox.y0 - 10)); const y1 = Math.min(H, Math.round(boxFrac[1] * H + rowBox.y1 + 10));
    const c = document.createElement('canvas'); c.width = (x1 - x0) * 2; c.height = (y1 - y0) * 2;
    const g = c.getContext('2d', { willReadFrequently: true }); g.filter = 'grayscale(1) contrast(1.4)';
    g.drawImage(page, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
    const d = await recognize(c, { tessedit_pageseg_mode: '6' });
    const toks = String(d.text || '').replace(/[|]/g, ' ').split(/\s+/).filter(Boolean);
    const ws = toks.map((t, i) => ({ text: t, x0: i * 100, x1: i * 100 + 90, y0: 0, y1: 20 }));
    const r = parseWords(ws.concat([]), 'efiling');
    return { month: r.month, day: r.day, year: r.year };
  }
  /** ภาพย่อของส่วนหัวใบเสร็จ (ให้ผู้ใช้ตรวจ) */
  function headThumb(canvas, box) {
    const w = canvas.width; const h = canvas.height;
    const x0 = Math.round(box[0] * w); const y0 = Math.round(box[1] * h); const cw = Math.round((box[2] - box[0]) * w); const ch = Math.round((box[3] - box[1]) * h);
    const sc = Math.min(1, 640 / cw);
    const c = document.createElement('canvas'); c.width = Math.round(cw * sc); c.height = Math.round(ch * sc);
    c.getContext('2d').drawImage(canvas, x0, y0, cw, ch, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  }
  function pageThumb(canvas) {
    const sc = Math.min(1, 1100 / canvas.width);
    const c = document.createElement('canvas'); c.width = Math.round(canvas.width * sc); c.height = Math.round(canvas.height * sc);
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }
  /** อ่านใบเสร็จ 1 หน้า */
  async function readPage(pg) {
    const ctx = pg.canvas.getContext('2d', { willReadFrequently: true });
    const ps = pinkScore(ctx, pg.canvas.width, pg.canvas.height);
    let paper = ps > 2.5 ? 'pink' : 'efiling';
    let m = maskCanvas(pg.canvas, BOX[paper], paper);
    if (paper === 'pink' && m.inkRatio < 0.004) { paper = 'efiling'; m = maskCanvas(pg.canvas, BOX.efiling, 'efiling'); } // สแกนขาวดำ
    let data = await recognize(m.canvas);
    let parsed = parseWords(wordsOf(data), paper);
    // ชมพูแต่อ่านไม่ได้เลย → ลองแบบตัวดำ (สแกนสีซีด)
    if (paper === 'pink' && !parsed.book && !parsed.caseNum) {
      const m2 = maskCanvas(pg.canvas, BOX.pink, 'efiling');
      const p2 = parseWords(wordsOf(await recognize(m2.canvas)), 'pink');
      if (p2.book || p2.caseNum) { parsed = p2; m = m2; }
    }
    if (!parsed.month && parsed._yearRowBox) {
      try {
        const d2 = await rereadDateRow(pg.canvas, BOX[paper], parsed._yearRowBox, m.canvas.width, m.canvas.height);
        if (d2.month) { parsed.month = d2.month; parsed.day = parsed.day || d2.day; parsed.year = parsed.year || d2.year; }
      } catch (_) { /* ให้ผู้ใช้กรอก */ }
      if (parsed.year && parsed.month && parsed.day) { const g = parsed.year - 543; parsed.dateIso = `${g}-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}`; parsed.warn = parsed.warn.filter((x) => !/วันที่/.test(x)); }
    }
    delete parsed._yearRowBox;
    if (parsed.month && parsed.year && !parsed.day && parsed._dateRowBox) {
      try {
        parsed.day = await rereadDay(m.canvas, parsed._dateRowBox);
        if (parsed.day) { const g = parsed.year - 543; parsed.dateIso = `${g}-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}`; parsed.warn = parsed.warn.filter((x) => !/วันที่/.test(x)); }
      } catch (_) { /* ให้ผู้ใช้กรอก */ }
    }
    delete parsed._dateRowBox;
    const type = receiptType(paper === 'pink', parsed);
    return { ...pg, canvas: undefined, paper, pink: Math.round(ps * 10) / 10, parsed, type, thumb: headThumb(pg.canvas, BOX[paper === 'pink' ? 'pink' : 'efiling']), full: pageThumb(pg.canvas) };
  }
  /** อ่านไฟล์ใบเสร็จทั้งหมด (PDF หลายหน้า / ภาพหลายไฟล์) */
  async function readFiles(files, onProgress) {
    const pages = [];
    for (const f of files) pages.push(...await pagesFromFile(f, (p, n) => onProgress && onProgress(`เปิดไฟล์ ${f.name} หน้า ${p}/${n}`)));
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      if (onProgress) onProgress(`อ่านใบเสร็จ ${i + 1}/${pages.length}`, (i / pages.length) * 100);
      try { out.push(await readPage(pages[i])); } catch (e) { out.push({ ...pages[i], canvas: undefined, error: e.message || String(e), parsed: { warn: ['อ่านไม่ได้'] }, type: 'pink_court' }); }
      pages[i].canvas = null;
    }
    return out;
  }

  const api = { parseWords, matchIssued, receiptType, looksEfiling, caseParts, MONTHS, readFiles, readPage };
  root.SltsReceipt = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
