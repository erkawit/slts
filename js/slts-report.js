/**
 * js/slts-report.js — หน้าจอ "รายงานผลหมาย" (ผนวกรวมระบบ summon-report เข้ากับ SLTS) สำหรับโหมด PC / แท็บเล็ตโหมด PC
 *
 *  แท็บ "รายงานผลหมาย"
 *    1) บัญชีจ่ายหมาย — นำเข้า Excel (บัญชีจ่ายหมาย + บัญชีใบเสร็จ) → รายการหมาย → ปุ่ม "รายงานหมาย" → แบบฟอร์ม → Word
 *    2) บันทึกข้อความ / ใบสำคัญรับเงิน — ขออนุมัติเบิก (หมายฟรี/หมายเงิน) Word/PDF + ใบสำคัญรับเงินหมายฟรี Excel/PDF
 *    3) อัตราค่านำหมาย — หมายเงิน/หมายฟรี แก้ไข นำเข้า Excel/PDF ส่งออก Excel/PDF
 *    4) ผู้ลงนามและตั้งค่า — ผู้ตรวจ, ผู้จ่ายเงิน, ผู้อำนวยการ, เจ้าหน้าที่เสนอ, คำสั่งศาล
 *  แท็บ "รายการส่งหมายรอบนี้" (เดิม) — เพิ่มรายการภาพที่อัปโหลดจากมือถือในรอบนี้ + ดาวน์โหลด + ปุ่ม "รายงานหมาย"
 */
(function () {
  'use strict';
  const L = window.SltsReportLogic; const DOCX = window.SltsReportDocx; const X = window.SltsXlsx; const E = window.SltsReportExports;
  if (!L || !DOCX || !X || !E || !window.SLTS) { console.warn('[report] missing modules'); return; }

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} } };

  const R = {
    boot: null, issued: [], batches: [], memos: [], loadedIssued: false, sub: 'flow', dash: null,
    f: { q: '', status: '', kind: '', money: '', batch: '' }, sel: new Set(), rateQ: '', rateType: 'free',
  };

  // ------------------------------------------------------------------
  // พื้นฐาน
  // ------------------------------------------------------------------
  const appState = () => { try { return typeof state !== 'undefined' ? state : null; } catch (_) { return null; } };
  const currentUser = () => { const s = appState(); return s && s.currentUser ? s.currentUser : null; };
  const myName = () => (R.boot && R.boot.me && R.boot.me.name) || (currentUser() && (currentUser().name || currentUser().username)) || '';
  const myUser = () => String((R.boot && R.boot.me && R.boot.me.username) || (currentUser() && currentUser().username) || '').toLowerCase();
  const isAdmin = () => (R.boot && R.boot.me && R.boot.me.role === 'admin') || (currentUser() && currentUser().role === 'admin');
  // v2.20: โซนจ่ายหมายควบคุมโดยแอดมินของศาล (local_advisor) และผู้ดูแลระบบเท่านั้น
  const myRole = () => (R.boot && R.boot.me && R.boot.me.role) || (currentUser() && currentUser().role) || '';
  const isZoneMgr = () => ['admin', 'local_advisor'].includes(myRole());
  const cycleLabel = (r) => (L.cycleDays(r) === 7 ? 'ทุกสัปดาห์' : 'ทุก 2 สัปดาห์');
  const isPc = () => (typeof window.isMobileView === 'function' ? !window.isMobileView() : window.innerWidth > 768);
  const settings = () => (R.boot && R.boot.settings) || {};
  const arabicDocs = () => settings().doc_digits === 'arabic';
  /** ข้อมูลผู้ที่ล็อกอินอยู่ (ชื่อ-นามสกุล ตำแหน่ง จากบัญชีผู้ใช้) = ผู้ส่งหมาย/ผู้รายงาน */
  const meInfo = () => {
    const m = (R.boot && R.boot.me) || {}; const c = currentUser() || {};
    const first = m.first_name || c.firstName || '';
    return {
      title: m.title || c.title || '', first, last: m.last_name || c.lastName || '',
      full: first ? (m.full_name || `${c.title || ''}${first} ${c.lastName || ''}`.trim()) : '',
      position: m.position || c.position || '',
    };
  };
  const profileKey = () => 'sr_profile_' + myUser();
  const profile = () => LS.get(profileKey(), {});

  function toast(icon, title) {
    if (window.Swal) Swal.fire({ toast: true, position: 'top-end', icon, title, timer: 2800, showConfirmButton: false });
  }
  function fail(e) {
    console.error('[report]', e);
    if (window.Swal) Swal.fire({ icon: 'error', title: 'ดำเนินการไม่สำเร็จ', text: (e && e.message) || String(e), confirmButtonText: 'ตกลง' });
  }
  function busy(title) {
    if (window.Swal) Swal.fire({ title: title || 'กำลังดำเนินการ...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
  }
  const done = () => { if (window.Swal && Swal.isVisible()) Swal.close(); };

  async function api(action, data) {
    const res = await (SLTS.nativeFetch || fetch)(SLTS.apiBase() + '/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + SLTS.auth.getToken(), 'X-App-Version': SLTS.version },
      body: JSON.stringify(Object.assign({ action }, data || {})),
      cache: 'no-store',
    });
    const json = await res.json().catch(() => ({ status: 'error', message: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ' + res.status + ')' }));
    if (res.status === 401 && SLTS.auth.onExpired) SLTS.auth.onExpired();
    if (json.status !== 'success') { const e = new Error(json.message || 'เกิดข้อผิดพลาด'); e.data = json; throw e; }
    return json;
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
  }
  const baseUrl = () => location.origin + location.pathname.replace(/[^/]*$/, '');

  // ------------------------------------------------------------------
  // สร้างไฟล์ PDF จริงจากหน้าเอกสาร (ไม่ใช้หน้าต่างพิมพ์ของเบราว์เซอร์) แล้วแสดงผลในระบบ
  // เรนเดอร์ด้วยเบราว์เซอร์ (SVG foreignObject + ฟอนต์ TH Sarabun ฝังในเอกสาร) → jsPDF ขนาด A4 ตามที่หน้าเอกสารกำหนด
  // ------------------------------------------------------------------
  const _fontDataCache = {};
  /** ฝังฟอนต์ (TH Sarabun) เป็น data URL — ภาพ SVG ไม่โหลดไฟล์ภายนอก */
  async function inlineFonts(html) {
    const urls = [...new Set([...html.matchAll(/url\('([^']+\.ttf)'\)/g)].map((m) => m[1]))];
    for (const u of urls) {
      if (!_fontDataCache[u]) {
        _fontDataCache[u] = fetch(u).then((r) => { if (!r.ok) throw new Error('font ' + r.status); return r.blob(); })
          .then((b) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); }))
          .catch(() => u);
      }
      html = html.split(u).join(await _fontDataCache[u]);
    }
    // ภาพในเอกสาร (เช่น ตราครุฑ) ต้องฝังเป็น data URL เช่นกัน
    const imgs = [...new Set([...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^data:/.test(u)))];
    for (const u of imgs) {
      const abs = new URL(u.replace(/&amp;/g, '&'), location.href).href;
      if (!_fontDataCache[abs]) {
        _fontDataCache[abs] = fetch(abs).then((r) => { if (!r.ok) throw new Error('img ' + r.status); return r.blob(); })
          .then((b) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); }))
          .catch(() => u);
      }
      html = html.split(`src="${u}"`).join(`src="${await _fontDataCache[abs]}"`);
    }
    return html;
  }
  /** เรนเดอร์ body ของเอกสารเป็น canvas ด้วยเครื่องมือแสดงผลของเบราว์เซอร์เอง (SVG foreignObject) — ตัวอักษรไทย/เส้นตารางตรงตำแหน่ง */
  async function renderBodyCanvas(doc, w, H, scale) {
    const styles = [...doc.querySelectorAll('style')].map((st) => `<style xmlns="http://www.w3.org/1999/xhtml">${st.textContent}</style>`).join('');
    const xml = new XMLSerializer().serializeToString(doc.body);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${H}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;background:#fff">${styles}${xml}</div></foreignObject></svg>`;
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('render svg')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    await new Promise((r) => setTimeout(r, 200));
    const c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(H * scale);
    const g = c.getContext('2d'); g.scale(scale, scale); g.fillStyle = '#fff'; g.fillRect(0, 0, w, H); g.drawImage(img, 0, 0);
    c.getContext('2d').getImageData(0, 0, 1, 1); // ตรวจว่า canvas ใช้งานได้ (ไม่ถูก taint)
    return c;
  }
  /** ภาพข้อความ "หน้าที่ N" (ฟอนต์ไทยจากเอกสาร) สำหรับวางบนขอบบนของหน้า PDF */
  async function pageLabelImage(text, fontData) {
    const fam = 'SltsPdfLabel';
    try {
      if (fontData && /^data:/.test(fontData) && ![...document.fonts].some((f) => f.family === fam)) {
        const ff = new FontFace(fam, `url(${fontData})`); await ff.load(); document.fonts.add(ff);
      }
    } catch (_) { /* ใช้ฟอนต์ระบบ */ }
    const c = document.createElement('canvas'); c.width = 360; c.height = 60;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#000'; g.font = `bold 44px ${fam}, 'Sarabun', sans-serif`; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.fillText(text, c.width - 4, 32);
    return c.toDataURL('image/png');
  }
  async function htmlToPdfBlob(html, opt) {
    opt = opt || {};
    if (!(window.jspdf && window.jspdf.jsPDF)) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    const fontUrl = (html.match(/url\('([^']*THSarabun\.ttf)'\)/) || [])[1];
    html = await inlineFonts(html);
    const fontData = fontUrl ? await _fontDataCache[fontUrl] : null;
    const land = /size:A4 landscape/.test(html);
    const mStr = ((html.match(/@page\{size:A4 \w+;margin:([^}]+)\}/) || [])[1] || '14mm').trim();
    let m = mStr.split(/\s+/).map((x) => parseFloat(x) || 0);
    m = m.length === 1 ? [m[0], m[0], m[0], m[0]] : m.length === 2 ? [m[0], m[1], m[0], m[1]] : m.length === 3 ? [m[0], m[1], m[2], m[1]] : m;
    const [mt, mr, mb, ml] = m;
    const pw = land ? 297 : 210; const ph = land ? 210 : 297;
    const cw = pw - ml - mr; const ch = ph - mt - mb;
    const PX = 96 / 25.4; const wpx = Math.round(cw * PX); const hpx = Math.floor(ch * PX);
    const ifr = document.createElement('iframe');
    ifr.setAttribute('aria-hidden', 'true');
    ifr.style.cssText = `position:fixed;left:-20000px;top:0;width:${wpx}px;height:${hpx}px;border:0;visibility:hidden;`;
    document.body.appendChild(ifr);
    try {
      const clean = html.replace(/<div class="toolbar">[\s\S]*?<\/div>/, '').replace(/<script>[\s\S]*?<\/script>/g, '')
        .replace('</head>', `<style>html,body{margin:0!important;padding:0!important;width:${wpx}px;background:#fff}</style></head>`);
      const doc = ifr.contentDocument;
      await new Promise((res) => { ifr.onload = res; doc.open(); doc.write(clean); doc.close(); setTimeout(res, 1500); });
      try { await doc.fonts.ready; } catch (_) {}
      await new Promise((r) => setTimeout(r, 250));
      if (typeof opt.paginate === 'function') { try { opt.paginate(doc, hpx); } catch (er) { console.warn('[pdf] paginate', er); } } // v2.17.5
      const body = doc.body;
      const H = Math.ceil(body.scrollHeight);
      // จุดตัดหน้าที่ปลอดภัย (ไม่ตัดกลางบรรทัด/แถวตาราง) + ขึ้นหน้าใหม่ที่กำหนดไว้
      const cands = new Set([H]); const forced = [];
      doc.querySelectorAll('tr, p, h1, h2, h3, table, section, li, br, div').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.height > 0) cands.add(Math.round(r.bottom));
        const st = el.getAttribute('style') || '';
        if (/page-break-before:\s*always/.test(st) && r.top > 1) forced.push(Math.round(r.top));
      });
      const sorted = [...cands].sort((a, b) => a - b);
      const breaks = []; let start = 0;
      while (start < H - 2) {
        const f = forced.find((y) => y > start + 2 && y <= start + hpx);
        let end;
        if (f) end = f;
        else if (start + hpx >= H) end = H;
        else { const ok = sorted.filter((y) => y > start + hpx * 0.4 && y <= start + hpx); end = ok.length ? ok[ok.length - 1] : start + hpx; }
        breaks.push([start, end]); start = end;
      }
      const scale = 2;
      let canvas;
      try { canvas = await renderBodyCanvas(doc, wpx, H, scale); }
      catch (er) { // สำรอง: html2canvas
        console.warn('[pdf] svg render failed, fallback html2canvas', er);
        if (!window.html2canvas) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
        canvas = await window.html2canvas(body, { scale, width: wpx, height: H, windowWidth: wpx, windowHeight: H, backgroundColor: '#ffffff', useCORS: true, logging: false });
      }
      const pdf = new window.jspdf.jsPDF({ orientation: land ? 'l' : 'p', unit: 'mm', format: 'a4', compress: true });
      breaks.forEach(([a, b], i) => {
        const sh = Math.max(1, Math.round((b - a) * scale));
        const c = document.createElement('canvas'); c.width = canvas.width; c.height = sh;
        const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, sh);
        cx.drawImage(canvas, 0, Math.round(a * scale), canvas.width, sh, 0, 0, canvas.width, sh);
        if (i) pdf.addPage('a4', land ? 'l' : 'p');
        pdf.addImage(c.toDataURL('image/jpeg', 0.93), 'JPEG', ml, mt, cw, (b - a) / PX);
      });
      if (opt.pageNumbers) {
        for (let i = 0; i < breaks.length; i++) {
          pdf.setPage(i + 1);
          const im = await pageLabelImage(`หน้าที่  ${i + 1}${breaks.length > 1 ? ' / ' + breaks.length : ''}`, fontData);
          pdf.addImage(im, 'PNG', pw - mr - 36, Math.max(1, mt - 7.5), 36, 6);
        }
      }
      return pdf.output('blob');
    } finally { ifr.remove(); }
  }

  /** พิมพ์ไฟล์ PDF ที่สร้างแล้ว (สั่งพิมพ์ตัวไฟล์ PDF จริง) — ถ้าอุปกรณ์สั่งพิมพ์ไม่ได้ เปิดไฟล์ในแท็บใหม่/ดาวน์โหลดแทน */
  function printPdfBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const ifr = document.createElement('iframe');
    ifr.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    ifr.src = url;
    let printed = false;
    ifr.onload = () => {
      setTimeout(() => {
        try { ifr.contentWindow.focus(); ifr.contentWindow.print(); printed = true; } catch (e) {
          const w = window.open(url, '_blank');
          if (!w) downloadBlob(blob, fileName);
        }
      }, 300);
    };
    document.body.appendChild(ifr);
    setTimeout(() => { if (!printed) { try { ifr.contentWindow.print(); printed = true; } catch (_) {} } }, 4000);
    setTimeout(() => { ifr.remove(); URL.revokeObjectURL(url); }, 120000);
  }

  /** แสดงไฟล์ PDF ที่สร้างแล้วในระบบ (PDF.js) + ปุ่มดาวน์โหลด */
  async function showPdf(blob, fileName) {
    const wrap = document.createElement('div');
    wrap.className = 'sr-modal sr-wrap';
    wrap.innerHTML = `<div class="sr-dialog" role="dialog" style="max-width:1100px;width:100%">
      <div class="sr-dialog-head"><i class="fa-solid fa-file-pdf"></i><h2>${esc(fileName)}</h2>
        <button class="sr-btn sm" data-pdf-dl style="margin-left:auto;background:#fff"><i class="fa-solid fa-download"></i> ดาวน์โหลด PDF</button>
        <button class="sr-btn sm" data-pdf-print style="background:#fff;margin-left:6px"><i class="fa-solid fa-print"></i> พิมพ์</button>
        <button class="x" data-close title="ปิด">&times;</button></div>
      <div class="sr-dialog-body" style="background:#525659;padding:16px;display:flex;flex-direction:column;align-items:center;gap:14px" data-pages>
        <div style="color:#fff">กำลังแสดงผล…</div></div></div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || e.target.closest('[data-close]')) close();
      if (e.target.closest('[data-pdf-dl]')) downloadBlob(blob, fileName);
      if (e.target.closest('[data-pdf-print]')) printPdfBlob(blob, fileName);
    });
    const box = wrap.querySelector('[data-pages]');
    try {
      if (!window.pdfjsLib) throw new Error('ไม่พบไลบรารี PDF.js');
      const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
      box.innerHTML = '';
      const maxW = Math.min(1040, box.clientWidth - 32 || 1040);
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const v1 = page.getViewport({ scale: 1 });
        const cssScale = maxW / v1.width; const dpr = Math.min(2, window.devicePixelRatio || 1);
        const vp = page.getViewport({ scale: cssScale * dpr });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
        c.style.cssText = `width:${Math.round(v1.width * cssScale)}px;max-width:100%;height:auto;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.35)`;
        box.appendChild(c);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      }
      const n = document.createElement('div'); n.style.cssText = 'color:#e5e7eb;font-size:13px'; n.textContent = `${pdf.numPages} หน้า`; box.appendChild(n);
    } catch (e) {
      box.innerHTML = `<div style="color:#fff">แสดงตัวอย่างไม่ได้ (${esc(e.message || e)}) — กด "ดาวน์โหลด PDF" เพื่อเปิดไฟล์</div>`;
    }
  }

  /** เอกสาร HTML → ไฟล์ PDF จริง แล้วแสดงผลในระบบ */
  async function openPdf(html, fileName, opt) {
    busy('กำลังสร้างไฟล์ PDF...');
    try {
      const blob = await htmlToPdfBlob(html, opt);
      done();
      await showPdf(blob, String(fileName || 'เอกสาร').replace(/[\\/:*?"<>|]+/g, '-') + '.pdf');
    } catch (e) { done(); fail(e); }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if ($$('script').some((s) => s.src === src)) return resolve();
      const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => { s.remove(); reject(new Error('โหลดไลบรารีไม่สำเร็จ: ' + src)); }; // ลบออกเพื่อให้กดลองใหม่ได้
      document.head.appendChild(s);
    });
  }
  async function readWorkbook(file) {
    if (!window.XLSX) await loadScript('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', raw: false, blankrows: false }) }));
  }
  function pickFiles(accept, multiple) {
    return new Promise((resolve) => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = accept; inp.multiple = !!multiple;
      inp.onchange = () => resolve(Array.from(inp.files || []));
      inp.addEventListener('cancel', () => resolve([]));
      inp.click();
    });
  }

  const tplCache = {};
  function template(name) {
    if (!tplCache[name]) {
      tplCache[name] = fetch(`templates/report/${name}.docx?v=${encodeURIComponent(SLTS.version)}`).then((r) => {
        if (!r.ok) throw new Error('ไม่พบแม่แบบ Word: ' + name);
        return r.arrayBuffer();
      }).catch((e) => { delete tplCache[name]; throw e; });
    }
    return tplCache[name];
  }

  async function ensureBoot(force) {
    if (R.boot && !force) return R.boot;
    R.boot = await api('sr_bootstrap');
    return R.boot;
  }
  /** โหลดข้อมูลการส่งหมาย (ภาพจากมือถือ) ของระบบเดิม ถ้ายังไม่เคยโหลด */
  let sheetLoading = null;
  async function ensureSheetRows(force) {
    if (!force && sheetRows().length) return;
    if (typeof window.loadGoogleSheetData !== 'function') return;
    if (!sheetLoading) {
      sheetLoading = Promise.race([Promise.resolve(window.loadGoogleSheetData(Boolean(force), true)).catch(() => {}), new Promise((r) => setTimeout(r, 15000))])
        .finally(() => { sheetLoading = null; });
    }
    await sheetLoading;
  }
  async function loadIssued() {
    const [r, del] = await Promise.all([api('sr_issued_list', {}), api('sr_issued_list', { deleted: true }).catch(() => ({ items: [] }))]);
    R.issued = r.items; R.batches = r.batches; R.loadedIssued = true;
    R.issuedDeleted = del.items || []; // v2.11.4: รายการที่ลบ (เก็บประวัติ กู้คืนได้)
    return R.issued;
  }
  /** v2.11.4: ลบรายการจ่ายหมาย (เก็บประวัติ — แยกออกจากรายการที่จะส่งหมาย กู้คืนได้ และกันการนำเข้าซ้ำ) */
  async function deleteIssuedItems(list, after) {
    if (!list.length) return;
    const rep = list.filter((it) => it.report_status && it.report_status !== 'none').length;
    const one = list.length === 1 ? list[0] : null;
    const r = await Swal.fire({
      icon: 'warning', title: one ? `ลบหมาย ${esc(caseNoOf(one))}?` : `ลบ ${list.length} รายการ?`,
      html: `<div style="text-align:left">${one ? `<div><b>${esc(one.summon_type || '')}</b> · ${esc(one.recipient || '')}</div><div class="sr-muted">${esc(issuedAddr(one))}</div>` : ''}
        <div style="margin:8px 0">รายการจะถูกแยกออกจากรายการที่จะส่งหมาย / รายงานหมาย / แผนที่บนมือถือ แต่<b>ไม่ลบถาวร</b> — กู้คืนได้จาก "รายการที่ลบ" และนำเข้า Excel ซ้ำจะไม่สร้างรายการนี้กลับมา</div>
        ${rep ? `<div class="sr-note" style="color:#b45309"><i class="fa-solid fa-triangle-exclamation"></i> ${rep} รายการรายงานหมายไว้แล้ว — ข้อมูลรายงานยังเก็บไว้ กู้คืนแล้วใช้ต่อได้</div>` : ''}
        <label style="display:block;margin-top:8px">เหตุผลที่ลบ (ไม่บังคับ)<input id="sr_del_reason" class="swal2-input" style="margin:6px 0 0;width:100%" placeholder="เช่น เลขคดีผิด / ไม่ใช่หมายของโซนนี้ / ศาลยกเลิกหมาย"></label></div>`,
      showCancelButton: true, confirmButtonText: 'ลบออกจากรายการ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#dc2626',
      preConfirm: () => (document.getElementById('sr_del_reason').value || '').trim(),
    });
    if (!r.isConfirmed) return;
    try {
      const out = await api('sr_issued_delete', { ids: list.map((it) => it.id), reason: r.value });
      await loadIssued(); toast('success', out.message); (after || renderSub)();
    } catch (e) { fail(e); }
  }
  async function restoreIssuedItems(ids, after) {
    try { const out = await api('sr_issued_restore', { ids }); await loadIssued(); toast('success', out.message); (after || renderSub)(); } catch (e) { fail(e); }
  }
  /** รายการที่ลบในช่วงรอบ (ช่วงวันที่ซ้อนกัน) */
  function deletedInRound(start, end) {
    return (R.issuedDeleted || []).filter((it) => (!start || !it.period_end || it.period_end >= start) && (!end || !it.period_start || it.period_start <= end)).sort(issuedOrder);
  }
  function deletedHtml(list) {
    if (!list.length) return '';
    return `<details class="sr-gap sr-deleted"><summary><i class="fa-solid fa-trash-can-arrow-up"></i> รายการที่ลบออกจากรอบนี้ ${list.length} รายการ <span class="sr-muted">(เก็บประวัติไว้ — กู้คืนได้ · ใช้กันการนำเข้า Excel ซ้ำ)</span></summary>
      <div class="sr-scroll" style="max-height:320px;margin-top:6px"><table class="sr-table"><thead><tr><th>ที่</th><th>เลขคดี</th><th>หมาย</th><th>ผู้รับ</th><th>ลบเมื่อ / โดย</th><th>เหตุผล</th><th class="ctr"></th></tr></thead><tbody>
      ${list.map((it) => `<tr><td>${esc(it.seq || '')}</td><td><b>${esc(caseNoOf(it))}</b></td><td>${esc(it.summon_type || '')}</td><td>${esc(it.recipient || '')}</td>
        <td style="white-space:nowrap">${it.deleted_at ? esc(L.thaiDateShort(L.toIso(new Date(it.deleted_at)))) : ''}<div class="sr-muted">${esc(it.deleted_by || '')}</div></td><td>${esc(it.delete_reason || '-')}</td>
        <td class="ctr"><button class="sr-btn sm" data-irestore="${it.id}" title="กู้คืนกลับเข้ารายการจ่ายหมาย"><i class="fa-solid fa-rotate-left"></i> กู้คืน</button></td></tr>`).join('')}
      </tbody></table></div></details>`;
  }
  const signers = (kind) => ((R.boot && R.boot.signers) || []).filter((s) => s.kind === kind);
  const defaultSigner = (kind) => { const l = signers(kind); return l.find((s) => s.is_default) || l[0] || null; };
  /** ผู้จ่ายเงินตั้งต้นตามประเภทหมาย: หมายฟรี / หมายเงิน (ตั้งค่าในหน้าตั้งค่า) → ผู้จ่ายเงินค่าเริ่มต้น */
  const nameKey = (v) => String(v || '').replace(/\s+/g, '');
  const defaultPayer = (moneyType) => {
    const want = nameKey(settings()[moneyType === 'paid' ? 'payer_paid_name' : 'payer_free_name']);
    return (want && signers('payer').find((s) => nameKey(s.full_name) === want)) || defaultSigner('payer');
  };
  const freeRateFor = (it) => { const r = L.findRate((R.boot && R.boot.rates) || [], 'free', it.district, it.subdistrict, it.moo); return r ? Number(r.rate_amount) : 0; };
  const paidRateFor = (it) => { const r = L.findRate((R.boot && R.boot.rates) || [], 'paid', it.district, it.subdistrict, it.moo); return r ? Number(r.rate_amount) : 0; };

  // ---------------- การเบิกหมายฟรี (ไม่เบิก / เบิกเต็ม / เบิกครึ่ง) ----------------
  /** การเลือกที่บันทึกไว้ (รายงานเดิมที่ "เบิก" แต่ยังไม่มีข้อมูลการเลือก → ถือเป็นเบิกเต็ม) */
  const claimChoice = (it) => {
    const fc = it.free_claim || {};
    if (fc.mode) return fc;
    if (it.report && it.report_status && it.report_status !== 'none' && it.report.claim === false) return { mode: 'none', at: '' };
    // v2.11.0: ยังไม่ได้เลือก → "เบิกเต็มจำนวน" เป็นค่าพื้นฐาน แล้วให้กฎตัดสินเอง
    // (บ้านเดียวกัน: หมายแรกตามลำดับในบัญชีจ่ายหมายได้สิทธิ์ ที่เหลือไม่เบิก · หมู่บ้านเดียวกัน ≥ 2 หมาย: เบิกครึ่งหนึ่ง)
    // at = '~auto' เรียงหลังการเลือกจริง เพื่อไม่แย่งสิทธิ์บ้านเดียวกันจากหมายที่ผู้ใช้เลือกไว้
    return { mode: 'full', at: '~auto', auto: true };
  };
  /** หมายฟรีในรอบเดียวกัน (ผู้ส่งคนเดียวกัน + ช่วงวันที่บัญชีจ่ายหมายเดียวกัน) */
  /**
   * ขอบเขตการคิดเกณฑ์เบิกหมายฟรี = หมายฟรีของเจ้าของเดียวกันใน "รอบ" เดียวกัน
   * v2.11.9: รอบ = ช่วงวันที่ที่ซ้อนกัน (รวมหลายไฟล์ของรอบเดียวกัน) — เดิมเทียบช่วงวันที่ตรงกันพอดี ทำให้คิดครึ่งหมู่บ้านแยกตามไฟล์
   */
  let scopeCache = { src: null, map: null };
  const claimScope = (it) => {
    if (scopeCache.src !== R.issued) {
      const groups = new Map(); // owner → [{start,end,items}]
      R.issued.filter((x) => x.money_type !== 'paid').forEach((x) => {
        const o = x.owner || ''; if (!groups.has(o)) groups.set(o, []);
        groups.get(o).push(x);
      });
      const map = new Map();
      groups.forEach((list) => {
        const withP = list.filter((x) => x.period_start || x.period_end).sort((a, b) => String(a.period_start || a.period_end).localeCompare(String(b.period_start || b.period_end)));
        let cur = null; const rounds = [];
        withP.forEach((x) => {
          const a = x.period_start || x.period_end; const b = x.period_end || x.period_start;
          if (cur && a <= cur.end) { cur.items.push(x); if (b > cur.end) cur.end = b; } else { cur = { end: b, items: [x] }; rounds.push(cur); }
        });
        rounds.forEach((r) => r.items.forEach((x) => map.set(x.id, r.items)));
        const noP = list.filter((x) => !x.period_start && !x.period_end); noP.forEach((x) => map.set(x.id, noP));
      });
      scopeCache = { src: R.issued, map };
    }
    return scopeCache.map.get(it.id) || [it];
  };
  const claimPlan = (scope, override) => L.freeClaimPlan(scope.map((x) => ({ ...x, province: 'อุดรธานี', free_claim: override && override.id === x.id ? override.fc : claimChoice(x) })), freeRateFor);
  /** v2.20.1: แผนเบิกของหมายหลายรายการ — คำนวณครั้งเดียวต่อรอบ (เดิมคำนวณทั้งรอบใหม่ทุกแถว) ใช้ภายในการวาด/ตรวจ 1 ครั้งเท่านั้น */
  const claimPlanner = () => { const m = new Map(); return (it) => { const sc = claimScope(it); let p = m.get(sc); if (!p) { p = claimPlan(sc); m.set(sc, p); } return p.get(it.id); }; };
  const claimLabel = (x) => `ที่ ${x.seq || '-'} ${x.kind === 'T' ? x.t_no : x.black_no} (${x.recipient || ''})`;
  /**
   * เลือกการเบิกหมายฟรี แล้วปรับหมายอื่นในหมู่บ้านเดียวกันตามกฎ และบันทึก
   * คืนผลของหมายนี้ { mode, eff, amount, base } หรือ null ถ้าเลือกไม่ได้ (บ้านเดียวกันเบิกไปแล้ว)
   */
  async function setFreeClaim(it, mode, opt) {
    const scope = claimScope(it);
    const before = claimPlan(scope);
    const b = before.get(it.id);
    if (mode !== 'none' && b && b.blockedBy) {
      const h = R.issued.find((x) => x.id === b.blockedBy);
      await Swal.fire({ icon: 'warning', title: 'เบิกได้หมายเดียวต่อบ้าน', html: `หมายนี้อยู่บ้านเลขที่ หมู่ ตำบล อำเภอ จังหวัดเดียวกับ<br><b>${esc(h ? claimLabel(h) : '#' + b.blockedBy)}</b><br>ซึ่งเลือกเบิกไปแล้ว — ถ้าต้องการเบิกหมายนี้แทน ให้เปลี่ยนหมายนั้นเป็น "ไม่เบิก" ก่อน` });
      return null;
    }
    const prev = claimChoice(it);
    const fc = { mode, at: mode === 'none' ? '' : (prev.mode && prev.mode !== 'none' ? prev.at || new Date().toISOString() : new Date().toISOString()) };
    const after = claimPlan(scope, { id: it.id, fc });
    const changed = scope.filter((x) => {
      const p = after.get(x.id); const f = x.free_claim || {};
      return x.id === it.id || (f.mode || 'none') !== p.mode || (f.eff || 'none') !== p.eff || Number(f.amount || 0) !== p.amount;
    });
    const payload = changed.map((x) => { const p = after.get(x.id); return { id: x.id, mode: p.mode, eff: p.eff, amount: p.amount, base: p.base, at: p.at }; });
    await api('sr_claims_save', { items: payload });
    payload.forEach((p) => { const x = R.issued.find((y) => y.id === p.id); if (x) x.free_claim = { mode: p.mode, eff: p.eff, amount: p.amount, base: p.base, at: p.at }; });
    const mine = after.get(it.id);
    const others = changed.filter((x) => x.id !== it.id && x.free_claim && x.free_claim.mode !== 'none');
    if (!(opt && opt.silent) && others.length) {
      toast('info', mine.eff === 'half' ? `หมู่บ้านเดียวกัน ${mine.villageCount} หมาย — ปรับเป็นเบิกครึ่งหนึ่งทุกหมาย (${others.map((x) => 'ที่ ' + (x.seq || '-')).join(', ')})` : `ปรับการเบิกหมายในหมู่บ้านเดียวกันแล้ว (${others.map((x) => 'ที่ ' + (x.seq || '-')).join(', ')})`);
    }
    return mine;
  }

  // ------------------------------------------------------------------
  // ภาพส่งหมาย (จากข้อมูลที่มือถืออัปโหลดเข้าระบบ)
  // ------------------------------------------------------------------
  const sheetRows = () => { const s = appState(); return s && Array.isArray(s.allSheetRows) ? s.allSheetRows : []; };
  const caseMatch = (a, b) => {
    if (!a || !b) return false;
    // เทียบถึงปี พ.ศ. หลัง "/" เท่านั้น (ข้อความหลังปีไม่นำมาพิจารณา)
    const ka = L.caseKey(a); const kb = L.caseKey(b);
    if (ka && kb && ka === kb) return true;
    if (typeof window.matchCaseNumbers === 'function') return window.matchCaseNumbers(ka, kb);
    return false;
  };
  const timeOf = (v) => (typeof window.parseDateToTime === 'function' ? window.parseDateToTime(v) : (Date.parse(v) || 0));
  // ภาพแทนสำหรับหมายที่ไม่มีภาพถ่าย (เช่น ผู้รับเซ็นรับหมายเอง)
  const NOPHOTO_THUMB = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" rx="10" fill="#fef3c7"/><text x="80" y="52" font-size="30" text-anchor="middle">✍️</text><text x="80" y="84" font-size="13" font-family="sans-serif" text-anchor="middle" fill="#92400e">ไม่มีภาพ</text><text x="80" y="102" font-size="11" font-family="sans-serif" text-anchor="middle" fill="#92400e">เซ็นรับหมาย</text></svg>');
  const isNoPhotoId = (id) => /^nophoto-/.test(String(id || ''));
  function photoFromRow(row) {
    let id = String(row['Drive File ID'] || '').trim();
    const link = String(row['ลิงก์รูปภาพใน Google Drive'] || '');
    if (!id) { const m = link.match(/id=([a-zA-Z0-9_-]+)/) || link.match(/\/d\/([a-zA-Z0-9_-]+)/) || link.match(/[?&]f=(db-[^&]+)/); if (m) id = decodeURIComponent(m[1]); }
    const noPhoto = !id && String(row['ไม่มีภาพ (เหตุผล)'] || '').trim();
    if (!id && noPhoto && row._id) id = 'nophoto-' + row._id;
    if (!id) return null;
    if (noPhoto) {
      return {
        id, rowId: row._id || '', noPhoto: true, reason: noPhoto, caseNo: String(row['เลขคดี'] || '').trim(), loc: String(row['ที่ตั้งส่งหมาย (เต็ม)'] || ''),
        at: String(row['วัน-เวลาบันทึก'] || ''), time: timeOf(row['วัน-เวลาบันทึก']), uploader: String(row['ผู้บันทึก'] || '').toLowerCase(),
        lat: row['ละติจูด (Lat)'] || '', lng: row['ลองจิจูด (Lng)'] || '', district: row['อำเภอ'] || '', subdistrict: row['ตำบล'] || '',
        fileName: '', url: '', thumb: NOPHOTO_THUMB,
      };
    }
    return {
      id, rowId: row._id || '', caseNo: String(row['เลขคดี'] || '').trim(), loc: String(row['ที่ตั้งส่งหมาย (เต็ม)'] || ''),
      at: String(row['วัน-เวลาบันทึก'] || ''), time: timeOf(row['วัน-เวลาบันทึก']), uploader: String(row['ผู้บันทึก'] || '').toLowerCase(),
      lat: row['ละติจูด (Lat)'] || '', lng: row['ลองจิจูด (Lng)'] || '', district: row['อำเภอ'] || '', subdistrict: row['ตำบล'] || '',
      fileName: row['ชื่อไฟล์รูปภาพ'] || '',
      url: window.sltsImgUrl ? window.sltsImgUrl(id, 1600) : '', thumb: window.sltsThumbUrl ? window.sltsThumbUrl(id, 320) : '',
    };
  }
  const houseIn = (loc, it) => {
    const h = String(it.house_no || '').trim().split(' ')[0];
    if (!h) return false;
    const t = ' ' + L.toArabicDigits(loc).replace(/\s+/g, ' ') + ' ';
    return t.includes(' ' + L.toArabicDigits(h) + ' ') || t.includes(' ' + L.toArabicDigits(h) + 'ม') || t.startsWith(' ' + L.toArabicDigits(h));
  };
  // รายการภาพทั้งหมด (คำนวณครั้งเดียวต่อชุดข้อมูล — เดิมแปลงใหม่ทุกครั้งที่ถามทีละหมาย)
  let photoCache = { rows: null, n: -1, list: [] };
  function allPhotos() {
    const rows = sheetRows();
    if (photoCache.rows !== rows || photoCache.n !== rows.length) {
      photoCache = { rows, n: rows.length, list: rows.map((r) => { const p = photoFromRow(r); if (p) { p.issuedId = Number(r['รหัสหมาย (บัญชีจ่ายหมาย)'] || 0) || 0; p.recipient = String(r['ผู้รับหมาย'] || ''); p.day = p.time ? L.toIso(new Date(p.time)) : ''; } return p; }).filter(Boolean) };
      photoIdx = null;
    }
    return photoCache.list;
  }
  /**
   * v2.20.1: ดัชนีตามเลขคดี (เลข/ปี) ของภาพและหมาย — เดิมเทียบเลขคดีกับภาพทุกภาพต่อหมาย 1 รายการ ต่อการวาดหน้า 1 ครั้ง
   * กุญแจหยาบกว่า caseMatch เสมอ (ในกลุ่มเดียวกันยังตรวจด้วย caseMatch อีกครั้ง) ผลลัพธ์จึงเท่าเดิม
   */
  const bucketMemo = new Map();
  function caseBucket(v) {
    const s = String(v || '');
    let k = bucketMemo.get(s);
    if (k === undefined) {
      const ck = L.caseKey(s); const n = typeof window.normalizeCaseForMatching === 'function' ? window.normalizeCaseForMatching(ck) : ck;
      const m = String(n || '').match(/(\d+)\/(\d{4})/);
      k = m ? `${m[1]}/${m[2]}` : 'N' + n;
      if (bucketMemo.size > 50000) bucketMemo.clear();
      bucketMemo.set(s, k);
    }
    return k;
  }
  const groupBy = (list, keyOf) => { const m = new Map(); list.forEach((x) => { const k = keyOf(x); const a = m.get(k); if (a) a.push(x); else m.set(k, [x]); }); return m; };
  let photoIdx = null; // { byCase, byIssued } — ล้างเมื่อประวัติเปลี่ยน หรือผูก/ปลดภาพกับหมาย
  function photoIndex() {
    const list = allPhotos();
    if (!photoIdx) photoIdx = { byCase: groupBy(list, (p) => caseBucket(p.caseNo)), byIssued: groupBy(list.filter((p) => p.issuedId > 0), (p) => p.issuedId) };
    return photoIdx;
  }
  let issuedIdx = { src: null, n: -1, map: null };
  /** หมายในบัญชีที่เลขคดีเดียวกัน (ทุกรอบ) */
  function issuedOfCase(caseNo) {
    const src = R.issued || [];
    if (issuedIdx.src !== src || issuedIdx.n !== src.length) issuedIdx = { src, n: src.length, map: groupBy(src, (x) => caseBucket(caseOfIssued(x))) };
    return (issuedIdx.map.get(caseBucket(caseNo)) || []).filter((x) => caseMatch(caseOfIssued(x), caseNo));
  }
  const caseOfIssued = (it) => (it.kind === 'T' && it.t_no ? it.t_no : it.black_no);
  /**
   * v2.10.9: หมายที่ "ไม่ต้องมีภาพ" — ไม่เตือน/ไม่นับว่ายังไม่มีภาพ
   *  - ผู้รายงานยืนยันในแบบรายงานว่าไม่มีภาพ (no_photo_ok)
   *  - ผลการส่งหมายไม่ใช่ 3 ประเภทแรก (ปิดหมาย / รับได้ด้วยตัวเอง / ปิดประกาศ) เช่น รับหมายด้วยตนเอง, ส่งไม่ได้
   *  - ผลการส่งหมายเพิ่มเติมระบุลักษณะรับหมายแบบไม่มีภาพ / ส่งไม่ได้
   */
  const PHOTO_RESULTS = ['001', '002', '003'];
  const NOPHOTO_WORDS = /รับหมายด้วยตนเอง|รับ(?:ได้)?ด้วยต(?:น|ัว)เอง|เซ็น\S*รับ|ลงชื่อรับ|ลงลายมือชื่อรับ|รับแทน|ผู้แทน|มารับ|ส่งไม่ได้|ไม่มีภาพ|ไม่พบ|ย้าย|รื้อถอน|เสียชีวิต|ถึงแก่ความตาย|ไม่มีตัวตน|ไม่มีบ้านเลขที่/;
  function photoWaived(r) {
    if (!r) return false;
    if (r.no_photo_ok === true || r.no_photo_ok === 'true' || r.no_photo_ok === 'on') return true;
    const code = String(r.result_code || '');
    if (code && !PHOTO_RESULTS.includes(code)) return true;
    return NOPHOTO_WORDS.test(String(r.result_extra || ''));
  }
  const photoNotNeeded = (it) => Boolean(it && ((it.report && it.report_status && it.report_status !== 'none' && photoWaived(it.report)) || (fieldResultOf(it) && !fieldResultOf(it).has_photo)));
  /** v2.14.0: ผลการส่งหมายที่รายงานจากแอป (ไม่มีภาพ) */
  function fieldResultOf(it) { const fr = it && it.prefill && it.prefill.field_result; return fr && fr.code ? fr : null; }
  const FR_REASON = { unserved: 'ส่งไม่ได้', signed: 'ผู้รับเซ็นรับหมาย/มารับเอง', db: 'รายงานตามข้อมูลในระบบ', other: 'อื่น ๆ' };
  function frBadge(it) {
    const fr = fieldResultOf(it); if (!fr) return '';
    const t = `${L.resultText(fr.code) || fr.code}${fr.extra ? ' ' + fr.extra : ''}`;
    const why = fr.has_photo ? 'มีภาพ' : fr.reason_type === 'unserved' ? 'ไม่มีภาพ' : `ไม่มีภาพ: ${fr.reason || FR_REASON[fr.reason_type] || ''}`;
    const tip = `รายงานจากแอปโดย ${fr.by || '-'}${fr.at ? ' · ' + new Date(fr.at).toLocaleString('th-TH') : ''}${fr.serve_date ? ' · วันที่ส่ง ' + L.thaiDateShort(fr.serve_date) : ''}${fr.note ? ' · ' + fr.note : ''}`;
    return `<div class="sr-fr" title="${esc(tip)}"><i class="fa-solid fa-mobile-screen"></i> ${esc(t)}<span>${esc(why)}</span></div>`;
  }
  const recipKey = (v) => L.toArabicDigits(String(v || '')).replace(/\(.*?\)/g, '').replace(/[\s.]+/g, '');
  const recipSame = (a, b) => { const x = recipKey(a); const y = recipKey(b); return !x || !y || x === y; };
  /**
   * ภาพของหมายในบัญชีจ่ายหมาย (v2.10 แม่นยำขึ้น):
   *  1) ภาพที่ผูกกับหมายนี้โดยตรง (ถ่ายจากจุดในบัญชีจ่ายหมายบนมือถือ / แนบจากหน้ารายงาน)
   *  2) ภาพเลขคดีเดียวกันที่ "ยังไม่ผูก" และบ้านเลขที่ตรง
   *  3) ถ้าไม่มีบ้านตรง: ภาพเลขคดีเดียวกันที่ยังไม่ผูก และไม่ตรงบ้านของหมายอื่นในคดีเดียวกัน
   *  ไม่นำภาพที่ผูกกับหมายอื่น หรือที่ผู้ใช้ระบุว่า "ไม่ใช่ของหมายนี้" มาใช้
   */
  /**
   * ภาพเก่าที่ไม่ได้ระบุผู้รับ/ไม่ได้ผูกกับหมาย และบ้านเดียวกันมีผู้รับหลายคนในคดีเดียวกัน
   * → ระบุไม่ได้ว่าเป็นของใคร: ไม่นำมาใส่ให้อัตโนมัติ (กันรายงานทับผิดผู้รับ) — ให้ผู้ใช้เลือกเองในแบบรายงาน
   */
  /**
   * v2.20.1: ภาพที่ยังไม่ผูกกับหมาย เป็นของ "การส่งในรอบนี้" หรือไม่
   * หมายส่งได้มากกว่า 1 ครั้ง — ภาพของการส่งครั้งก่อน (ก่อนรอบจ่ายหมายนี้ / รอบอื่นใช้ไปแล้ว) ไม่นำมานับเป็นภาพหรือวันที่ส่งของรอบนี้
   */
  function photoFitsRound(p, it) {
    if (((it.report && it.report.photo_ids) || []).includes(p.id)) return true; // ผู้ใช้เลือกไว้ในรายงานแล้ว
    if (!L.photoInRound(p.day, it.period_start)) return false;
    const st = L.summonTypeKey(it.summon_type); const hs = (x) => L.toArabicDigits(`${x.house_no || ''}|${x.moo || ''}`).replace(/\s+/g, '');
    const sibs = issuedOfCase(caseOfIssued(it)).filter((x) => x.id !== it.id && x.period_start !== it.period_start && x.owner === it.owner
      && recipKey(x.recipient) === recipKey(it.recipient) && hs(x) === hs(it) && L.summonTypeKey(x.summon_type) === st);
    return !L.photoOfOtherRound(p.id, p.day, it, sibs);
  }
  function isAmbiguousFor(p, it) {
    if (p.issuedId || p.recipient) return false;
    const sib = issuedOfCase(caseOfIssued(it)).filter((x) => x.id !== it.id && recipKey(x.recipient) !== recipKey(it.recipient));
    return sib.some((x) => houseIn(p.loc, x) || (!x.house_no && !it.house_no));
  }
  function photosForIssued(it, opt) {
    const ix = photoIndex();
    const linked = ix.byIssued.get(it.id) || [];
    const same = (ix.byCase.get(caseBucket(caseOfIssued(it))) || []).filter((p) => !p.issuedId || (p.issuedId < 0 && p.issuedId !== -it.id))
      .filter((p) => caseMatch(p.caseNo, caseOfIssued(it)))
      .filter((p) => recipSame(p.recipient, it.recipient)); // v2.10.5: ภาพที่ระบุผู้รับคนอื่น = คนละหมาย
    const cand = same.filter((p) => photoFitsRound(p, it));
    let pick = cand.filter((p) => houseIn(p.loc, it) || (p.recipient && recipKey(p.recipient) === recipKey(it.recipient)));
    if (!pick.length && cand.length) {
      const sib = issuedOfCase(caseOfIssued(it)).filter((x) => x.id !== it.id);
      pick = cand.filter((p) => !sib.some((x) => houseIn(p.loc, x)));
    }
    const amb = pick.filter((p) => isAmbiguousFor(p, it));
    if (amb.length) pick = pick.filter((p) => !amb.includes(p));
    const out = linked.concat(pick).sort((a, b) => b.time - a.time);
    if (opt && opt.withAmbiguous) {
      amb.forEach((p) => out.push(Object.assign({}, p, { ambiguous: true })));
      // ภาพของการส่งครั้งก่อน: ไม่เลือกให้อัตโนมัติ แต่ยังเลือกเองได้ในแบบรายงาน
      same.filter((p) => !p.noPhoto && !cand.includes(p) && houseIn(p.loc, it)).sort((a, b) => b.time - a.time).slice(0, 6).forEach((p) => out.push(Object.assign({}, p, { prior: true })));
    }
    const seen = new Set();
    return out.filter((p) => (seen.has(p.id) ? false : seen.add(p.id)));
  }
  function issuedForPhoto(p) {
    if (p.issuedId > 0) { const x = R.issued.find((it) => it.id === p.issuedId); if (x) return [x]; }
    const list = issuedOfCase(p.caseNo).filter((it) => (p.issuedId >= 0 || it.id !== -p.issuedId) && recipSame(p.recipient, it.recipient) && photoFitsRound(p, it));
    const exact = list.filter((it) => houseIn(p.loc, it));
    return exact.length ? exact : list;
  }

  /** ดึงไฟล์ภาพเป็น bytes + ขนาด (ลองโหลดตรงก่อน ไม่ได้ค่อยผ่านเซิร์ฟเวอร์) */
  async function photoBytes(id) {
    if (isNoPhotoId(id)) return null; // หมายที่ไม่มีภาพถ่าย — ไม่มีไฟล์แนบ
    let blob = null;
    try {
      const r = await (SLTS.nativeFetch || fetch)(window.sltsImgUrl(id, 1600), { mode: 'cors', cache: 'force-cache' });
      if (r.ok) { const b = await r.blob(); if (/^image\//.test(b.type) && b.size > 1000) blob = b; }
    } catch (_) { /* CORS — ใช้ทางสำรอง */ }
    if (!blob) {
      const j = await api('sr_photo', { file_id: id, size: 1600 });
      const bin = atob(j.base64); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      blob = new Blob([arr], { type: j.mime || 'image/jpeg' });
    }
    return normalizeImage(blob);
  }
  /** แปลงภาพเป็น JPEG/PNG ที่ Word รองรับ + หาขนาดภาพ */
  async function normalizeImage(blob) {
    const bmp = await createImageBitmap(blob).catch(() => null);
    if (!bmp) throw new Error('ไฟล์ภาพไม่รองรับ (ใช้ได้เฉพาะ JPG/PNG)');
    const okType = /image\/(jpeg|png)/.test(blob.type);
    let out = blob;
    if (!okType || bmp.width > 2600 || bmp.height > 2600) {
      const scale = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      return { bytes: new Uint8Array(await out.arrayBuffer()), width: c.width, height: c.height, ext: 'jpeg' };
    }
    return { bytes: new Uint8Array(await out.arrayBuffer()), width: bmp.width, height: bmp.height, ext: /png/.test(blob.type) ? 'png' : 'jpeg' };
  }

  // ------------------------------------------------------------------
  // ผนวกเข้ากับเมนูหลักของ SLTS
  // ------------------------------------------------------------------
  function syncTabVisibility() {
    const show = Boolean(currentUser()) && isPc();
    const btn = document.getElementById('tabBtnReport');
    const cbtn = document.getElementById('compactTabBtnReport');
    if (btn) btn.classList.toggle('hidden', !show);
    if (cbtn) { cbtn.classList.toggle('hidden', !show); cbtn.classList.toggle('flex', show); }
    // v2.11.6: โซนจ่ายหมาย / อัตราค่านำหมาย = ทุกคน (แก้ไข/นำเข้าอัตรา เฉพาะผู้ดูแลระบบ) · ผู้ลงนามและตั้งค่า = ผู้ดูแลระบบเท่านั้น
    const adm = show && isAdmin();
    [['tabBtnZones', 'compactTabBtnZones', show], ['tabBtnSrSettings', 'compactTabBtnSrSettings', adm], ['tabBtnRates', 'compactTabBtnRates', show]].forEach(([a, b, on]) => {
      const x = document.getElementById(a); if (x) x.classList.toggle('hidden', !on);
      const y = document.getElementById(b); if (y) { y.classList.toggle('hidden', !on); y.classList.toggle('flex', on); }
    });
  }
  const SUB_BTN = { zones: 'tabBtnZones', settings: 'tabBtnSrSettings', rates: 'tabBtnRates' };
  const SUB_LABEL = { zones: 'โซนจ่ายหมาย', settings: 'ผู้ลงนามและตั้งค่า', rates: 'อัตราค่านำหมาย' };
  function hookNavigation() {
    const orig = window.switchTab;
    if (typeof orig !== 'function' || orig.__srHooked) return;
    const wrapped = function (tabName) {
      const pane = document.getElementById('tabContentReport');
      // โหมด PC: เมนู "รายงานหมาย" (เดิม "รายการส่งหมายรอบนี้") → หน้ารายงานหมายแบบทีละขั้นตอน
      let viaRouteBtn = false;
      if (tabName === 'route_batch' && !FL.legacy && isPc() && currentUser()) { tabName = 'report'; R.sub = 'flow'; viaRouteBtn = true; }
      else if (tabName === 'report' && R.sub === 'flow') viaRouteBtn = true;
      if (tabName !== 'report') {
        if (pane) { pane.classList.add('hidden'); pane.classList.remove('active'); }
        const b = document.getElementById('tabBtnReport'); if (b) b.classList.remove('active');
        return orig.apply(this, arguments);
      }
      if (!currentUser()) {
        Swal.fire({ icon: 'warning', title: 'จำเป็นต้องเข้าสู่ระบบ', text: 'ระบบรายงานผลหมายสำหรับเจ้าหน้าที่ที่เข้าสู่ระบบแล้วเท่านั้น', confirmButtonText: 'เข้าสู่ระบบ', showCancelButton: true, cancelButtonText: 'ยกเลิก' })
          .then((r) => { if (r.isConfirmed && typeof window.openLoginModal === 'function') window.openLoginModal(); });
        return;
      }
      $$('.tab-nav-btn').forEach((b) => b.classList.remove('active'));
      $$('.tab-pane').forEach((p) => { p.classList.add('hidden'); p.classList.remove('active'); });
      if (typeof window.closeCameraModal === 'function') { try { window.closeCameraModal(); } catch (_) {} }
      if (typeof window.stopRouteBatchRealtimePoller === 'function') { try { window.stopRouteBatchRealtimePoller(); } catch (_) {} }
      const b = document.getElementById(viaRouteBtn ? 'tabBtnRouteBatch' : (SUB_BTN[R.sub] || 'tabBtnReport')); if (b) b.classList.add('active');
      const lbl = document.getElementById('compactNavActiveLabel'); if (lbl) lbl.textContent = viaRouteBtn ? 'รายงานหมาย' : (SUB_LABEL[R.sub] || 'ข้อมูลรายงานผลหมาย');
      const ic = document.getElementById('compactNavActiveIcon'); if (ic) ic.innerHTML = '<i class="fa-solid fa-file-signature"></i>';
      if (pane) { pane.classList.remove('hidden'); pane.classList.add('active'); }
      openReportTab();
    };
    wrapped.__srHooked = true;
    window.switchTab = wrapped;
  }

  // ------------------------------------------------------------------
  // แท็บ "รายงานผลหมาย"
  // ------------------------------------------------------------------
  async function openReportTab() {
    const pane = document.getElementById('tabContentReport');
    if (!pane) return;
    if (!pane.dataset.ready) {
      pane.innerHTML = `<div class="sr-wrap">
        <div class="sr-hero">
          <div><div class="sr-kicker">ศาลจังหวัดอุดรธานี · งานเจ้าพนักงานศาล</div>
            <h2 class="sr-title">ระบบรายงานผลการส่งหมาย</h2>
            <div class="sr-sub">รายงานหมาย · ประวัติรายงานหมาย · บันทึกข้อความขออนุมัติเบิก / ใบสำคัญรับเงิน</div></div>
          <div class="sr-stats" id="srStats"></div>
        </div>
        <div class="sr-tabs" id="srTabs">
          <button class="sr-tab" data-sub="flow"><i class="fa-solid fa-list-ol"></i> รายงานหมาย</button>
          <button class="sr-tab" data-sub="issued"><i class="fa-solid fa-clock-rotate-left"></i> ประวัติรายงานหมาย</button>
          <button class="sr-tab" data-sub="memos"><i class="fa-solid fa-file-invoice"></i> บันทึกข้อความ / ใบสำคัญรับเงิน</button>
          <button class="sr-tab" data-sub="zones"><i class="fa-solid fa-map-location-dot"></i> โซนจ่ายหมาย</button>
          <button class="sr-tab" data-sub="settings" data-admin="1"><i class="fa-solid fa-user-pen"></i> ผู้ลงนามและตั้งค่า</button>
          <button class="sr-tab" data-sub="rates"><i class="fa-solid fa-table"></i> อัตราค่านำหมาย</button>
        </div>
        <div id="srBody"><div class="sr-empty"><i class="fa-solid fa-spinner fa-spin"></i> กำลังโหลดข้อมูล...</div></div>
      </div>`;
      pane.dataset.ready = '1';
      $('#srTabs', pane).addEventListener('click', (e) => { const t = e.target.closest('.sr-tab'); if (t) { R.sub = t.dataset.sub; renderSub(); } });
    }
    try {
      await ensureBoot(true);
      if (!R.loadedIssued || R.sub === 'issued' || R.sub === 'issued_table' || R.sub === 'flow') await loadIssued();
      renderSub();
      refreshStats();
      if (!sheetRows().length) ensureSheetRows().then(() => { if (R.sub === 'issued' && $('#srRows')) fillIssuedRows(); });
      else setTimeout(() => liveCheck(true), 300); // ภาพจากมือถือที่เพิ่งส่งเข้ามา (ข้อมูลในเครื่องอาจเก่าได้ถึงหลายนาที)
    } catch (e) {
      $('#srBody').innerHTML = `<div class="sr-card"><div class="sr-empty"><i class="fa-solid fa-triangle-exclamation"></i> โหลดข้อมูลไม่สำเร็จ: ${esc(e.message)}<br><button class="sr-btn primary" style="margin-top:10px" id="srRetry">ลองใหม่</button></div></div>`;
      const b = $('#srRetry'); if (b) b.onclick = openReportTab;
    }
  }
  async function refreshStats() {
    try {
      const { summary: s } = await api('sr_dashboard', {});
      const el = $('#srStats'); if (!el) return;
      el.innerHTML = [
        ['หมายทั้งหมด', s.total], ['รายงานแล้ว', `${s.reported}/${s.total}`], ['หมายเงิน', s.paid], ['หมายฟรี', s.free], ['หมาย ต.', s.t_count],
      ].map(([k, v]) => `<div class="sr-stat"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('');
    } catch (_) { /* ไม่สำคัญ */ }
  }
  function renderSub() {
    // v2.11.0: ผู้ลงนามและตั้งค่า / อัตราค่านำหมาย เฉพาะผู้ดูแลระบบ
    if (R.sub === 'settings' && !isAdmin()) R.sub = 'flow';
    $$('#srTabs .sr-tab').forEach((t) => { t.classList.toggle('active', t.dataset.sub === R.sub); if (t.dataset.admin) t.hidden = !isAdmin(); });
    const pane = document.getElementById('tabContentReport');
    if (pane) pane.classList.toggle('sr-flow-mode', R.sub === 'flow');
    if (pane && !pane.classList.contains('hidden')) {
      const rb = document.getElementById('tabBtnRouteBatch'); const rp = document.getElementById('tabBtnReport');
      if (rb) rb.classList.toggle('active', R.sub === 'flow'); if (rp) rp.classList.toggle('active', R.sub !== 'flow' && !SUB_BTN[R.sub]);
      Object.entries(SUB_BTN).forEach(([k, id]) => { const x = document.getElementById(id); if (x) x.classList.toggle('active', R.sub === k); });
      const lbl = document.getElementById('compactNavActiveLabel'); if (lbl) lbl.textContent = R.sub === 'flow' ? 'รายงานหมาย' : (SUB_LABEL[R.sub] || 'ข้อมูลรายงานผลหมาย');
    }
    if (window.SltsSidebar) window.SltsSidebar.sync();
    const body = $('#srBody'); if (!body) return;
    if (R.sub === 'flow') return renderFlow(body);
    if (R.sub === 'zones') return renderZones(body);
    if (R.sub === 'issued') return renderHistory(body);
    if (R.sub === 'issued_table') return renderIssued(body);
    if (R.sub === 'memos') return renderMemos(body);
    if (R.sub === 'rates') return renderRates(body);
    return renderSettings(body);
  }

  // ---------------- 1) บัญชีจ่ายหมาย ----------------
  function filteredIssued() {
    const q = R.f.q.trim().toLowerCase();
    return R.issued.filter((it) => {
      if (R.f.batch && String(it.batch_id) !== R.f.batch) return false;
      if (R.f.status && (R.f.status === 'none' ? it.report_status !== 'none' : it.report_status === 'none')) return false;
      if (R.f.kind && it.kind !== R.f.kind) return false;
      if (R.f.money && it.money_type !== R.f.money) return false;
      if (q) {
        const hay = [it.t_no, it.black_no, it.red_no, it.recipient, it.summon_type, it.subdistrict, it.district, it.address_raw, it.plaintiff, it.defendant].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }
  // ------------------------------------------------------------------
  // v2.11.0: ประวัติรายงานหมาย — รายการรอบการรายงานหมาย (ช่วงวันที่ตามบัญชีจ่ายหมาย)
  //          กดดูแล้วแสดงรายงานหมายเรียงตามลำดับในบัญชีจ่ายหมาย (Excel) ที่นำเข้า
  // ------------------------------------------------------------------
  async function renderHistory(body) {
    { try { R.memos = (await api('sr_memo_list', {})).memos; } catch (_) { R.memos = []; } }
    const periods = issuedPeriods();
    const sel = R.histKey ? periodByKey(periods, R.histKey) : null;
    const groups = zoneGroups();
    const zoneLabel = (items) => {
      const cnt = new Map();
      items.forEach((it) => { const z = L.zoneFor(groups, zoneInfoOf(it)); if (z) cnt.set(z.label, (cnt.get(z.label) || 0) + 1); });
      return [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 2).join(' · ');
    };
    const memosOf = (p) => (R.memos || []).filter((m) => m.period_start && m.period_end && m.period_start <= p.end && m.period_end >= p.start);
    const statOf = (p) => {
      const n = p.items.length; const rep = p.items.filter((it) => it.report_status && it.report_status !== 'none').length;
      const paid = p.items.filter((it) => it.money_type === 'paid'); const free = p.items.filter((it) => it.money_type !== 'paid');
      const ms = memosOf(p);
      return { n, rep, paid: paid.length, paidSum: paid.reduce((a, it) => a + (Number((it.report || {}).amount || it.price) || 0), 0), free: free.length,
        memoPaid: ms.some((m) => m.report_type === 'paid'), memoFree: ms.some((m) => m.report_type !== 'paid') };
    };
    const head = `<div class="sr-toolbar"><h3 style="margin:0"><i class="fa-solid fa-clock-rotate-left"></i> ประวัติรายงานหมาย</h3><span class="grow"></span>
      ${isAdmin() ? `<label class="sr-muted"><input type="checkbox" id="hsAll" ${FL.all ? 'checked' : ''}> รายการของผู้ใช้ทุกคน</label>` : ''}
      <button class="sr-btn sm" data-hs="table" title="ตารางรายการจ่ายหมายทั้งหมด — เพิ่มหมายเอง / ลบ / ส่งออก Excel"><i class="fa-solid fa-table-list"></i> ตารางรายการทั้งหมด</button></div>
      <div class="sr-muted" style="margin-top:4px">รอบการรายงานหมาย = ช่วงวันที่ในบัญชีจ่ายหมาย (Excel) ที่นำเข้า · ${(() => { const rr = rosterOf(activePreset()); return L.cycleDays(rr) === 7 ? 'รอบละ 1 สัปดาห์ รายงานผลในสัปดาห์ถัดไป' : 'รอบละ 2 สัปดาห์ รายงานผลในสัปดาห์ที่ 3'; })()}</div>`;
    if (!sel) {
      const rows = periods.map((p) => {
        const st = statOf(p); const pct = st.n ? Math.round((st.rep / st.n) * 100) : 0;
        return `<tr class="sr-hs-row" data-hs-key="${esc(p.key)}" tabindex="0">
          <td><b>${esc(L.thaiDateText(p.start))}</b> – <b>${esc(L.thaiDateText(p.end))}</b><div class="sr-muted">${esc(zoneLabel(p.items) || '-')}</div></td>
          <td class="num">${st.n}</td>
          <td style="min-width:150px"><div class="sr-progress"><div style="width:${pct}%"></div></div><span class="sr-muted">${st.rep}/${st.n} รายงานแล้ว</span></td>
          <td class="num">${st.paid}<div class="sr-muted">${L.money2(st.paidSum)} บาท</div></td><td class="num">${st.free}</td>
          <td>${st.paid ? `<span class="sr-chip ${st.memoPaid ? 'ok' : ''}">หมายเงิน ${st.memoPaid ? '✓' : '—'}</span> ` : ''}${st.free ? `<span class="sr-chip ${st.memoFree ? 'ok' : ''}">หมายฟรี ${st.memoFree ? '✓' : '—'}</span>` : ''}</td>
          <td class="ctr"><i class="fa-solid fa-chevron-right"></i></td></tr>`;
      }).join('');
      body.innerHTML = `<div class="sr-card">${head}
        <div class="sr-scroll" style="margin-top:12px"><table class="sr-table sr-hs"><thead><tr><th>รอบการรายงานหมาย</th><th class="num">หมาย</th><th>รายงานแล้ว</th><th class="num">หมายเงิน</th><th class="num">หมายฟรี</th><th>บันทึกข้อความ</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7"><div class="sr-empty">ยังไม่มีรอบการรายงานหมาย — นำเข้าบัญชีจ่ายหมาย (Excel) ในหน้ารายงานหมาย</div></td></tr>'}</tbody></table></div></div>`;
    } else {
      const items = sel.items.slice().sort(issuedOrder);
      const st = statOf(sel);
      const rc = (it) => { const r = it.report || {}; return it.money_type === 'paid' ? (r.rcpt_book || r.rcpt_no ? `${esc(r.rcpt_book || '')}/${esc(r.rcpt_no || '')}` : '<span class="sr-chip warn">ยังไม่มี</span>') : ''; };
      const tr = items.map((it, i) => { const r = it.report || {}; const rep = it.report_status && it.report_status !== 'none';
        return `<tr><td>${esc(it.seq || i + 1)}</td><td><b>${esc(caseNoOf(it))}</b>${it.kind === 'T' ? ' <span class="sr-chip">หมาย ต.</span>' : ''}</td><td>${esc(it.summon_type)}</td><td>${esc(it.recipient)}</td>
          <td>${esc(issuedAddr(it))}</td><td>${rep ? esc(L.resultText(r.result_code) || '') : '<span class="sr-chip">ยังไม่รายงาน</span>'}</td>
          <td style="white-space:nowrap">${esc(r.serve_date ? L.thaiDateShort(r.serve_date) : '')}</td>
          <td>${it.money_type === 'paid' ? `หมายเงิน ${L.money2(r.amount || it.price)}<div class="sr-muted">${rc(it)}</div>` : 'หมายฟรี'}</td>
          <td class="ctr" style="white-space:nowrap"><button class="sr-btn sm sr-ico" data-hs-iedit="${it.id}" title="แก้ไขข้อมูลหมาย (เลขคดี / ผู้รับ / ที่อยู่)"><i class="fa-solid fa-pencil"></i></button> <button class="sr-btn sm sr-ico danger" data-hs-idel="${it.id}" title="ลบออกจากรายการจ่ายหมาย (เก็บประวัติ กู้คืนได้)"><i class="fa-solid fa-trash"></i></button> <button class="sr-btn sm sr-ico" data-hs-rep="${it.id}" title="${rep ? 'แก้ไขรายงาน' : 'รายงานหมาย'}"><i class="fa-solid ${rep ? 'fa-pen-to-square' : 'fa-file-pen'}"></i></button>${rep ? ` <button class="sr-btn sm sr-ico" data-hs-word="${it.id}" title="ดาวน์โหลด Word"><i class="fa-solid fa-file-word"></i></button>` : ''}</td></tr>`; }).join('');
      body.innerHTML = `<div class="sr-card">${head}
        <div class="sr-toolbar" style="margin-top:12px"><button class="sr-btn sm" data-hs="back"><i class="fa-solid fa-chevron-left"></i> รอบทั้งหมด</button>
          <b>รอบ ${esc(L.thaiDateText(sel.start))} – ${esc(L.thaiDateText(sel.end))}</b><span class="sr-muted">· ${st.n} หมาย · รายงานแล้ว ${st.rep} · หมายเงิน ${st.paid} (${L.money2(st.paidSum)} บาท) · หมายฟรี ${st.free}</span><span class="grow"></span>
          <button class="sr-btn primary sm" data-hs="open"><i class="fa-solid fa-list-ol"></i> เปิดในหน้ารายงานหมาย</button>
          <button class="sr-btn sm" data-hs="memos"><i class="fa-solid fa-file-invoice"></i> บันทึกข้อความ</button></div>
        <div class="sr-scroll" style="margin-top:10px"><table class="sr-table"><thead><tr><th>ที่</th><th>เลขคดี</th><th>หมาย</th><th>ผู้รับ</th><th>ที่อยู่</th><th>ผลการส่งหมาย</th><th>วันที่ส่ง</th><th>เงิน / ใบเสร็จ</th><th class="ctr"></th></tr></thead><tbody>${tr}</tbody></table></div>
        ${deletedHtml(deletedInRound(sel.start, sel.end))}</div>`;
    }
    const all = $('#hsAll', body); if (all) all.onchange = async () => { FL.all = all.checked; await loadIssued().catch(() => {}); renderHistory(body); };
    body.onclick = async (e) => {
      const row = e.target.closest('[data-hs-key]'); if (row) { R.histKey = row.dataset.hsKey; return renderHistory(body); }
      const a = e.target.closest('[data-hs],[data-hs-rep],[data-hs-word],[data-hs-iedit],[data-hs-idel],[data-irestore]'); if (!a) return;
      if (a.dataset.hsIdel) { const it = R.issued.find((x) => x.id === Number(a.dataset.hsIdel)); return it ? deleteIssuedItems([it], () => renderHistory(body)) : null; }
      if (a.dataset.irestore) return restoreIssuedItems([Number(a.dataset.irestore)], () => renderHistory(body));
      if (a.dataset.hsIedit) { const it = R.issued.find((x) => x.id === Number(a.dataset.hsIedit)); return it ? openIssuedEditor(it) : null; }
      if (a.dataset.hsRep) return openReportForm(Number(a.dataset.hsRep));
      if (a.dataset.hsWord) return quickWord(Number(a.dataset.hsWord));
      const k = a.dataset.hs;
      if (k === 'back') { R.histKey = ''; return renderHistory(body); }
      if (k === 'table') { R.sub = 'issued_table'; return renderSub(); }
      if (k === 'open') { FL.periodKey = sel.key; FL.viewZone = ''; R.sub = 'flow'; return window.switchTab('report'); }
      if (k === 'memos') { R.sub = 'memos'; return renderSub(); }
    };
    body.onkeydown = (e) => { const row = e.target.closest && e.target.closest('[data-hs-key]'); if (row && e.key === 'Enter') { R.histKey = row.dataset.hsKey; renderHistory(body); } };
  }

  function renderIssued(body) {
    const batches = R.batches.map((b) => `<option value="${b.id}" ${R.f.batch === String(b.id) ? 'selected' : ''}>${esc(L.thaiDateShort(b.period_start))} – ${esc(L.thaiDateShort(b.period_end))} (${b.item_count} รายการ)</option>`).join('');
    body.innerHTML = `
      <div class="sr-card">
        <div class="sr-toolbar">
          <button class="sr-btn primary" id="srImport"><i class="fa-solid fa-file-excel"></i> นำเข้าไฟล์ Excel บัญชีจ่ายหมาย / ใบเสร็จ</button>
          <button class="sr-btn" id="srImportRc" title="ไฟล์ PDF รวมใบเสร็จ หรือภาพใบเสร็จรายคดี"><i class="fa-solid fa-receipt"></i> นำเข้าใบเสร็จ (PDF/ภาพ)</button>
          <button class="sr-btn" id="srAddManual"><i class="fa-solid fa-plus"></i> เพิ่มหมายเอง</button>
          <span class="grow"></span>
          <button class="sr-btn" id="srZip" disabled><i class="fa-solid fa-file-zipper"></i> ดาวน์โหลด Word ที่เลือก (แยก / รวมไฟล์)</button>
          <button class="sr-btn" id="srExport"><i class="fa-solid fa-file-arrow-down"></i> ส่งออก Excel</button>
          <button class="sr-btn danger" id="srDelSel" disabled><i class="fa-solid fa-trash"></i> ลบที่เลือก</button>
        </div>
        <div class="sr-info" style="margin-top:10px"><i class="fa-solid fa-circle-info"></i>
          การรายงานหมายทุกครั้งต้องอ้างอิง<b>บัญชีจ่ายหมาย (ไฟล์ Excel "บัญชีจ่ายหมาย พนักงานศาลนี้ส่ง")</b> — นำเข้าไฟล์ใหม่ทุกรอบ ระบบจะอัปเดตรายการเดิมโดยไม่ลบรายงานที่กรอกไว้ · ไฟล์บัญชีใบเสร็จ (accexpense) ใช้เติมเลขใบเสร็จของหมายเงินอัตโนมัติ</div>
        <div class="sr-toolbar" style="margin-top:12px">
          <input class="sr-input" id="srQ" placeholder="ค้นหา เลข ต./เลขคดี/ผู้รับ/ตำบล" value="${esc(R.f.q)}" style="width:260px">
          <select class="sr-select" id="srBatch"><option value="">ทุกรอบที่นำเข้า</option>${batches}</select>
          <select class="sr-select" id="srKind"><option value="">หมาย ต. และหมายศาล</option><option value="T" ${R.f.kind === 'T' ? 'selected' : ''}>หมายต่างจังหวัด (ต.)</option><option value="LOCAL" ${R.f.kind === 'LOCAL' ? 'selected' : ''}>หมายศาล</option></select>
          <select class="sr-select" id="srMoney"><option value="">หมายเงินและหมายฟรี</option><option value="paid" ${R.f.money === 'paid' ? 'selected' : ''}>หมายเงิน</option><option value="free" ${R.f.money === 'free' ? 'selected' : ''}>หมายฟรี</option></select>
          <select class="sr-select" id="srStatus"><option value="">ทุกสถานะ</option><option value="none" ${R.f.status === 'none' ? 'selected' : ''}>ยังไม่รายงาน</option><option value="done" ${R.f.status === 'done' ? 'selected' : ''}>รายงานแล้ว</option></select>
          <span class="sr-muted" id="srCount"></span>
        </div>
        <div class="sr-scroll" style="margin-top:10px"><table class="sr-table">
          <thead><tr><th class="ctr"><input type="checkbox" id="srAll"></th><th>ที่</th><th>เลขหมาย / คดี</th><th>หมายอะไร / ส่งถึง</th><th>ที่อยู่</th><th>ประเภท</th><th class="num">ราคา / เบิก</th><th>ภาพ</th><th>สถานะ</th><th class="ctr">จัดการ</th></tr></thead>
          <tbody id="srRows"></tbody></table></div>
      </div>`;
    const rerender = () => fillIssuedRows();
    $('#srQ').oninput = (e) => { R.f.q = e.target.value; rerender(); };
    $('#srBatch').onchange = (e) => { R.f.batch = e.target.value; rerender(); };
    $('#srKind').onchange = (e) => { R.f.kind = e.target.value; rerender(); };
    $('#srMoney').onchange = (e) => { R.f.money = e.target.value; rerender(); };
    $('#srStatus').onchange = (e) => { R.f.status = e.target.value; rerender(); };
    $('#srImport').onclick = importExcelFlow;
    if ($('#srImportRc')) $('#srImportRc').onclick = () => importReceiptsFlow(filteredIssued());
    $('#srAddManual').onclick = () => openIssuedEditor(null);
    $('#srExport').onclick = async () => { const wb = E.issuedWorkbook(filteredIssued()); downloadBlob(await wb.toBlob(), `บัญชีจ่ายหมาย_${L.todayIso()}.xlsx`); };
    $('#srZip').onclick = () => bulkWord(Array.from(R.sel));
    $('#srDelSel').onclick = deleteSelected;
    $('#srAll').onchange = (e) => { filteredIssued().forEach((it) => (e.target.checked ? R.sel.add(it.id) : R.sel.delete(it.id))); fillIssuedRows(); };
    $('#srRows').addEventListener('click', onIssuedRowClick);
    $('#srRows').addEventListener('change', (e) => {
      if (e.target.matches('input[data-sel]')) { const id = Number(e.target.dataset.sel); e.target.checked ? R.sel.add(id) : R.sel.delete(id); syncSelButtons(); }
    });
    fillIssuedRows();
  }
  function syncSelButtons() {
    const n = R.sel.size;
    const z = $('#srZip'); if (z) { z.disabled = !n; z.innerHTML = `<i class="fa-solid fa-file-zipper"></i> ดาวน์โหลด Word ที่เลือก${n ? ` (${n})` : ''} (.zip)`; }
    const d = $('#srDelSel'); if (d) d.disabled = !n;
  }
  function fillIssuedRows() {
    const tb = $('#srRows'); if (!tb) return;
    const list = filteredIssued();
    $('#srCount').textContent = `แสดง ${list.length} จาก ${R.issued.length} รายการ`;
    if (!R.issued.length) {
      tb.innerHTML = `<tr><td colspan="10"><div class="sr-empty"><i class="fa-solid fa-file-excel" style="font-size:28px;color:#94a3b8"></i><br>ยังไม่มีบัญชีจ่ายหมาย — กด <b>"นำเข้าไฟล์ Excel"</b> แล้วเลือกไฟล์ litigant_rpt_issued_sendbyofficer.xls จากระบบงานศาล</div></td></tr>`;
      syncSelButtons(); return;
    }
    const planOf = claimPlanner();
    tb.innerHTML = list.map((it) => {
      const photos = photosForIssued(it);
      const rate = it.money_type === 'paid' ? `${L.money2(it.price)}` : (() => { // v2.17.5: สถานะการเบิกจากกฎเดียวกับ Word/บันทึกขอเบิก (บ้านเดียวกัน/หมู่บ้านเดียวกัน)
        const fr = freeRateFor(it); const p = planOf(it) || {};
        if (p.blockedBy) return '<span class="sr-muted" title="บ้านเดียวกับหมายอื่นที่เบิกแล้ว">ไม่เบิก (บ้านซ้ำ)</span>';
        if (p.mode === 'none') return '<span class="sr-muted">ไม่เบิก</span>';
        return fr ? `<span class="sr-muted">เบิก${p.eff === 'half' ? 'ครึ่ง' : ''}</span> ${L.money2(p.amount || fr)}` : '<span class="sr-chip red">ไม่พบอัตรา</span>'; })();
      const st = it.report_status === 'printed' ? '<span class="sr-chip ok">พิมพ์แล้ว</span>' : it.report_status === 'saved' ? '<span class="sr-chip warn">บันทึกแล้ว</span>' : '<span class="sr-chip">ยังไม่รายงาน</span>';
      const no = it.kind === 'T' ? `<b>${esc(it.t_no)}</b><div class="sr-muted">${esc(it.black_no)}</div>` : `<b>${esc(it.black_no)}</b>${it.red_no ? `<div class="sr-muted">แดง ${esc(it.red_no)}</div>` : ''}`;
      const thumb = photos[0] ? `<img class="sr-thumb" src="${esc(photos[0].thumb)}" data-view="${esc(photos[0].id)}" referrerpolicy="no-referrer" loading="lazy" alt="">${photos.length > 1 ? `<div class="sr-muted">+${photos.length - 1}</div>` : ''}` : '<span class="sr-muted">-</span>';
      return `<tr>
        <td class="ctr"><input type="checkbox" data-sel="${it.id}" ${R.sel.has(it.id) ? 'checked' : ''}></td>
        <td>${it.seq || ''}</td><td>${no}</td>
        <td>${esc(it.summon_type)}<div class="sr-muted">${esc(it.recipient)}</div></td>
        <td>${esc(it.address_raw || [it.house_no, it.moo && 'ม.' + it.moo].filter(Boolean).join(' '))}<div class="sr-muted">ต.${esc(it.subdistrict)} อ.${esc(it.district)}</div></td>
        <td><span class="sr-chip ${it.kind === 'T' ? 't' : ''}">${it.kind === 'T' ? 'หมาย ต.' : 'หมายศาล'}</span><br><span class="sr-chip ${it.money_type === 'paid' ? 'paid' : ''}" style="margin-top:3px">${it.money_type === 'paid' ? 'หมายเงิน' : 'หมายฟรี'}</span></td>
        <td class="num">${rate}${it.receipt_ref ? `<div class="sr-muted">${esc(it.receipt_ref)}</div>` : ''}</td>
        <td>${thumb}</td><td>${st}${frBadge(it)}</td>
        <td class="ctr" style="white-space:nowrap"><button class="sr-btn primary sm" data-report="${it.id}"><i class="fa-solid fa-file-pen"></i> รายงานหมาย</button>
          ${it.report_status !== 'none' ? `<button class="sr-btn sm" data-word="${it.id}" title="ดาวน์โหลด Word"><i class="fa-solid fa-file-word"></i></button>` : ''}
          <button class="sr-btn sm" data-edit="${it.id}" title="แก้ไขข้อมูลหมาย"><i class="fa-solid fa-pen"></i></button></td></tr>`;
    }).join('') || '<tr><td colspan="10"><div class="sr-empty">ไม่พบรายการตามเงื่อนไข</div></td></tr>';
    syncSelButtons();
  }
  function onIssuedRowClick(e) {
    const t = e.target.closest('[data-report],[data-word],[data-edit],[data-view]');
    if (!t) return;
    if (t.dataset.report) openReportForm(Number(t.dataset.report));
    else if (t.dataset.word) quickWord(Number(t.dataset.word));
    else if (t.dataset.edit) openIssuedEditor(R.issued.find((x) => x.id === Number(t.dataset.edit)));
    else if (t.dataset.view) viewPhoto(t.dataset.view);
  }
  function viewPhoto(id) {
    const p = allPhotos().find((x) => x && x.id === id);
    if (p && p.noPhoto) return Swal.fire({ icon: 'info', title: 'ไม่มีภาพถ่าย', html: `<b>${esc(p.caseNo)}</b><br>${esc(p.reason)}<br><span class="sr-muted">${esc(p.loc)} · ${esc(p.at)}</span>` });
    const m = p && R.issued && R.issued.length ? issuedForPhoto(p) : [];
    if (p && typeof window.viewPhotoModal === 'function') window.viewPhotoModal(p.url, p.caseNo, m.length === 1 ? photoPlaceText(p, m[0]) : p.loc, p.at, p.lat, p.lng);
    else window.open(window.sltsImgUrl(id, 1600), '_blank');
  }

  // ------------------------------------------------------------------
  // v2.10: นำเข้าใบเสร็จจากไฟล์ PDF (รวมหลายใบ) หรือภาพรายคดี → อ่าน เล่มที่/เลขที่/เลขคดี/วันที่ → จับคู่หมาย → บันทึก
  // ------------------------------------------------------------------
  const RC_TYPES = [['pink_t', 'ชมพู · หมาย ต.'], ['pink_court', 'ชมพู · หมายศาล'], ['efiling', 'e-Filing (ขาว A4)']];
  const rcItemLabel = (it) => `${it.seq ? it.seq + '. ' : ''}${it.kind === 'T' ? it.t_no : it.black_no} · ${it.recipient || ''}${it.money_type === 'paid' ? ` · ${L.money2(it.price)}` : ' · หมายฟรี'}`;
  /** อ่านใบเสร็จ 1 ใบสำหรับหมายที่ระบุ (รูปหรือ PDF หน้าแรก) → { parsed, type, caseOk, thumb, full } */
  async function scanReceiptFor(it, onProgress) {
    const RC = window.SltsReceipt;
    if (!RC) return { error: 'ไม่พบโมดูลอ่านใบเสร็จ' };
    const files = await pickFiles('image/*,.pdf,application/pdf', false);
    if (!files.length) return null;
    try {
      const pages = await RC.readFiles(files.slice(0, 1), (t) => onProgress && onProgress(t));
      // PDF หลายหน้า: เลือกหน้าที่เลขคดีตรงกับหมายนี้
      const scored = pages.map((p) => { const rc = Object.assign({}, p.parsed || {}, { type: p.type }); const m = RC.matchIssued(rc, [it]); return { p, sc: m.list.length ? m.list[0].score : 0 }; })
        .sort((a, b) => b.sc - a.sc);
      const best = scored[0];
      if (!best || best.p.error) return { error: (best && best.p.error) || 'อ่านใบเสร็จไม่ได้' };
      return { parsed: best.p.parsed || {}, type: best.p.type, caseOk: best.sc >= 8, thumb: best.p.thumb, full: best.p.full, name: best.p.name };
    } catch (e) { return { error: (e && e.message) || String(e) }; }
  }
  /** ปุ่มใบเสร็จในตารางรายงานหมาย: อัปโหลดรูปใบเสร็จของคดีนี้ → ตรวจ → บันทึก (เลขใบเสร็จ + วันที่ = วันที่จ่ายหมาย/วันที่รับเงิน) */
  async function receiptForItem(it) {
    if (!it) return;
    Swal.fire({ title: 'กำลังอ่านใบเสร็จ...', html: '<div id="rcProg1" class="sr-muted">เลือกไฟล์รูป/PDF ใบเสร็จของคดีนี้</div>', allowOutsideClick: false, showConfirmButton: false, didOpen: () => Swal.showLoading() });
    const got = await scanReceiptFor(it, (t) => { const a = $('#rcProg1'); if (a) a.textContent = t; });
    done();
    if (!got) return;
    if (got.error) return fail(new Error(got.error));
    const a = got.parsed; const ef = got.type === 'efiling';
    const warn = (a.warn || []).concat(got.caseOk ? [] : [`เลขคดีบนใบเสร็จ "${a.caseText || '?'}" ไม่ตรงกับ ${it.kind === 'T' ? it.t_no : it.black_no}`]);
    const r = await Swal.fire({
      title: 'ข้อมูลใบเสร็จ', width: 760, showCancelButton: true, confirmButtonText: '<i class="fa-solid fa-floppy-disk"></i> บันทึกใบเสร็จ', cancelButtonText: 'ยกเลิก',
      html: `<div style="text-align:left">
        <div style="margin-bottom:6px"><b>${esc(rcItemLabel(it))}</b></div>
        <img src="${got.thumb}" style="width:100%;border:1px solid #e2e8f0;border-radius:8px" alt="">
        <div class="sr-grid sr-g4" style="margin-top:10px">
          <div class="sr-field"><label>ชนิด</label><select class="sr-select" id="r1_type"><option value="pink" ${!ef ? 'selected' : ''}>ใบเสร็จชมพู</option><option value="efiling" ${ef ? 'selected' : ''}>e-Filing</option></select></div>
          <div class="sr-field"><label>เล่มที่</label><input class="sr-input" id="r1_book" value="${esc(a.book || '')}"></div>
          <div class="sr-field"><label>เลขที่</label><input class="sr-input" id="r1_no" value="${esc(a.no || '')}"></div>
          <div class="sr-field"><label>วันที่ออกใบเสร็จ (= วันที่จ่ายหมาย)</label><input class="sr-input" type="date" id="r1_date" value="${esc(a.dateIso || '')}"></div>
        </div>
        <div class="sr-muted">เลขคดีที่อ่านได้: ${esc(a.caseText || '-')}</div>
        ${warn.length ? `<div style="margin-top:6px">${warn.map((w) => `<span class="sr-chip warn">${esc(w)}</span>`).join(' ')}</div>` : ''}</div>`,
      preConfirm: () => {
        const v = { id: it.id, type: $('#r1_type').value, book: $('#r1_book').value.trim(), no: $('#r1_no').value.trim(), date: $('#r1_date').value, src: got.name };
        if (!v.book || !v.no) { Swal.showValidationMessage('กรอกเล่มที่และเลขที่'); return false; }
        return v;
      },
    });
    if (!r.isConfirmed || !r.value) return;
    busy('กำลังบันทึกใบเสร็จ...');
    try { const out = await api('sr_issued_receipt', { items: [r.value] }); await loadIssued(); done(); renderSub(); refreshStats(); toast('success', out.message); } catch (e) { done(); fail(e); }
  }

  async function importReceiptsFlow(scope) {
    const RC = window.SltsReceipt;
    if (!RC) return fail(new Error('ไม่พบโมดูลอ่านใบเสร็จ'));
    if (!R.loadedIssued) await loadIssued().catch(() => {});
    const files = await pickFiles('.pdf,application/pdf,image/*', true);
    if (!files.length) return;
    Swal.fire({ title: 'กำลังอ่านใบเสร็จ...', html: '<div id="rcProg" class="sr-muted">เตรียมไฟล์</div><div class="sr-progress" style="margin-top:10px"><div id="rcBar" style="width:2%"></div></div>', allowOutsideClick: false, showConfirmButton: false });
    let pages;
    try {
      pages = await RC.readFiles(files, (t, pct) => { const a = $('#rcProg'); if (a) a.textContent = t; const b = $('#rcBar'); if (b && pct != null) b.style.width = Math.max(2, pct) + '%'; });
    } catch (e) { done(); return fail(e); }
    // วันที่ที่อ่านไม่ครบ: ใช้วันของใบเสร็จเล่มเดียวกัน เดือน/ปีเดียวกัน ที่เลขที่ใกล้กัน (ออกพร้อมกัน) — ให้ผู้ใช้ตรวจ
    pages.forEach((p) => {
      const a = p.parsed || {};
      if (a.dateIso || !a.book || !a.month) return;
      const near = pages.map((q) => q.parsed || {}).filter((b) => b !== a && b.dateIso && b.book === a.book && b.month === a.month && (!a.year || b.year === a.year))
        .sort((x, y) => Math.abs(parseInt(x.no, 10) - parseInt(a.no, 10)) - Math.abs(parseInt(y.no, 10) - parseInt(a.no, 10)))[0];
      if (near && Math.abs(parseInt(near.no, 10) - parseInt(a.no, 10)) <= 40) { a.dateIso = near.dateIso; a.dayGuess = true; a.warn = (a.warn || []).filter((w) => !/วันที่/.test(w)).concat(['วันที่ใช้ตามใบเสร็จเลขใกล้กัน — ตรวจ']); }
    });
    // จับคู่กับหมาย (หมายของฉัน — ให้ความสำคัญกับรอบที่แสดงอยู่)
    const me = myUser();
    const pool = R.issued.filter((it) => isAdmin() || !me || !it.owner || it.owner === me);
    const inScope = new Set((scope || []).map((x) => x.id));
    const used = new Set();
    const rows = pages.map((p, i) => {
      const rc = Object.assign({}, p.parsed || {}, { type: p.type });
      const m = RC.matchIssued(rc, pool, used);
      m.list.forEach((x) => { if (inScope.has(x.it.id)) x.score += 0.75; });
      m.list.sort((a, b) => b.score - a.score || (Number(a.it.seq) || 0) - (Number(b.it.seq) || 0));
      const best = m.list.length && m.list[0].score >= 8 ? m.list[0].it : null;
      if (best) used.add(best.id);
      const dup = best && m.list.filter((x) => x.score >= m.list[0].score - 0.6).length > 1;
      return { i, p, rc, cands: m.list.slice(0, 12).map((x) => x.it), matchId: best ? best.id : 0, dup };
    });
    done();
    const opts = (r) => {
      const ids = new Set(r.cands.map((x) => x.id));
      const others = pool.filter((it) => !ids.has(it.id) && it.money_type === 'paid').sort((a, b) => dtOrder(a, b)).slice(0, 400);
      return `<option value="0" ${!r.matchId ? 'selected' : ''}>— ไม่บันทึก / ยังไม่พบหมาย —</option>`
        + (r.cands.length ? `<optgroup label="ที่ตรงกับเลขคดีบนใบเสร็จ">${r.cands.map((it) => `<option value="${it.id}" ${it.id === r.matchId ? 'selected' : ''}>${esc(rcItemLabel(it))}</option>`).join('')}</optgroup>` : '')
        + `<optgroup label="หมายเงินอื่น ๆ">${others.map((it) => `<option value="${it.id}">${esc(rcItemLabel(it))}</option>`).join('')}</optgroup>`;
    };
    const rowHtml = (r) => {
      const a = r.rc; const ex = r.matchId ? R.issued.find((x) => x.id === r.matchId) : null;
      const old = ex && ((ex.report && ex.report.rcpt_book) ? `${ex.report.rcpt_book}/${ex.report.rcpt_no}` : ex.receipt_scan && ex.receipt_scan.book ? `${ex.receipt_scan.book}/${ex.receipt_scan.no}` : '');
      const warn = (a.warn || []).concat(r.p.error ? [r.p.error] : []).concat(r.dup ? ['คดีนี้มีหลายหมาย — ตรวจผู้รับ'] : []).concat(!r.matchId ? ['ยังไม่จับคู่หมาย'] : []);
      return `<tr data-rc="${r.i}" class="${warn.length ? 'rc-warn' : 'rc-ok'}">
        <td class="rc-thumb"><img src="${r.p.thumb || ''}" data-rc-view="${r.i}" alt="" title="ดูใบเสร็จทั้งหน้า"><div class="sr-muted">${esc(r.p.name || '')}</div></td>
        <td><select class="sr-select" data-k="type">${RC_TYPES.map(([v, t]) => `<option value="${v}" ${r.p.type === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <div class="rc-in"><label>เล่มที่<input class="sr-input" data-k="book" value="${esc(a.book || '')}"></label><label>เลขที่<input class="sr-input" data-k="no" value="${esc(a.no || '')}"></label></div></td>
        <td><div class="rc-case">${esc(a.caseText || '—')}</div><label class="rc-date">วันที่ออกใบเสร็จ<input type="date" class="sr-input" data-k="date" value="${esc(a.dateIso || '')}"></label></td>
        <td><select class="sr-select rc-match" data-k="match">${opts(r)}</select>
          ${old && old.replace(/\s/g, '') !== `${a.book}/${a.no}`.replace(/\s/g, '') ? `<div class="sr-muted" style="color:#b45309">ใบเสร็จเดิมของหมายนี้: ${esc(old)} (จะแทนที่)</div>` : ''}
          <div class="rc-st">${warn.length ? warn.map((w) => `<span class="sr-chip warn">${esc(w)}</span>`).join(' ') : '<span class="sr-chip ok">ข้อมูลครบ · จับคู่แล้ว</span>'}</div></td></tr>`;
    };
    const nOk = () => rows.filter((r) => r.matchId).length;
    const res = await Swal.fire({
      title: `ตรวจข้อมูลใบเสร็จ ${rows.length} ใบ`, width: 1180, showCancelButton: true,
      confirmButtonText: '<i class="fa-solid fa-floppy-disk"></i> บันทึกใบเสร็จลงรายงานหมาย', cancelButtonText: 'ยกเลิก',
      html: `<div class="sr-muted" style="text-align:left;margin-bottom:8px">ตรวจ/แก้ เล่มที่ เลขที่ วันที่ และหมายที่จับคู่ (สีเหลือง = ควรตรวจ) — กดภาพเพื่อดูใบเสร็จทั้งหน้า · บันทึกแล้วเลขใบเสร็จและวันที่รับเงินจะขึ้นในแบบรายงานหมายทันที</div>
        <div class="rc-table-wrap"><table class="sr-table rc-table"><thead><tr><th>ใบเสร็จ</th><th>ชนิด / เล่มที่ / เลขที่</th><th>เลขคดีที่อ่านได้ / วันที่</th><th>บันทึกให้หมาย</th></tr></thead><tbody>${rows.map(rowHtml).join('')}</tbody></table></div>`,
      didOpen: (popup) => {
        popup.addEventListener('click', (e) => {
          const v = e.target.closest('[data-rc-view]'); if (!v) return;
          const r = rows[Number(v.dataset.rcView)];
          const w = window.open('', '_blank'); if (w) { w.document.write(`<title>${esc(r.p.name)}</title><img src="${r.p.full}" style="max-width:100%">`); w.document.close(); }
        });
        popup.addEventListener('change', (e) => {
          const tr = e.target.closest('tr[data-rc]'); if (!tr) return;
          const r = rows[Number(tr.dataset.rc)];
          if (e.target.dataset.k === 'match') { r.matchId = Number(e.target.value) || 0; tr.classList.toggle('rc-warn', !r.matchId); }
          if (e.target.dataset.k === 'type') r.p.type = e.target.value;
        });
      },
      preConfirm: () => {
        const out = []; const seen = new Map(); let bad = '';
        $$('tr[data-rc]', Swal.getPopup()).forEach((tr) => {
          if (bad) return;
          const r = rows[Number(tr.dataset.rc)];
          const g = (k) => (tr.querySelector(`[data-k="${k}"]`) || {}).value || '';
          const id = Number(g('match')) || 0; if (!id) return;
          const type = g('type') === 'efiling' ? 'efiling' : 'pink';
          if (!g('book') || !g('no')) { bad = `ใบเสร็จ "${r.p.name}" ยังไม่มีเล่มที่/เลขที่`; return; }
          if (seen.has(id)) { bad = `ใบเสร็จ 2 ใบบันทึกให้หมายเดียวกัน (${rcItemLabel(R.issued.find((x) => x.id === id))})`; return; }
          seen.set(id, 1);
          out.push({ id, type, book: g('book'), no: g('no'), date: g('date'), src: r.p.name });
        });
        if (bad) { Swal.showValidationMessage(bad); return false; }
        if (!out.length) { Swal.showValidationMessage('ยังไม่มีใบเสร็จที่จับคู่กับหมาย'); return false; }
        return out;
      },
    });
    if (!res.isConfirmed || !res.value) return;
    busy('กำลังบันทึกใบเสร็จ...');
    try {
      const r = await api('sr_issued_receipt', { items: res.value });
      await loadIssued();
      done(); renderSub(); refreshStats();
      toast('success', r.message);
    } catch (e) { done(); fail(e); }
    return nOk();
  }

  /**
   * opt.review(issued, acc) → Promise<boolean>  (มือถือ: js/slts-mobile-import.js) แสดงรายการในไฟล์ให้ยืนยันก่อนบันทึก
   *   และไม่แสดงหน้าสรุปแบบ PC — ผู้เรียกแสดงผลเอง · ไม่ส่ง opt.review = ทำงานแบบเดิมทุกอย่าง
   */
  async function importExcelFlow(opt) {
    const review = opt && typeof opt.review === 'function' ? opt.review : null;
    // แอป Android: ไฟล์ที่รับจาก LINE/อีเมลมักไม่ระบุชนิดเป็น Excel ถ้ากรองชนิดไฟล์จะกดเลือกไม่ได้ → ให้เลือกได้ทุกไฟล์แล้วตรวจจากเนื้อหา
    const files = await pickFiles(review || SLTS.isNative ? '' : '.xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', true);
    if (!files.length) return null;
    busy('กำลังอ่านไฟล์ Excel...');
    try {
      const parsed = [];
      for (const f of files) {
        const sheets = await readWorkbook(f);
        let got = null; let lastErr = null;
        // ไฟล์อาจมีหลายชีต (หลายหน้า) → รวมทุกชีตที่อ่านได้
        for (const sh of sheets) {
          try {
            const g = L.parseCourtExcel(sh.rows);
            if (!got) got = g;
            else if (g.kind === got.kind) { const base = got.items.length; got.items = got.items.concat(g.items.map((x, k) => ({ ...x, seq: x.seq || base + k + 1 }))); }
          } catch (er) { lastErr = er; }
        }
        if (!got) throw new Error(`${f.name}: ${lastErr ? lastErr.message : 'อ่านไม่ได้'}`);
        got.file = f.name; parsed.push(got);
      }
      const issued = parsed.filter((p) => p.kind === 'issued');
      const acc = parsed.filter((p) => p.kind === 'accexpense');
      // มือถือไม่ได้เปิดหน้ารายงานหมาย จึงยังไม่เคยโหลดบัญชีเดิม
      if (review && !issued.length && !R.loadedIssued) await loadIssued();
      if (!issued.length && !R.issued.length) {
        done();
        return Swal.fire({ icon: 'warning', title: 'ต้องนำเข้าบัญชีจ่ายหมายก่อน', html: 'ไฟล์ที่เลือกเป็นบัญชีใบเสร็จ — กรุณานำเข้าไฟล์ <b>"บัญชีจ่ายหมาย พนักงานศาลนี้ส่ง"</b> ก่อน (เลือกพร้อมกันทั้ง 2 ไฟล์ได้)' });
      }
      if (review) {
        done();
        if (!(await review(issued, acc))) return null;
        busy('กำลังบันทึกรายการจ่ายหมาย...');
      }
      const msgs = []; const results = []; const receipts = []; let lastPeriod = '';
      FL.newIds = new Set();
      for (const p of issued) {
        // เติมใบเสร็จจากไฟล์ accexpense ที่เลือกมาพร้อมกัน
        acc.forEach((a) => L.matchReceipts(p.items, a.items).forEach((m) => { p.items[m.index].receipt_ref = m.receipt.receipt_ref; p.items[m.index].entry_date = m.receipt.entry_date; }));
        const r = await api('sr_issued_import', { items: p.items, period: p.period, source_file: p.file });
        results.push(r);
        (r.insertedList || []).forEach((x) => FL.newIds.add(x.id));
        if (r.period && r.period.start) lastPeriod = `${r.period.start}|${r.period.end || r.period.start}`;
        const tbl = (list, cols) => `<div class="sr-imp-list"><table class="sr-table"><thead><tr>${cols.map((c) => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${list.map((x) => `<tr>${cols.map((c) => `<td>${c[1](x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        const rd = (x) => x.period_start ? `${esc(thDay(L.parseIso(x.period_start)))} – ${esc(thDay(L.parseIso(x.period_end)))}${x.same_round ? '' : ' <span class="sr-chip warn">รอบอื่น</span>'}${x.pending ? ' <span class="sr-chip ok">ยังไม่รายงาน — ส่ง/รายงานต่อได้</span>' : ''}` : '-';
        msgs.push(`<div style="text-align:left"><b>${esc(p.file)}</b><div>${esc(r.message)}</div>
          ${(r.insertedList || []).length ? `<details open><summary>เพิ่มใหม่ ${r.insertedList.length} รายการ</summary>${tbl(r.insertedList, [['ที่', (x) => esc(x.seq || '')], ['เลขคดี', (x) => `<b>${esc(x.case_no)}</b>`], ['ผู้รับหมาย', (x) => esc(x.recipient)], ['หมายอะไร', (x) => `${esc(x.summon_type || '')}${x.again ? ' <span class="sr-chip">หมายใหม่ของคดี/ผู้รับเดิม</span>' : ''}`]])}</details>` : ''}
          ${(r.skippedList || []).length ? `<details><summary>ไม่นำเข้าซ้ำ ${r.skippedList.length} รายการ (มีอยู่แล้วในรอบเดียวกัน — ใช้รายการเดิม รายงานต่อได้)</summary>${tbl(r.skippedList, [['ที่', (x) => esc(x.seq || '')], ['เลขคดี', (x) => `<b>${esc(x.case_no)}</b>`], ['ผู้รับหมาย', (x) => esc(x.recipient)], ['หมายอะไร', (x) => esc(x.summon_type || '')], ['อยู่ในรอบ', (x) => x.reason === 'ซ้ำในไฟล์เดียวกัน' ? 'ซ้ำในไฟล์เดียวกัน' : x.reason === 'ถูกลบไว้' ? `<span class="sr-chip warn">ถูกลบไว้</span> ${rd(x)}` : rd(x)]])}</details>` : ''}</div>`);
      }
      for (const a of acc) {
        const r = await api('sr_receipts_import', { receipts: a.items });
        receipts.push(r);
        msgs.push(`${esc(a.file)}: ${esc(r.message)}${r.unmatched && r.unmatched.length ? `<div class="sr-muted" style="text-align:left">ไม่พบในบัญชีจ่ายหมาย: ${r.unmatched.map(esc).join(', ')}</div>` : ''}`);
      }
      await loadIssued();
      R.f.batch = '';
      // แสดงรายการของรอบที่นำเข้า (ทั้งรายการเดิมและรายการใหม่) — ไม่ปนกับรอบอื่น
      if (lastPeriod) { FL.periodKey = lastPeriod; FL.viewZone = ''; FL.dt = Object.assign(FL.dt || {}, { page: 0, q: '', sort: 'seq', dir: 1 }); }
      done();
      renderSub(); refreshStats();
      const IR = window.SLTS && SLTS.issuedRoute; if (IR && IR.invalidate) IR.invalidate();
      if (!review) await Swal.fire({ icon: 'success', title: 'นำเข้าเรียบร้อย', width: 760, html: msgs.join('<hr style="margin:10px 0">') });
      return { inserted: results.reduce((n, r) => n + (r.inserted || 0), 0), results, receipts };
    } catch (e) { done(); fail(e); return null; }
  }

  async function deleteSelected() {
    const list = Array.from(R.sel).map((id) => R.issued.find((x) => x.id === id)).filter(Boolean);
    await deleteIssuedItems(list, () => { R.sel.clear(); renderSub(); refreshStats(); });
  }

  /** เพิ่ม/แก้ไขข้อมูลหมาย (กรณีไม่มีในไฟล์ หรือข้อมูลในไฟล์ไม่ครบ) */
  async function openIssuedEditor(it) {
    it = it || { kind: 'LOCAL', money_type: 'free' };
    const f = (k, label, w) => `<div class="sr-field ${w || ''}"><label>${label}</label><input class="sr-input" id="ie_${k}" value="${esc(it[k] == null ? '' : it[k])}"></div>`;
    const r = await Swal.fire({
      title: it.id ? 'แก้ไขข้อมูลหมาย' : 'เพิ่มหมาย (ไม่มีในบัญชีจ่ายหมาย)', width: 900,
      footer: it.id ? '<span class="sr-muted">แก้เลขคดี/ข้อมูลที่นำเข้าจาก Excel ผิด — แบบรายงานที่บันทึกแล้วจะใช้เลขคดีใหม่ด้วย · นำเข้าไฟล์เดิมซ้ำจะไม่สร้างรายการเลขผิดกลับมา</span>' : undefined, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก',
      html: `<div class="sr-grid sr-g3" style="text-align:left">
        <div class="sr-field"><label>ประเภทหมาย</label><select class="sr-select" id="ie_kind"><option value="LOCAL" ${it.kind !== 'T' ? 'selected' : ''}>หมายศาล</option><option value="T" ${it.kind === 'T' ? 'selected' : ''}>หมายต่างจังหวัด (ต.)</option></select></div>
        <div class="sr-field"><label>หมายนำ/หมายศาล</label><select class="sr-select" id="ie_money_type"><option value="paid" ${it.money_type === 'paid' ? 'selected' : ''}>หมายนำ (หมายเงิน)</option><option value="free" ${it.money_type !== 'paid' ? 'selected' : ''}>หมายศาล (หมายฟรี)</option></select></div>
        ${f('price', 'ราคา (บาท)')}${f('t_no', 'เลขหมาย ต. (เช่น ต3086/2569)')}${f('black_no', 'คดีหมายเลขดำ')}${f('red_no', 'คดีหมายเลขแดง')}
        ${f('plaintiff', 'โจทก์', 'sr-span2')}${f('payer_court', 'ผู้วางเงิน / ศาลต้นทาง')}${f('defendant', 'จำเลย', 'sr-span2')}${f('summon_type', 'หมายอะไร')}
        ${f('recipient', 'หมายถึงใคร', 'sr-span2')}${f('receipt_ref', 'ใบเสร็จ (หมายเงิน)')}
        ${f('house_no', 'บ้านเลขที่')}${f('moo', 'หมู่')}${f('soi', 'ซอย')}${f('road', 'ถนน')}${f('subdistrict', 'ตำบล')}${f('district', 'อำเภอ')}
        <div class="sr-field"><label>วันที่จ่ายหมาย</label><input type="date" class="sr-input" id="ie_entry_date" value="${esc(it.entry_date || '')}"></div>
      </div>`,
      preConfirm: () => {
        const o = {};
        ['kind', 'money_type', 'price', 't_no', 'black_no', 'red_no', 'plaintiff', 'payer_court', 'defendant', 'summon_type', 'recipient', 'receipt_ref', 'house_no', 'moo', 'soi', 'road', 'subdistrict', 'district']
          .forEach((k) => { o[k] = $('#ie_' + k).value.trim(); });
        if (!o.t_no && !o.black_no) { Swal.showValidationMessage('กรุณาระบุเลขหมาย ต. หรือคดีหมายเลขดำ'); return false; }
        o.address_raw = [o.house_no, o.moo && 'ม. ' + o.moo, o.soi && 'ซ. ' + o.soi, o.road && 'ถ. ' + o.road].filter(Boolean).join(' ');
        o.seq = it.seq || 0; o.server_name = it.server_name || myName(); o.result_text = it.result_text || ''; o.entry_date = $('#ie_entry_date').value || '';
        return o;
      },
    });
    if (!r.isConfirmed) return;
    const v = r.value;
    const caseChanged = it.id && it.report && ['black_no', 'red_no', 't_no'].some((k) => String(it[k] || '') !== String(v[k] || ''));
    const payload = { id: it.id || 0, item: v };
    const payChanged = it.id && it.report && v.entry_date && v.entry_date !== (it.entry_date || '');
    if (caseChanged || payChanged) payload.report_case = { case_kind: L.caseKindOf(v.black_no), issue_date: payChanged ? v.entry_date : '' };
    try { const out = await api('sr_issued_upsert', payload); await loadIssued(); renderSub(); toast('success', out.message + (caseChanged ? ' · อัปเดตเลขคดีในแบบรายงานแล้ว' : '')); } catch (e) { fail(e); }
  }

  // ---------------- แบบฟอร์มรายงานผลหมาย (ภาพที่ 1–2) ----------------
  function defaultsFor(it, opt) {
    const rep = it.report || {};
    const insp = defaultSigner('inspector'); const payer = defaultPayer(it.money_type);
    const photos = photosForIssued(it);
    // วันที่ส่งหมาย = วันที่ของภาพส่งหมายที่เลือก (วันเวลาบนภาพ/ข้อมูลภาพ) → ภาพล่าสุดของหมายนี้
    const selId = opt && opt.photoIds && opt.photoIds[0];
    const selPhoto = (selId && (photos.find((p) => p.id === selId) || allPhotos().find((x) => x && x.id === selId))) || photos[0];
    const firstTime = selPhoto && selPhoto.time ? new Date(selPhoto.time) : null;
    const code = L.resultCodeOf(it.result_text) || (/ประกาศ/.test(it.summon_type) ? '003' : '001');
    const fr = freeRateFor(it);
    const prof = profile();
    const d = {
      issue_date: payDateOf(it) || it.period_start || L.todayIso(),
      send_method: 'ส่งโดยเจ้าพนักงาน',
      server_name: meInfo().full || it.server_name || myName(),
      serve_date: firstTime ? L.toIso(firstTime) : L.todayIso(),
      result_code: code, result_text: L.resultText(code), result_extra: '',
      file_type: 'file', file_type_manual: false, resend_to: '', court_note: '', note: '',
      reporter_name: meInfo().full || prof.name || myName(), reporter_position: meInfo().position || prof.position || '',
      recipient: it.recipient,
      inspector_id: insp ? insp.id : '', inspector_name: insp ? insp.full_name : '', inspector_position: insp ? insp.position : '',
      inspector_acting: insp ? insp.acting : true, inspector_title: insp ? (insp.acting_title || settings().director_title) : settings().director_title,
      payer_id: payer ? payer.id : '', payer_name: payer ? payer.full_name : '', payer_position: payer ? payer.position : '',
      receipt_date: it.money_type === 'paid' ? L.todayIso() : '', money_type: it.money_type, // หมายฟรี: ไม่ใช้วันที่รับเงิน
      claim: true, claim_amount: fr, amount: Number(it.price) || 0, receipt_ref: it.receipt_ref || '',
      court_order: '', judge: '', record_date: L.todayIso(),
      house_no: it.house_no, moo: it.moo, soi: it.soi, road: it.road, province: 'อุดรธานี', district: it.district, subdistrict: it.subdistrict,
      postcode: L.postcodeFor(it.district), phone: '', appt_time: '', detail: '', house_desc: '',
      posting_choice: '2', absent_name: '', other_text: '', notice_place: it.recipient, notice_time: 'เวลากลางวัน', no_photo_ok: false,
      kind: it.kind, t_no: it.t_no, origin_court: it.payer_court || '', payer_court: it.payer_court || '',
      letter_no: (it.prefill && it.prefill.letter_no) || '', letter_date: (it.prefill && it.prefill.letter_date) || L.todayIso(), ref_no: '',
      black_no: it.black_no, red_no: it.red_no, case_kind: L.caseKindOf(it.black_no),
      plaintiff: it.plaintiff, petitioner: '', defendant: it.defendant, summon_type: it.summon_type,
      photo_ids: (opt && opt.photoIds) || photos.slice(0, 1).map((p) => p.id),
    };
    // v2.14.0: ผลที่รายงานจากแอป (ไม่มีภาพ / ส่งไม่ได้ / ตามข้อมูลในระบบ) เป็นค่าเริ่มต้น
    const fres = fieldResultOf(it);
    if (fres) {
      d.result_code = fres.code; d.result_text = L.resultText(fres.code); d.result_extra = fres.extra || '';
      if (fres.serve_date) d.serve_date = fres.serve_date;
      if (fres.note) d.note = fres.note;
      if (!fres.has_photo) { d.no_photo_ok = true; if (!(opt && opt.photoIds && opt.photoIds.length)) d.photo_ids = photos.filter((p) => !p.noPhoto).slice(0, 1).map((p) => p.id); }
    }
    // ค่าที่เคยบันทึกไว้ทับค่าเริ่มต้น (ยกเว้นกด "ล้าง")
    if (!(opt && opt.reset)) Object.keys(rep).forEach((k) => { if (rep[k] !== undefined && rep[k] !== null) d[k] = rep[k]; });
    // v2.11.0: ภาพในแบบรายงาน = ภาพที่เลือกไว้ (ที่ยังอยู่) — ไม่มี → ภาพล่าสุดภาพเดียว (กันแบบรายงานมีหลายภาพโดยไม่ได้ตั้งใจ)
    if (opt && opt.photoIds && opt.photoIds.length) {
      const kept = ((!opt.reset && rep.photo_ids) || []).filter((pid) => allPhotos().some((x) => x && x.id === pid));
      d.photo_ids = kept.length ? kept : opt.photoIds.slice(0, 1);
    }
    // ใบเสร็จ (หมายเงิน): ที่บันทึกไว้ → ใบเสร็จที่สแกน (PDF/ภาพ) → จากบัญชีใบเสร็จ Excel → เลขล่าสุดของผู้ใช้ +1
    const scn = it.receipt_scan && it.receipt_scan.book ? it.receipt_scan : null;
    if (!d.rcpt_book && !d.rcpt_no && scn) {
      Object.assign(d, { rcpt_type: scn.type, rcpt_book: scn.book, rcpt_no: scn.no, rcpt_hint: 'จากใบเสร็จที่สแกน' });
      if (scn.date && it.money_type === 'paid' && !(rep && rep.receipt_date)) d.receipt_date = scn.date;
      if (scn.date && !(rep && rep.issue_date)) d.issue_date = scn.date; // วันที่ออกใบเสร็จ = วันที่จ่ายหมาย
    }
    if (!d.rcpt_book && !d.rcpt_no) Object.assign(d, receiptDefaults(it, d.receipt_ref || it.receipt_ref));
    if (!d.rcpt_type) d.rcpt_type = L.isEfilingCase(it) ? 'efiling' : 'pink';
    // หมายฟรี: การเบิกตามที่เลือกไว้ (กฎบ้าน/หมู่บ้านเดียวกัน) เป็นหลัก
    if (it.money_type !== 'paid') {
      const p = claimPlan(claimScope(it)).get(it.id);
      if (p) {
        const decided = Boolean(claimChoice(it).mode);
        d.claim_mode = decided ? p.mode : (p.blockedBy ? 'none' : (d.claim === false ? 'none' : 'full'));
        d.claim = d.claim_mode !== 'none';
        d.claim_blocked = p.blockedBy || 0;
        if (decided && d.claim) d.claim_amount = p.amount || d.claim_amount;
        if (!decided && d.claim) d.claim_amount = claimPlan(claimScope(it), { id: it.id, fc: { mode: d.claim_mode, at: new Date().toISOString() } }).get(it.id).amount || d.claim_amount;
      }
    }
    return d;
  }

  /** ค่าเริ่มต้นของใบเสร็จ: ชมพู/e-Filing ตามเลขคดี (มี E และไม่ใช่หมาย ต. = e-Filing) */
  function receiptDefaults(it, ref) {
    const type = L.isEfilingCase(it) ? 'efiling' : 'pink';
    const p = L.parseReceiptRef(ref);
    if (p && p.book && p.no) return { rcpt_type: p.type, rcpt_book: p.book, rcpt_no: p.no, rcpt_hint: 'จากบัญชีใบเสร็จ (Excel)' };
    const last = ((R.boot && R.boot.rcptLast) || {})[type];
    if (type === 'efiling') {
      const fy = 'D' + L.fiscalYearBE(new Date());
      if (last && last.book === fy) return { rcpt_type: type, rcpt_book: fy, rcpt_no: L.nextReceiptNo(type, last.no), rcpt_hint: `ต่อจากเลขล่าสุด ${last.book} / ${last.no}` };
      return { rcpt_type: type, rcpt_book: fy, rcpt_no: '', rcpt_hint: last ? `เลขล่าสุด ${last.book} / ${last.no} (ปีงบประมาณก่อน)` : '' };
    }
    if (last && last.book) return { rcpt_type: type, rcpt_book: last.book, rcpt_no: L.nextReceiptNo(type, last.no), rcpt_hint: `ต่อจากเลขล่าสุด เล่มที่ ${last.book} เลขที่ ${last.no}` };
    return { rcpt_type: type, rcpt_book: '', rcpt_no: '', rcpt_hint: '' };
  }

  function signerOptions(kind, selId) {
    return signers(kind).map((s) => `<option value="${s.id}" ${String(s.id) === String(selId) ? 'selected' : ''}>${esc(s.full_name)}${s.is_default ? ' (ค่าเริ่มต้น)' : ''}</option>`).join('');
  }

  /**
   * v2.10.2: ลบรูปที่แนบในรายงานหมาย
   *  - เอาออกจากหมายนี้: ภาพยังอยู่ในตารางประวัติ แต่ระบบจะไม่นำมาแนบ/จับคู่กับหมายนี้อีก
   *  - ลบออกจากระบบ: ลบรายการในตารางประวัติส่งหมาย (เฉพาะผู้บันทึกภาพหรือผู้ดูแลระบบ — กู้คืนได้)
   */
  async function removeReportPhoto(it, pid) {
    const p = allPhotos().find((x) => x.id === pid);
    if (!p) return true;
    const mine = isAdmin() || !p.uploader || p.uploader === String((currentUser() || {}).username || '').toLowerCase();
    const r = await Swal.fire({
      icon: 'warning', title: 'ลบรูปนี้?',
      html: `<div style="text-align:left;font-size:14px">${p.noPhoto ? '' : `<img src="${esc(p.thumb)}" referrerpolicy="no-referrer" style="width:100%;max-height:220px;object-fit:contain;border-radius:8px;background:#f1f5f9;margin-bottom:8px">`}
        <b>${esc(p.caseNo)}</b> · ${esc(p.at)}<div class="sr-muted">${esc(p.loc)}</div></div>`,
      showCancelButton: true, showDenyButton: mine,
      confirmButtonText: 'เอาออกจากหมายนี้', denyButtonText: 'ลบออกจากระบบ', cancelButtonText: 'ยกเลิก',
      confirmButtonColor: '#475569', denyButtonColor: '#dc2626',
      footer: '<span class="sr-muted">"เอาออกจากหมายนี้" = ภาพยังอยู่ในตารางประวัติส่งหมาย · "ลบออกจากระบบ" = ลบจากตารางประวัติด้วย (กู้คืนได้โดยผู้ดูแลระบบ)</span>',
    });
    if (!r.isConfirmed && !r.isDenied) return false;
    try {
      if (r.isDenied) {
        const out = await SLTS.api('delete_photo', { recordId: p.rowId, fileId: p.noPhoto ? '' : p.id });
        if (!out || out.status !== 'success') throw new Error((out && out.message) || 'ลบไม่สำเร็จ');
        const rows = sheetRows(); const i = rows.findIndex((x) => String(x._id) === String(p.rowId));
        if (i >= 0) rows.splice(i, 1);
        toast('success', 'ลบรูปออกจากระบบแล้ว');
      } else {
        if (p.rowId) {
          const out = await SLTS.api('link_issued', { recordId: p.rowId, issuedId: -it.id });
          if (!out || out.status !== 'success') throw new Error((out && out.message) || 'บันทึกไม่สำเร็จ');
          const row = sheetRows().find((x) => String(x._id) === String(p.rowId));
          if (row) row['รหัสหมาย (บัญชีจ่ายหมาย)'] = String(-it.id);
        }
        p.issuedId = -it.id; photoIdx = null;
        toast('success', 'เอารูปออกจากหมายนี้แล้ว');
      }
      if (typeof window.loadGoogleSheetData === 'function') Promise.resolve().then(() => window.loadGoogleSheetData(true, true)).catch(() => {});
      return true;
    } catch (e) { fail(e); return false; }
  }

  async function openReportForm(id, opt) {
    try {
      await ensureBoot();
      if (!R.loadedIssued) await loadIssued();
      await ensureSheetRows();
    } catch (e) { return fail(e); }
    let it = R.issued.find((x) => x.id === id);
    if (!it) { try { it = (await api('sr_issued_get', { id })).item; } catch (e) { return fail(e); } }
    const v = defaultsFor(it, opt);
    const photos = photosForIssued(it, { withAmbiguous: true });
    v.photo_ids = (v.photo_ids || []).filter((pid) => { const p = allPhotos().find((x) => x.id === pid); return p && p.issuedId !== -it.id; });
    const extraIds = (v.photo_ids || []).filter((pid) => !photos.some((p) => p.id === pid));
    extraIds.forEach((pid) => { const p = allPhotos().find((x) => x && x.id === pid); if (p) photos.push(p); });
    const isT = it.kind === 'T';
    const inp = (k, label, o) => {
      o = o || {};
      const type = o.type || 'text';
      const val = v[k] == null ? '' : v[k];
      const ctl = o.textarea ? `<textarea class="sr-textarea" id="rf_${k}" rows="${o.rows || 2}">${esc(val)}</textarea>`
        : o.select ? `<select class="sr-select" id="rf_${k}">${o.select}</select>`
          : `<input class="sr-input" id="rf_${k}" type="${type}" value="${esc(val)}" ${o.list ? `list="${o.list}"` : ''} ${o.ro ? 'readonly' : ''}>`;
      return `<div class="sr-field ${o.cls || ''}"><label>${label}${o.req ? ' <span class="req">*</span>' : ''}</label>${o.pre ? `<div class="sr-inline">${ctl}${o.pre}</div>` : ctl}</div>`;
    };
    const resultOpts = L.RESULT_CODES.map(([c, t]) => `<option value="${c}" ${v.result_code === c ? 'selected' : ''}>${c} — ${esc(t)}</option>`).join('');
    const fileOpts = L.FILE_TYPES.map(([k, t]) => `<option value="${k}" ${v.file_type === k ? 'selected' : ''}>${esc(t)}</option>`).join('');
    const sendOpts = L.SEND_METHODS.map((t) => `<option ${v.send_method === t ? 'selected' : ''}>${esc(t)}</option>`).join('');
    const postOpts = L.POSTING_CHOICES.map(([k, t]) => `<label style="display:flex;gap:6px;align-items:flex-start;margin:3px 0"><input type="radio" name="rf_posting" value="${k}" ${String(v.posting_choice) === k ? 'checked' : ''}> <span>${esc(t)}</span></label>`).join('');
    const photosHtml = (list, sel) => (list.length ? list.map((p) => `<label class="sr-photo"><input type="checkbox" data-photo="${esc(p.id)}" ${(sel || []).includes(p.id) ? 'checked' : ''}>
        <button type="button" class="sr-photo-del" data-photo-del="${esc(p.id)}" title="ลบรูปนี้" aria-label="ลบรูปนี้"><i class="fa-solid fa-trash-can"></i></button>
        <img src="${esc(p.thumb)}" referrerpolicy="no-referrer" alt="" data-zoom="${esc(p.id)}"><div class="cap">${esc(p.caseNo)}<br>${esc(p.at)}<br>${esc(photoPlaceText(p, it)).slice(0, 70)}${p.recipient ? `<br><b><i class="fa-solid fa-user"></i> ${esc(p.recipient).slice(0, 60)}</b>` : ''}${p.ambiguous ? '<br><span class="sr-chip warn" title="ภาพเดิมไม่ได้ระบุผู้รับ และบ้านนี้มีผู้รับหลายคนในคดีเดียวกัน — เลือกเฉพาะเมื่อแน่ใจว่าเป็นภาพของผู้รับคนนี้">ไม่ระบุผู้รับ — ตรวจก่อนเลือก</span>' : ''}${p.prior ? '<br><span class="sr-chip warn" title="ภาพของการส่งหมายครั้งก่อน (คนละรอบ) — ไม่นำมาใช้อัตโนมัติ">ส่งครั้งก่อน</span>' : ''}</div></label>`).join('')
      : '<div class="sr-muted">ไม่พบภาพส่งหมายของหมายนี้ — กด <b>แนบภาพส่งหมาย</b> เพื่ออัปโหลดเข้าระบบ หรือเลือกไฟล์ภาพเพิ่มเติมด้านล่าง</div>');
    const photoHtml = photosHtml(photos, v.photo_ids);
    const courts = LS.get('sr_origin_courts', []);

    const wrap = document.createElement('div');
    wrap.className = 'sr-modal sr-wrap';
    wrap.innerHTML = `<div class="sr-dialog" role="dialog">
      <div class="sr-dialog-head"><i class="fa-solid fa-file-pen"></i><h2>บันทึกผลการส่งหมาย : ${esc(isT ? it.t_no : it.black_no)} — ${esc(it.recipient)}</h2>
        <span class="sr-chip" style="background:#fff" id="rf_tpl"></span><button class="x" data-close title="ปิด">&times;</button></div>
      <div class="sr-dialog-body">
        <div class="sr-section" style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:12px;padding:10px 14px">
          <div style="font-size:15px"><b><i class="fa-solid fa-location-dot" style="color:#e11d48"></i> ที่ตั้งส่งหมาย:</b> ${esc(issuedAddr(it))}${it.recipient ? ` <span class="sr-muted">· ${esc(it.recipient)}</span>` : ''}</div>
          ${photos.some((p) => !p.prior) ? `<div class="sr-muted" style="margin-top:4px">ที่ตั้งจากภาพส่งหมาย <span style="font-size:12px">(ตำบล/อำเภอตามบัญชีจ่ายหมาย)</span>: ${photos.filter((p) => !p.prior).slice(0, 3).map((p) => `<div>${photoPlaceHtml(p, it)} <span style="opacity:.7">(${esc(p.at)})</span></div>`).join('')}</div>` : '<div class="sr-muted" style="margin-top:4px">ยังไม่มีภาพส่งหมายของหมายนี้</div>'}
        </div>
        <div class="sr-section"><h4>บันทึกผลการส่งหมาย</h4>
          <div class="sr-grid sr-g4">
            ${inp('issue_date', 'วันที่จ่ายหมาย', { type: 'date', req: true })}
            ${inp('send_method', 'ส่งโดย', { select: sendOpts })}
            ${inp('server_name', 'ผู้นำส่งหมาย', { req: true })}
            ${inp('serve_date', 'วันที่ส่งหมาย', { type: 'date', req: true })}
            ${inp('result_code', 'ผลการส่งหมาย', { select: resultOpts, cls: 'sr-span2', req: true })}
            ${inp('result_extra', 'ผลการส่งหมายเพิ่มเติม', { cls: 'sr-span2' })}
            ${inp('file_type', 'ประเภทการส่งหมาย', { select: fileOpts, cls: 'sr-span2' })}
            ${inp('resend_to', 'ส่งหมายไปที่ / ข้อเสนอต่อศาล (ถ้ามี)', { cls: 'sr-span2' })}
            ${inp('note', 'หมายเหตุ (ไม่พิมพ์ในแบบ)', { textarea: true, cls: 'sr-span4' })}
          </div></div>
        <div class="sr-section"><h4>ข้อมูลคดี</h4>
          <div class="sr-grid sr-g4">
            ${isT ? inp('t_no', 'เลขหมาย ต.', { req: true }) : ''}
            ${isT ? inp('origin_court', 'ศาลต้นทาง (ศาลที่ส่งหมายมา)', { list: 'rf_courts', req: true }) : ''}
            ${inp('black_no', 'คดีหมายเลขดำ', { req: true })}
            ${inp('red_no', 'คดีหมายเลขแดง')}
            ${inp('case_kind', 'ความ', { select: ['แพ่ง', 'อาญา'].map((x) => `<option ${v.case_kind === x ? 'selected' : ''}>${x}</option>`).join('') })}
            ${inp('summon_type', 'หมายอะไร', { cls: isT ? '' : 'sr-span2' })}
            ${inp('plaintiff', 'โจทก์', { cls: 'sr-span2' })}
            ${inp('defendant', 'จำเลย', { cls: 'sr-span2' })}
            ${inp('petitioner', 'ผู้ร้อง (แบบปิดประกาศ)', { cls: 'sr-span2' })}
            ${inp('recipient', 'ส่งหมายถึง', { cls: 'sr-span2', req: true })}
          </div><datalist id="rf_courts">${courts.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
        <div class="sr-section"><h4>การเงิน</h4>
          <div class="sr-grid sr-g4">
            ${inp('reporter_name', 'ผู้บันทึกผลหมาย (ผู้รายงาน/ผู้รับเงิน)', { req: true })}
            ${inp('reporter_position', 'ตำแหน่งผู้บันทึก', { req: true })}
            <div class="sr-field"><label>ผู้ตรวจ <span class="req">*</span></label><div class="sr-inline"><select class="sr-select" id="rf_inspector_id"><option value="">— เลือก —</option>${signerOptions('inspector', v.inspector_id)}</select><button class="sr-btn sm" type="button" data-add-signer="inspector" title="เพิ่มผู้ตรวจ"><i class="fa-solid fa-user-plus"></i></button></div></div>
            ${inp('inspector_position', 'ตำแหน่งผู้ตรวจ')}
            <div class="sr-field sr-span2"><label>ข้อความใต้ตำแหน่งผู้ตรวจ</label><div class="sr-inline"><label class="sr-radio"><label><input type="checkbox" id="rf_inspector_acting" ${v.inspector_acting ? 'checked' : ''}> ปฏิบัติราชการแทน</label></label><input class="sr-input" id="rf_inspector_title" value="${esc(v.inspector_title || '')}"></div></div>
            <div class="sr-field"><label>ผู้จ่ายเงิน <span class="req">*</span></label><div class="sr-inline"><select class="sr-select" id="rf_payer_id"><option value="">— เลือก —</option>${signerOptions('payer', v.payer_id)}</select><button class="sr-btn sm" type="button" data-add-signer="payer" title="เพิ่มผู้จ่ายเงิน"><i class="fa-solid fa-user-plus"></i></button></div></div>
            ${inp('payer_position', 'ตำแหน่งผู้จ่ายเงิน')}
            ${inp('receipt_date', 'วันที่รับเงิน (ใบสำคัญรับเงิน)', { type: 'date' })}
            ${inp('money_type', 'หมายนำ / หมายศาล', { select: `<option value="paid" ${v.money_type === 'paid' ? 'selected' : ''}>หมายนำ (หมายเงิน)</option><option value="free" ${v.money_type !== 'paid' ? 'selected' : ''}>หมายศาล (หมายฟรี)</option>` })}
            <div class="sr-field sr-span2" id="rf_claim_box"><label>หมายฟรี: การเบิกค่าส่งหมาย</label>
              <div class="sr-radio"><label><input type="radio" name="rf_claim" value="none" ${v.claim_mode === 'none' ? 'checked' : ''}> ไม่เบิก</label><label><input type="radio" name="rf_claim" value="full" ${v.claim_mode === 'full' || v.claim_mode === 'half' ? 'checked' : ''} ${v.claim_blocked ? 'disabled' : ''}> เบิก (ตามเกณฑ์อัตโนมัติ)</label></div>
              <div class="sr-muted" id="rf_claim_rule"></div></div>
            ${inp('claim_amount', 'อัตราหมายฟรี (บาท)', { type: 'number', cls: 'rf-free' })}
            ${inp('amount', 'ค่าบริการส่งครั้งนี้ (บาท)', { type: 'number', cls: 'rf-paid' })}
            <div class="sr-field sr-span4 rf-paid sr-rcpt"><label>ใบเสร็จ (โดยตัดจ่ายจากเงินของ) <span class="req">*</span></label>
              <div class="sr-inline" style="flex-wrap:wrap;gap:10px;align-items:center">
                <div class="sr-radio"><label><input type="radio" name="rf_rcpt_type" value="pink" ${v.rcpt_type !== 'efiling' ? 'checked' : ''}> ใบเสร็จชมพู</label><label><input type="radio" name="rf_rcpt_type" value="efiling" ${v.rcpt_type === 'efiling' ? 'checked' : ''}> ใบเสร็จ e-Filing</label></div>
                <label class="sr-muted">เล่มที่</label><span class="sr-prefix" id="rcBookPre">D</span><input class="sr-input" id="rf_rcpt_book_in" inputmode="numeric" style="width:110px" value="${esc(String(v.rcpt_book || '').replace(/\D+/g, ''))}">
                <label class="sr-muted">เลขที่</label><span class="sr-prefix" id="rcNoPre">ค</span><input class="sr-input" id="rf_rcpt_no_in" inputmode="numeric" style="width:120px" value="${esc(v.rcpt_type === 'efiling' ? String(v.rcpt_no || '').replace(/\D+/g, '') : String(v.rcpt_no || '').replace(/\D+/g, ''))}">
                <button class="sr-btn sm" type="button" id="rcNext" title="ใช้เลขถัดจากเลขล่าสุดที่บันทึก">เลขถัดไป</button>
                <button class="sr-btn sm primary" type="button" id="rcScan" title="อัปโหลดรูป/PDF ใบเสร็จของคดีนี้ — อ่านเล่มที่ เลขที่ และวันที่ (= วันที่จ่ายหมาย / วันที่รับเงิน) ให้อัตโนมัติ"><i class="fa-solid fa-receipt"></i> อัปโหลดรูปใบเสร็จ</button>
              </div>
              <div class="sr-muted" id="rcHint" style="margin-top:4px"></div>
              <div id="rcScanSt" class="rc-scan-st" hidden></div></div>
            ${isT ? inp('payer_court', 'ศาลผู้วางเงิน (ใบสำคัญรับเงิน)', { cls: 'rf-paid', list: 'rf_courts' }) : ''}
            <div class="sr-field sr-span4"><div class="sr-note" id="rf_money_preview"></div></div>
          </div></div>
        <div class="sr-section"><h4>ศาล</h4>
          <div class="sr-grid sr-g4">
            ${inp('court_order', 'คำสั่งศาล', { textarea: true, cls: 'sr-span2' })}
            ${inp('judge', 'ผู้พิพากษาผู้สั่งผลการส่งหมาย')}
            ${inp('record_date', 'วันที่บันทึกผลหมาย (วันที่ของรายงาน)', { type: 'date', req: true })}
          </div></div>
        <div class="sr-section"><h4>บันทึกการปิดหมาย</h4>
          <div class="sr-grid sr-g4">
            ${inp('house_no', 'บ้านเลขที่')}${inp('moo', 'หมู่')}${inp('soi', 'ตรอก/ซอย')}${inp('road', 'ถนน')}
            ${inp('province', 'ชื่อจังหวัด')}${inp('district', 'อำเภอ/เขต')}${inp('subdistrict', 'ตำบล/แขวง')}${inp('postcode', 'รหัสไปรษณีย์')}
            ${inp('phone', 'โทรศัพท์')}${inp('appt_time', 'เวลานัด')}${inp('detail', 'รายละเอียด', { textarea: true })}${inp('house_desc', 'ลักษณะบ้าน', { textarea: true })}
            <div class="sr-field sr-span4 rf-normal"><label>ผลการปิดหมาย (หน้า 2 ของแบบรายงาน)</label>${postOpts}
              <div class="sr-grid sr-g2" style="margin-top:6px">${inp('absent_name', 'ชื่อผู้ที่ไม่พบ (ข้อ 3)')}${inp('other_text', 'อื่นๆ (ข้อ 5)')}</div></div>
            <div class="sr-field sr-span3 rf-notice">${inp('notice_place', 'สถานที่ปิดประกาศ (ผลการส่งหมาย คือ)')}</div>
            <div class="sr-field rf-notice">${inp('notice_time', 'ช่วงเวลา')}</div>
          </div></div>
        ${isT ? `<div class="sr-section"><h4>หนังสือนำส่งคืนศาลต้นทาง (หมาย ต.)</h4>
          <div class="sr-grid sr-g4">
            ${inp('letter_no', 'เลขที่หนังสือ ศย304.019/', { pre: '' })}
            ${inp('letter_date', 'ลงวันที่', { type: 'date' })}
            ${inp('ref_no', 'อ้างถึง (เลขที่หนังสือของศาลต้นทาง)', { cls: 'sr-span2' })}
          </div></div>` : ''}
        <div class="sr-section"><h4 style="display:flex;align-items:center;gap:8px">เอกสาร / ภาพการส่งหมาย (แนบท้ายไฟล์ Word)<span class="grow" style="flex:1"></span><button class="sr-btn sm primary" type="button" data-act="attach" title="อัปโหลดภาพส่งหมายเข้าระบบ (ตรวจลายน้ำ/พิกัดให้)"><i class="fa-solid fa-camera"></i> แนบภาพส่งหมาย</button></h4>
          <div class="sr-photos" id="rf_photos">${photoHtml}</div>
          <label class="sr-nophoto-ok"><input type="checkbox" id="rf_no_photo_ok" ${v.no_photo_ok === true || v.no_photo_ok === 'true' ? 'checked' : ''}> <span><b>ยืนยันว่าหมายนี้ไม่มีภาพประกอบ</b> (เช่น รับหมายด้วยตนเอง / ผู้รับแทน / ส่งไม่ได้) — ระบบจะไม่เตือนเรื่องภาพอีก</span> <span class="sr-muted" id="rf_np_hint"></span></label>
          <div class="sr-grid sr-g3" style="margin-top:10px">
            ${[1, 2, 3].map((n) => `<div class="sr-field"><label>ชื่อเอกสาร / ภาพเพิ่มเติม ${n}</label><input class="sr-input" type="file" accept="image/jpeg,image/png,image/webp" data-extra="${n}"></div>`).join('')}
          </div></div>
      </div>
      <div class="sr-dialog-foot">
        <span class="sr-muted" id="rf_status">${it.report_status === 'none' ? 'ยังไม่เคยบันทึก' : 'บันทึกล่าสุด ' + esc(it.reported_at ? new Date(it.reported_at).toLocaleString('th-TH') : '')}</span>
        <span class="grow"></span>
        <button class="sr-btn" data-act="clear"><i class="fa-solid fa-eraser"></i> ล้าง</button>
        <button class="sr-btn" data-act="save"><i class="fa-solid fa-floppy-disk"></i> บันทึก</button>
        <button class="sr-btn accent" data-act="print"><i class="fa-solid fa-print"></i> พิมพ์ปิดหมาย</button>
        <button class="sr-btn primary" data-act="saveprint"><i class="fa-solid fa-file-word"></i> บันทึกและพิมพ์</button>
      </div></div>`;
    document.body.appendChild(wrap);
    document.body.style.overflow = 'hidden';
    const close = () => { wrap.remove(); document.body.style.overflow = ''; };
    const g = (k) => wrap.querySelector('#rf_' + k);

    let touchedRc = false;
    // วันที่ส่งหมาย: ตามภาพที่ติ๊กเลือก / ไฟล์ภาพที่แนบเพิ่ม (จนกว่าจะแก้เอง)
    let touchedServe = Boolean(it.report && it.report.serve_date);
    const sd = g('serve_date');
    if (sd) sd.addEventListener('input', () => { touchedServe = true; });
    const setServe = (d, why) => {
      if (!sd || touchedServe || !d || isNaN(d)) return;
      sd.value = L.toIso(d);
      sd.title = why || '';
      sd.style.background = '#ecfeff'; setTimeout(() => { sd.style.background = ''; }, 1500);
      serveCheck();
    };
    // v2.11.0: เทียบวันที่ส่งหมายกับวันที่บนลายน้ำของภาพที่เลือก
    const serveNote = document.createElement('div'); serveNote.className = 'sr-muted'; serveNote.id = 'rf_serve_note';
    if (sd && sd.parentNode) sd.parentNode.appendChild(serveNote);
    const serveCheck = () => {
      if (!sd) return;
      const ids = $$('input[data-photo]', wrap).filter((x) => x.checked).map((x) => x.dataset.photo);
      const wm = photoServeIso({ photo_ids: ids }, ids.length ? null : it);
      if (!wm) { serveNote.innerHTML = ''; return; }
      if (sd.value === wm) { serveNote.innerHTML = '<span style="color:#166534"><i class="fa-solid fa-check"></i> ตรงกับวันที่บนภาพ</span>'; return; }
      serveNote.innerHTML = `<span style="color:#b45309"><i class="fa-solid fa-triangle-exclamation"></i> วันที่บนภาพ ${esc(L.thaiDateShort(wm))}</span> <button type="button" class="sr-btn sm" id="rf_serve_fix">ใช้วันที่บนภาพ</button>`;
      serveNote.querySelector('#rf_serve_fix').onclick = () => { sd.value = wm; touchedServe = true; serveCheck(); sd.dispatchEvent(new Event('change', { bubbles: true })); };
    };
    if (sd) sd.addEventListener('change', serveCheck);
    wrap.addEventListener('change', (e) => { if (e.target.matches && e.target.matches('input[data-photo]')) setTimeout(serveCheck, 0); });
    setTimeout(serveCheck, 0);
    wrap.addEventListener('change', async (e) => {
      const el = e.target;
      if (el.matches && el.matches('input[data-photo]') && el.checked) {
        const p = allPhotos().find((x) => x && x.id === el.dataset.photo);
        if (p && p.time) setServe(new Date(p.time), 'จากภาพส่งหมายที่เลือก');
      }
      if (el.matches && el.matches('input[data-extra]') && el.files && el.files[0] && !photosForIssued(it).some((p) => !p.noPhoto)) {
        // v2.7.6: หมายนี้ยังไม่มีภาพในตารางประวัติ → บันทึกภาพนี้เข้าตารางประวัติส่งหมายให้อัตโนมัติ แล้วใช้เป็นภาพแนบท้าย
        const f = el.files[0];
        const lab = el.closest('.sr-field') && el.closest('.sr-field').querySelector('label');
        if (lab) lab.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังตรวจภาพและบันทึกเข้าตารางประวัติ…';
        const got = await autoUploadIssuedPhoto(it, f).catch(() => null);
        if (got && got.photoId) {
          el.value = '';
          if (lab) lab.textContent = 'ชื่อเอกสาร / ภาพเพิ่มเติม ' + el.dataset.extra;
          const sel = $$('input[data-photo]:checked', wrap).map((x) => x.dataset.photo); sel.unshift(got.photoId);
          const list = photosForIssued(it);
          wrap.querySelector('#rf_photos').innerHTML = photosHtml(list, sel);
          const np = list.find((p) => p.id === got.photoId);
          if (np && np.time) setServe(new Date(np.time), 'จากภาพส่งหมายที่แนบ');
          return;
        }
        if (lab) lab.textContent = 'ชื่อเอกสาร / ภาพเพิ่มเติม ' + el.dataset.extra;
      }
      if (el.matches && el.matches('input[data-extra]') && el.files && el.files[0] && window.SLTS && SLTS.geo && SLTS.geo.readPhotoDate) {
        try { const r = await SLTS.geo.readPhotoDate(el.files[0]); if (r && r.source !== 'file') setServe(r.date, 'จากวันที่ในภาพที่แนบ'); } catch (_) {}
      }
    });
    const refresh = () => {
      const code = g('result_code').value; const notice = L.isNoticeResult(code);
      wrap.querySelector('#rf_tpl').textContent = 'แบบ: ' + L.TEMPLATE_LABELS[L.templateFor(it.kind, code)];
      $$('.rf-normal', wrap).forEach((el) => { el.style.display = notice ? 'none' : ''; });
      $$('.rf-notice', wrap).forEach((el) => { el.style.display = notice ? '' : 'none'; });
      const paid = g('money_type').value === 'paid';
      $$('.rf-paid', wrap).forEach((el) => { el.style.display = paid ? '' : 'none'; });
      { // วันที่รับเงิน (ใบสำคัญรับเงิน): ใช้เฉพาะหมายเงิน — หมายฟรีปิดไว้และไม่กรอกวันที่
        const rd = g('receipt_date');
        if (rd) {
          rd.disabled = !paid;
          rd.title = paid ? '' : 'หมายฟรีไม่ต้องระบุวันที่รับเงิน';
          if (!paid) rd.value = ''; else if (!rd.value) rd.value = L.todayIso();
        }
      }
      $$('.rf-free', wrap).forEach((el) => { el.style.display = paid ? 'none' : ''; });
      g('claim_box').style.display = paid ? 'none' : '';
      {
        const ef = ((wrap.querySelector('input[name="rf_rcpt_type"]:checked') || {}).value) === 'efiling';
        wrap.querySelector('#rcBookPre').style.display = ef ? '' : 'none';
        wrap.querySelector('#rcNoPre').style.display = ef ? '' : 'none';
        const bi = g('rcpt_book_in'); const ni = g('rcpt_no_in');
        bi.maxLength = ef ? 4 : 7; ni.maxLength = ef ? 6 : 7;
        bi.placeholder = ef ? String(L.fiscalYearBE(new Date())) : 'เช่น 97335'; ni.placeholder = ef ? '000912' : 'เช่น 310';
        const n = L.normReceipt(ef ? 'efiling' : 'pink', bi.value, ni.value);
        const doc = L.receiptDocText(n.type, n.book, n.no);
        const last = ((R.boot && R.boot.rcptLast) || {})[n.type];
        wrap.querySelector('#rcHint').innerHTML = `${n.book || n.no ? `บนใบเสร็จ: <b>${ef ? 'เล่มที่ ' + esc(n.book) + ' เลขที่ ' + esc(n.no) : 'เล่มที่ ' + esc(n.book) + ' เลขที่ ' + esc(n.no)}</b> · ในแบบรายงาน: <b>${esc(doc)}</b>` : 'กรอกเล่มที่และเลขที่ใบเสร็จ'}`
          + `${v.rcpt_hint && !touchedRc ? ` · <span style="color:#b45309">${esc(v.rcpt_hint)} — ตรวจกับใบเสร็จจริง</span>` : ''}${last ? ` · ล่าสุดของคุณ (${ef ? 'e-Filing' : 'ชมพู'}): ${esc(last.book)} / ${esc(last.no)}` : ''}`
          + `${L.isEfilingCase(it) !== ef ? ` <span class="sr-chip warn">เลขคดีนี้ปกติใช้ใบเสร็จ${L.isEfilingCase(it) ? ' e-Filing' : 'ชมพู'}</span>` : ''}`;
      }
      if (!paid && it.money_type !== 'paid') {
        const mode = (wrap.querySelector('input[name="rf_claim"]:checked') || {}).value || 'none';
        const p = claimPlan(claimScope(it), { id: it.id, fc: { mode, at: claimChoice(it).at || new Date().toISOString() } }).get(it.id);
        const h = p && p.blockedBy ? R.issued.find((x) => x.id === p.blockedBy) : null;
        g('claim_rule').innerHTML = h ? `<span style="color:#b45309">บ้านเลขที่ หมู่ ตำบล อำเภอ จังหวัดเดียวกับ ${esc(claimLabel(h))} ซึ่งเบิกแล้ว — เบิกได้หมายเดียว</span>`
          : p && p.eff === 'half' ? (p.villageCount >= 2 ? `หมู่บ้านเดียวกันเบิก ${p.villageCount} หมาย → เบิกครึ่งหนึ่งทุกหมาย (อัตราเต็ม ${L.money2(p.base)})` : `เลือกเบิกครึ่งหนึ่ง (อัตราเต็ม ${L.money2(p.base)})`)
          : p && p.eff === 'full' ? `เบิกเต็มอัตรา ${L.money2(p.base)} บาท — ถ้าเลือกเบิกหมายอื่นในหมู่บ้านเดียวกันเพิ่ม จะปรับเป็นครึ่งหนึ่งทั้งหมด` : '';
      }
      const claim = ((wrap.querySelector('input[name="rf_claim"]:checked') || {}).value || 'none') !== 'none';
      const r = collect();
      const m = L.computeMoney(r);
      g('money_preview').innerHTML = paid
        ? `<b>หมายเงิน</b> ค่าบริการส่งครั้งนี้ <b>${L.money2(m.amount)}</b> บาท (${esc(L.bahtText(m.amount))}) · โดยตัดจ่ายจากเงินของ: <b>${esc(m.source1 || '— ระบุใบเสร็จ —')}</b>${it.kind === 'T' ? ` · ใบสำคัญรับเงิน: ตัดจ่ายจากเงินของ <b>${esc(m.source2 || '—')}</b>` : ''}`
        : (claim ? `<b>หมายฟรี — เบิก</b> ค่าบริการส่งครั้งนี้ <b>${L.money2(m.amount)}</b> บาท (${esc(L.bahtText(m.amount))}) · โดยตัดจ่ายจากเงินของ <b>เงินงบประมาณ</b>${m.amount ? '' : ' <span class="sr-chip red">ไม่พบอัตราหมายฟรีของตำบลนี้ — กรุณากรอกจำนวนเงิน</span>'}`
          : '<b>หมายฟรี — ไม่เบิก</b> ช่องจำนวนเงิน, "โดยตัดจ่ายจากเงินของ" และจำนวนเงินตัวหนังสือ จะเว้นว่างไว้');
    };
    function collect() {
      const r = Object.assign({}, v);
      $$('[id^="rf_"]', wrap).forEach((el) => {
        const k = el.id.slice(3);
        if (el.tagName === 'DATALIST' || !(k in v || ['inspector_id', 'payer_id', 'inspector_acting'].includes(k))) return;
        r[k] = el.type === 'checkbox' ? el.checked : el.value;
      });
      r.result_text = L.resultText(r.result_code);
      if (r.file_type === 'court') { r.court_note = r.resend_to; }
      {
        const t = ((wrap.querySelector('input[name="rf_rcpt_type"]:checked') || {}).value) === 'efiling' ? 'efiling' : 'pink';
        const n = L.normReceipt(t, g('rcpt_book_in').value, g('rcpt_no_in').value);
        r.rcpt_type = t; r.rcpt_book = n.book; r.rcpt_no = n.no;
        r.receipt_ref = L.receiptDocText(t, n.book, n.no);
        delete r.rcpt_hint;
      }
      r.claim_mode = (wrap.querySelector('input[name="rf_claim"]:checked') || {}).value || 'none';
      r.claim = r.claim_mode !== 'none';
      r.posting_choice = (wrap.querySelector('input[name="rf_posting"]:checked') || {}).value || '2';
      r.claim_amount = Number(r.claim_amount) || 0; r.amount = Number(r.amount) || 0;
      const insp = signers('inspector').find((s) => String(s.id) === String(r.inspector_id));
      r.inspector_name = insp ? insp.full_name : '';
      const pay = signers('payer').find((s) => String(s.id) === String(r.payer_id));
      r.payer_name = pay ? pay.full_name : '';
      r.photo_ids = $$('input[data-photo]', wrap).filter((x) => x.checked).map((x) => x.dataset.photo);
      r.kind = it.kind;
      return r;
    }
    // ผลการส่งหมายเพิ่มเติม → ผลการปิดหมาย (หน้า 2) = "อื่นๆ" + ข้อ 5: "<ผลการส่งหมาย> เพราะ <ข้อความเพิ่มเติม>"
    let autoOther = L.otherFromResult(v.result_code, v.result_extra);
    let autoPostPrev = null;
    const syncOther = () => {
      const ex = g('result_extra'); const ot = g('other_text'); if (!ex || !ot) return;
      const next = L.otherFromResult(g('result_code').value, ex.value);
      const r5 = wrap.querySelector('input[name="rf_posting"][value="5"]');
      if (next) {
        if (!ot.value.trim() || ot.value === autoOther) ot.value = next;
        if (r5 && !r5.checked) { autoPostPrev = (wrap.querySelector('input[name="rf_posting"]:checked') || {}).value || '2'; r5.checked = true; r5.dispatchEvent(new Event('change', { bubbles: true })); }
      } else if (ot.value === autoOther) {
        ot.value = '';
        if (autoPostPrev && r5 && r5.checked) { const b = wrap.querySelector(`input[name="rf_posting"][value="${autoPostPrev}"]`); if (b) { b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); } }
        autoPostPrev = null;
      }
      autoOther = next;
    };
    wrap.addEventListener('input', (e) => {
      if (e.target.id === 'rf_result_extra') syncOther();
      // พิมพ์/วางข้อความในช่อง อื่นๆ (ข้อ 5) → ติ๊ก "อื่นๆ" ทันที
      if (e.target.id === 'rf_other_text' && e.target.value.trim()) {
        const r5 = wrap.querySelector('input[name="rf_posting"][value="5"]');
        if (r5 && !r5.checked) { r5.checked = true; r5.dispatchEvent(new Event('change', { bubbles: true })); }
        autoPostPrev = null;
      }
    });
    // เปิดแบบฟอร์มที่มีผลการส่งหมายเพิ่มเติมอยู่แล้ว แต่ข้อ 5 ยังว่าง → เติมให้
    if (v.result_extra && !String(v.other_text || '').trim()) { autoOther = ''; syncOther(); }
    wrap.addEventListener('change', (e) => { if (e.target.id === 'rf_result_code' || e.target.id === 'rf_result_extra') syncOther(); });
    // ส่งไม่ได้ / อื่นๆ → ประเภทการส่งหมาย = "เห็นควรเสนอศาลเพื่อมีคำสั่ง" (หมายศาล/หมายประกาศ; หมาย ต. ไม่มีช่องนี้)
    let autoCourt = false;
    const syncCourt = () => {
      const ft = g('file_type'); if (!ft || it.kind === 'T') return;
      if (v.file_type_manual === true || v.file_type_manual === 'true') return;
      const need = L.needsCourtOrder((g('result_code') || {}).value);
      if (need && ft.value === 'file') { ft.value = 'court'; autoCourt = true; }
      else if (!need && autoCourt && ft.value === 'court') { ft.value = 'file'; autoCourt = false; }
    };
    syncCourt();
    wrap.addEventListener('change', (e) => {
      if (e.target.id === 'rf_result_code') syncCourt();
      if (e.target.id === 'rf_file_type') { v.file_type_manual = true; autoCourt = false; }
    });
    // ผลการส่งที่ไม่ต้องมีภาพ → บอกผู้ใช้ (ไม่ต้องติ๊กยืนยันก็ได้)
    const npHint = () => {
      const h = wrap.querySelector('#rf_np_hint'); if (!h) return;
      const code = (g('result_code') || {}).value; const ex = (g('result_extra') || {}).value;
      h.textContent = photoWaived({ result_code: code, result_extra: ex }) ? '· ผลการส่งหมายนี้ถือว่าไม่ต้องมีภาพอยู่แล้ว' : '';
    };
    npHint();
    wrap.addEventListener('change', (e) => { if (e.target.id === 'rf_result_code') npHint(); });
    wrap.addEventListener('input', (e) => { if (e.target.id === 'rf_result_extra') npHint(); });
    wrap.addEventListener('input', (e) => {
      if (e.target.id === 'rf_rcpt_book_in' || e.target.id === 'rf_rcpt_no_in') {
        touchedRc = true;
        const c = e.target.value.replace(/[๐-๙]/g, (x) => '๐๑๒๓๔๕๖๗๘๙'.indexOf(x)).replace(/\D+/g, '');
        if (c !== e.target.value) e.target.value = c;
      }
      refresh();
    });
    wrap.addEventListener('focusout', (e) => {
      const ef = ((wrap.querySelector('input[name="rf_rcpt_type"]:checked') || {}).value) === 'efiling';
      if (ef && e.target.id === 'rf_rcpt_no_in' && e.target.value) { e.target.value = e.target.value.padStart(6, '0'); refresh(); }
    });
    wrap.addEventListener('click', async (e) => {
      if (e.target.closest('#rcScan')) {
        const st = g('rcScanSt') || wrap.querySelector('#rcScanSt');
        const show = (html, cls) => { st.hidden = false; st.className = 'rc-scan-st ' + (cls || ''); st.innerHTML = html; };
        const got = await scanReceiptFor(it, (t) => show(`<i class="fa-solid fa-spinner fa-spin"></i> ${esc(t)}`));
        if (!got) { st.hidden = true; return; }
        if (got.error) { show(`<i class="fa-solid fa-triangle-exclamation"></i> ${esc(got.error)}`, 'bad'); return; }
        const a = got.parsed;
        const ef = got.type === 'efiling';
        const radio = wrap.querySelector(`input[name="rf_rcpt_type"][value="${ef ? 'efiling' : 'pink'}"]`);
        if (radio && !radio.checked) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
        if (a.book) g('rcpt_book_in').value = String(a.book).replace(/\D+/g, '');
        if (a.no) g('rcpt_no_in').value = String(a.no).replace(/\D+/g, '');
        if (a.dateIso) {
          ['receipt_date', 'issue_date'].forEach((k) => { const el = g(k); if (el) { el.value = a.dateIso; el.dispatchEvent(new Event('change', { bubbles: true })); } });
        }
        touchedRc = true; refresh();
        const warn = (a.warn || []).concat(got.caseOk ? [] : [`เลขคดีบนใบเสร็จ "${a.caseText || '?'}" ไม่ตรงกับหมายนี้ — ตรวจว่าเลือกใบเสร็จถูกใบ`]);
        show(`<img src="${got.thumb}" alt="" title="กดเพื่อดูใบเสร็จทั้งหน้า" data-rc-full>
          <div><b>อ่านใบเสร็จแล้ว</b> (${ef ? 'e-Filing' : 'ใบเสร็จชมพู'}) · เล่มที่ <b>${esc(a.book || '?')}</b> เลขที่ <b>${esc(a.no || '?')}</b> · เลขคดี ${esc(a.caseText || '?')}
          · วันที่ <b>${a.dateIso ? esc(thDay(L.parseIso(a.dateIso))) : '?'}</b>${a.dateIso ? ' → ใส่เป็นวันที่จ่ายหมายและวันที่รับเงินแล้ว' : ' — กรอกวันที่จ่ายหมายเอง'}
          ${warn.length ? `<div>${warn.map((w) => `<span class="sr-chip warn">${esc(w)}</span>`).join(' ')}</div>` : ''}</div>`, warn.length ? 'warn' : 'ok');
        st.querySelector('[data-rc-full]').onclick = () => { const w = window.open('', '_blank'); if (w) { w.document.write(`<img src="${got.full}" style="max-width:100%">`); w.document.close(); } };
        return;
      }
      if (!e.target.closest('#rcNext')) return;
      const ef = ((wrap.querySelector('input[name="rf_rcpt_type"]:checked') || {}).value) === 'efiling';
      const d0 = receiptDefaults(Object.assign({}, it, ef ? { kind: 'LOCAL', t_no: '', black_no: 'E' } : { kind: 'T' }), '');
      if (d0.rcpt_book) g('rcpt_book_in').value = d0.rcpt_book.replace(/\D+/g, '');
      g('rcpt_no_in').value = String(d0.rcpt_no || '').replace(/\D+/g, '');
      if (!d0.rcpt_no) toast('info', 'ยังไม่มีเลขล่าสุดของใบเสร็จแบบนี้ — กรอกเลขที่เอง');
      touchedRc = true; refresh();
    });
    wrap.addEventListener('change', (e) => {
      if (e.target.id === 'rf_inspector_id') {
        const s = signers('inspector').find((x) => String(x.id) === e.target.value);
        if (s) { g('inspector_position').value = s.position; g('inspector_acting').checked = !!s.acting; g('inspector_title').value = s.acting_title || settings().director_title || ''; }
      }
      if (e.target.id === 'rf_payer_id') {
        const s = signers('payer').find((x) => String(x.id) === e.target.value);
        if (s) g('payer_position').value = s.position;
      }
      if (e.target.id === 'rf_district' && !g('postcode').value) g('postcode').value = L.postcodeFor(e.target.value);
      if (e.target.name === 'rf_rcpt_type') {
        touchedRc = true;
        const t = e.target.value;
        const last = ((R.boot && R.boot.rcptLast) || {})[t];
        if (t === 'efiling') {
          const fy = String(L.fiscalYearBE(new Date()));
          g('rcpt_book_in').value = fy;
          g('rcpt_no_in').value = last && last.book === 'D' + fy ? L.nextReceiptNo(t, last.no).replace(/\D+/g, '') : '';
        } else {
          g('rcpt_book_in').value = last ? String(last.book).replace(/\D+/g, '') : '';
          g('rcpt_no_in').value = last ? L.nextReceiptNo(t, last.no) : '';
        }
      }
      if (e.target.name === 'rf_claim' && it.money_type !== 'paid') {
        const p = claimPlan(claimScope(it), { id: it.id, fc: { mode: e.target.value, at: claimChoice(it).at || new Date().toISOString() } }).get(it.id);
        if (p && p.base) g('claim_amount').value = p.amount;
      }
      refresh();
    });
    wrap.addEventListener('click', async (e) => {
      if (e.target.closest('[data-close]')) return close();
      const z = e.target.closest('[data-zoom]'); if (z) { e.preventDefault(); return viewPhoto(z.dataset.zoom); }
      const add = e.target.closest('[data-add-signer]');
      if (add) {
        const kind = add.dataset.addSigner;
        const created = await signerDialog({ kind });
        if (created) {
          await ensureBoot(true);
          const sel = g(kind + '_id'); sel.innerHTML = `<option value="">— เลือก —</option>${signerOptions(kind, created)}`;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
      const del = e.target.closest('[data-photo-del]');
      if (del) {
        e.preventDefault(); e.stopPropagation();
        const pid = del.dataset.photoDel;
        const sel = $$('input[data-photo]:checked', wrap).map((x) => x.dataset.photo).filter((x) => x !== pid);
        const ok = await removeReportPhoto(it, pid);
        if (!ok) return;
        const list = $$('input[data-photo]', wrap).map((x) => allPhotos().find((p) => p.id === x.dataset.photo)).filter((p) => p && p.id !== pid);
        wrap.querySelector('#rf_photos').innerHTML = photosHtml(list, sel);
        return;
      }
      const act = e.target.closest('[data-act]'); if (!act) return;
      if (act.dataset.act === 'attach') {
        const got = await attachPhoto(it); if (!got) return;
        const sel = $$('input[data-photo]:checked', wrap).map((x) => x.dataset.photo);
        if (got.photoId) sel.unshift(got.photoId);
        const list = photosForIssued(it);
        sel.forEach((pid) => { if (!list.some((p) => p.id === pid)) { const p = allPhotos().find((x) => x && x.id === pid); if (p) list.push(p); } });
        wrap.querySelector('#rf_photos').innerHTML = photosHtml(list, sel);
        const np = got.photoId && list.find((p) => p.id === got.photoId);
        if (np && np.time) setServe(new Date(np.time), 'จากภาพส่งหมายที่แนบ');
        return;
      }
      const r = collect();
      if (act.dataset.act === 'clear') {
        const ok = await Swal.fire({ icon: 'question', title: 'ล้างข้อมูลที่กรอก?', text: 'กลับไปใช้ค่าเริ่มต้นจากบัญชีจ่ายหมาย', showCancelButton: true, confirmButtonText: 'ล้าง', cancelButtonText: 'ยกเลิก' });
        if (ok.isConfirmed) { close(); openReportForm(id, { reset: true }); }
        return;
      }
      // v2.11.0: วันที่ส่งหมายต้องตรงกับวันที่บนลายน้ำของภาพ (กันรายงานผิดวัน)
      const wmIso = photoServeIso(r, it);
      if (wmIso && r.serve_date && r.serve_date !== wmIso && !r.serve_date_ok) {
        const q = await Swal.fire({ icon: 'warning', title: 'วันที่ส่งหมายไม่ตรงกับภาพ',
          html: `วันที่ส่งหมายที่กรอก: <b>${esc(L.thaiDateText(r.serve_date))}</b><br>วันที่บนลายน้ำของภาพ: <b>${esc(L.thaiDateText(wmIso))}</b>`,
          showDenyButton: true, showCancelButton: true, confirmButtonText: 'ใช้วันที่บนภาพ', denyButtonText: 'ยืนยันวันที่ที่กรอก', cancelButtonText: 'กลับไปแก้ไข' });
        if (q.isDismissed) return;
        if (q.isConfirmed) { r.serve_date = wmIso; const sdi = wrap.querySelector('#rf_serve_date'); if (sdi) sdi.value = wmIso; }
        else r.serve_date_ok = true;
      }
      const problems = validate(r);
      if (problems.length && act.dataset.act !== 'save') {
        const ok = await Swal.fire({ icon: 'warning', title: 'ข้อมูลยังไม่ครบ', html: problems.map(esc).join('<br>') + '<br><br>ต้องการพิมพ์ต่อหรือไม่?', showCancelButton: true, confirmButtonText: 'พิมพ์ต่อ', cancelButtonText: 'กลับไปแก้ไข' });
        if (!ok.isConfirmed) return;
      }
      // จำค่าที่ใช้บ่อย
      LS.set(profileKey(), Object.assign(profile(), { name: r.reporter_name, position: r.reporter_position }));
      if (r.origin_court) LS.set('sr_origin_courts', Array.from(new Set([r.origin_court, ...LS.get('sr_origin_courts', [])])).slice(0, 40));
      try {
        if ((act.dataset.act === 'save' || act.dataset.act === 'saveprint') && r.money_type !== 'paid') {
          const res = await setFreeClaim(it, r.claim_mode || 'none');
          if (!res) return;
          if (res.base) r.claim_amount = res.amount; // ไม่พบอัตรา → ใช้จำนวนที่กรอกเอง
          r.claim = res.mode !== 'none'; r.claim_mode = res.mode;
        }
        if (act.dataset.act === 'save' || act.dataset.act === 'saveprint') {
          const out = await api('sr_report_save', { id: it.id, report: stripReport(r), status: act.dataset.act === 'saveprint' ? 'printed' : 'saved' });
          // ภาพที่เลือกใช้ในรายงานนี้ → ผูกกับหมายนี้ (และผู้รับ) ในตารางประวัติ กันไปจับคู่กับผู้รับอื่น
          (r.photo_ids || []).forEach((pid) => {
            const p = allPhotos().find((x) => x.id === pid);
            if (p && p.rowId && p.issuedId !== it.id) { p.issuedId = it.id; photoIdx = null; p.recipient = p.recipient || it.recipient || ''; SLTS.api('link_issued', { recordId: p.rowId, issuedId: it.id }).catch(() => {}); }
          });
          it.report = stripReport(r); it.report_status = out.report_status; it.reported_at = new Date().toISOString();
          // รายการหมายอาจถูกโหลดใหม่ระหว่างเปิดแบบฟอร์ม (อัปเดตอัตโนมัติ) → อัปเดตรายการปัจจุบันด้วย ไม่ให้ใช้ข้อมูลเก่าตอนสร้าง Word รวม
          const cur = R.issued.find((x) => x.id === it.id);
          if (cur && cur !== it) { cur.report = it.report; cur.report_status = it.report_status; cur.reported_at = it.reported_at; }
          if (out.rcptLast && R.boot) R.boot.rcptLast = out.rcptLast;
          toast('success', 'บันทึกรายงานผลหมายแล้ว');
        }
        if (act.dataset.act === 'print' || act.dataset.act === 'saveprint') {
          const extra = $$('input[data-extra]', wrap).map((x) => x.files && x.files[0]).filter(Boolean);
          await generateWord(it, r, extra);
        }
        if (act.dataset.act !== 'print') { close(); if (R.sub === 'issued' && $('#srRows')) fillIssuedRows(); if (R.sub === 'flow') renderFlow(); refreshStats(); refreshUploadsCard(); }
      } catch (er) { done(); fail(er); }
    });
    refresh();
  }
  /** เก็บเฉพาะค่าที่กรอก (ไม่เก็บซ้ำข้อมูลพื้นฐานที่อยู่ในบัญชีจ่ายหมายแล้ว) */
  function stripReport(r) {
    const o = Object.assign({}, r);
    delete o.kind;
    return o;
  }
  /** v2.11.0: วันที่บนลายน้ำของภาพส่งหมายที่เลือก (ภาพแรกที่มีวันที่) → 'YYYY-MM-DD' หรือ '' */
  function photoServeIso(r, it) {
    const ids = (r && r.photo_ids) || [];
    let p = ids.map((pid) => allPhotos().find((x) => x && x.id === pid)).find((x) => x && !x.noPhoto && x.time);
    if (!p && it && !ids.length) p = photosForIssued(it).find((x) => !x.noPhoto && x.time);
    return p ? L.toIso(new Date(p.time)) : '';
  }
  function validate(r) {
    const p = [];
    if (r.issue_date && r.serve_date && r.issue_date > r.serve_date) p.push('วันที่จ่ายหมายต้องไม่หลังวันที่ส่งหมาย');
    if (!r.serve_date) p.push('• ยังไม่ได้ระบุวันที่ส่งหมาย');
    if (!r.result_code) p.push('• ยังไม่ได้เลือกผลการส่งหมาย');
    if (!r.reporter_position) p.push('• ยังไม่ได้ระบุตำแหน่งผู้บันทึกผลหมาย');
    if (!r.inspector_name) p.push('• ยังไม่ได้เลือกผู้ตรวจ');
    if (!r.payer_name) p.push('• ยังไม่ได้เลือกผู้จ่ายเงิน');
    if (r.kind === 'T' && !r.origin_court) p.push('• ยังไม่ได้ระบุศาลต้นทาง (หมาย ต.)');
    if (r.money_type === 'paid' && !r.amount) p.push('• หมายเงินยังไม่มีค่าบริการ');
    if (r.money_type === 'paid' && (!r.rcpt_book || !r.rcpt_no)) p.push('• หมายเงินยังไม่ได้กรอกเล่มที่/เลขที่ใบเสร็จ');
    if (r.money_type !== 'paid' && r.claim && !r.claim_amount) p.push('• หมายฟรีที่เบิกยังไม่มีอัตราเงิน');
    if (!(r.photo_ids || []).length && !photoWaived(r)) p.push('• ไม่มีภาพการส่งหมาย (เอกสารจะไม่มีภาพแนบท้าย) — ถ้าหมายนี้ไม่มีภาพจริง ให้ติ๊ก "ยืนยันว่าหมายนี้ไม่มีภาพประกอบ"');
    return p;
  }

  /**
   * v2.17.5: ราคาเบิกหมายฟรีตาม "บันทึกขอเบิก/ใบสำคัญรับเงิน" ที่จัดทำแล้ว → Map(issued_id → claim_rate)
   * ใช้ให้ใบรายงานหมาย (Word) แสดงยอดตรงกับที่ขอเบิกจริง — เดิมคำนวณใหม่ทุกครั้ง พอสิทธิ์บ้านเดียวกันย้ายไปหมายอื่น หมายที่ขอเบิกไปแล้วกลายเป็นไม่มียอด
   */
  async function freeMemoClaims(items) {
    await loadMemosFresh(60000);
    const ps = (items || []).filter((x) => x.money_type !== 'paid').flatMap((x) => [x.period_start, x.period_end]).filter(Boolean).sort();
    const lo = ps[0] || ''; const hi = ps[ps.length - 1] || '';
    const list = (R.memos || []).filter((m) => m.report_type !== 'paid' && (!lo || memoOverlaps(m, lo, hi)));
    R.memoItemsCache = R.memoItemsCache || {};
    const out = new Map();
    for (const m of list) {
      const key = `${m.id}|${m.updated_at || ''}|${m.item_count}|${m.total_amount}`;
      let c = R.memoItemsCache[m.id];
      if (!c || c.key !== key) {
        try { const g = await api('sr_memo_get', { id: m.id }); c = { key, items: g.items || [] }; R.memoItemsCache[m.id] = c; } catch (_) { continue; }
      }
      c.items.forEach((x) => { if (x.issued_id && Number(x.claim_rate) > 0) out.set(Number(x.issued_id), Number(x.claim_rate)); });
    }
    return out;
  }
  /** ใส่ยอดเบิกตามบันทึกขอเบิกให้รายงานหมายฟรี (ถ้าหมายนี้อยู่ในบันทึกพร้อมยอด) */
  function applyMemoClaim(it, r, claims) {
    if (it.money_type === 'paid' || !claims) return r;
    const amt = claims.get(Number(it.id));
    if (!(amt > 0)) return r;
    return Object.assign({}, r, { claim: true, claim_mode: r.claim_mode && r.claim_mode !== 'none' ? r.claim_mode : 'full', claim_amount: amt });
  }
  /** สร้างไฟล์ Word จากแม่แบบ + ภาพแนบท้าย แล้วดาวน์โหลด */
  async function buildWord(it, r, extraFiles, claims) {
    if (it.money_type !== 'paid') { if (claims === undefined) claims = await freeMemoClaims([it]).catch(() => null); r = applyMemoClaim(it, r, claims); }
    const name = L.templateFor(it.kind, r.result_code);
    const tpl = await template(name);
    const imgs = [];
    for (const pid of r.photo_ids || []) {
      if (!allPhotos().some((x) => x.id === pid)) continue; // ภาพถูกลบ/เอาออกไปแล้ว
      const im = await photoBytes(pid).catch(() => null); if (im) imgs.push(im);
    }
    // v2.11.0: ภาพที่เลือกไว้ถูกแทนด้วยภาพใหม่ (ถ่ายซ้ำ) → ใช้ภาพปัจจุบันของหมายนี้
    if (!imgs.length && (r.photo_ids || []).length && !photoWaived(r)) {
      const cur = photosForIssued(it).find((x) => !x.noPhoto);
      const im = cur ? await photoBytes(cur.id).catch(() => null) : null; if (im) imgs.push(im);
    }
    for (const f of extraFiles || []) imgs.push(await normalizeImage(f));
    const data = L.buildDocData(Object.assign({}, it, r, { kind: it.kind }), { arabic: arabicDocs() });
    const selPh = (r.photo_ids || []).map((pid) => allPhotos().find((x) => x && x.id === pid)).find(Boolean) || photosForIssued(it)[0];
    // เซ็นรับ (รับเอง/รับแทน): ไม่มีบันทึกการปิดหมาย — มีภาพพิกัด = หน้า 2 เฉพาะ "แผนที่" + ภาพ, ไม่มีภาพ = ไม่มีหน้า 2
    const page2 = L.page2Mode(r.result_code, imgs.length);
    return { blob: await DOCX.fillReportDocx(tpl, data, imgs, { page2 }), fileName: L.docFileName(Object.assign({}, it, r), selPh && selPh.caseNo) };
  }
  async function generateWord(it, r, extraFiles) {
    busy('กำลังสร้างไฟล์ Word...');
    try {
      const { blob, fileName } = await buildWord(it, r, extraFiles);
      done(); downloadBlob(blob, fileName);
      toast('success', 'ดาวน์โหลดไฟล์ Word แล้ว');
    } catch (e) { done(); throw e; }
  }
  async function quickWord(id) {
    const it = R.issued.find((x) => x.id === id);
    if (!it || !it.report) return openReportForm(id);
    try { await generateWord(it, defaultsFor(it)); } catch (e) { fail(e); }
  }
  /**
   * ดาวน์โหลด Word หลายหมาย
   *  - แยกไฟล์ (.zip) — ค่าเริ่มต้น
   *  - รวมเป็นไฟล์เดียว (.docx) — เลือกจำนวนชุดต่อหมาย (เช่น 2 ชุด) และให้ทุกชุดเริ่มหน้าคี่ สำหรับสั่งพิมพ์หน้าคู่ครั้งเดียว
   */
  async function bulkWord(ids) {
    // ใช้ข้อมูลรายงานล่าสุดจากเซิร์ฟเวอร์เสมอ (เลขหนังสือส่ง ฯลฯ ที่เพิ่งบันทึก)
    try { busy('กำลังเตรียมข้อมูลรายงาน...'); await loadIssued(); } catch (_) { /* ใช้ข้อมูลในเครื่อง */ } finally { done(); }
    const list = ids.map((id) => R.issued.find((x) => x.id === id)).filter(Boolean);
    if (!list.length) return;
    let pref = {}; try { pref = JSON.parse(localStorage.getItem('slts_sr_bulkword') || '{}') || {}; } catch (_) {}
    const mode0 = pref.mode === 'merge' ? 'merge' : 'zip'; const copies0 = Number(pref.copies) || 2; const odd0 = pref.odd !== false;
    const scope0 = ['all', 'paid', 'free', 'split'].includes(pref.scope) ? pref.scope : 'all';
    const nPaid = list.filter((x) => x.money_type === 'paid').length; const nFree = list.length - nPaid;
    const notReady = list.filter((x) => !x.report);
    const ch = await Swal.fire({
      title: `ดาวน์โหลด Word ${list.length} หมาย`, width: 640, showCancelButton: true, confirmButtonText: '<i class="fa-solid fa-file-arrow-down"></i> สร้างไฟล์', cancelButtonText: 'ยกเลิก',
      html: `<div style="text-align:left;font-size:14px;line-height:1.7">
        <label style="display:flex;gap:8px;align-items:flex-start;padding:8px;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:6px"><input type="radio" name="bw_mode" value="zip" ${mode0 === 'zip' ? 'checked' : ''}><span><b>แยกไฟล์ (หมายละไฟล์) — .zip</b><br><span class="sr-muted">แบบเดิม</span></span></label>
        <label style="display:flex;gap:8px;align-items:flex-start;padding:8px;border:1px solid #e2e8f0;border-radius:10px"><input type="radio" name="bw_mode" value="merge" ${mode0 === 'merge' ? 'checked' : ''}><span><b>รวมเป็นไฟล์เดียว — .docx</b><br><span class="sr-muted">สั่งพิมพ์ทั้งหมดได้ในครั้งเดียว</span>
          <div id="bw_opts" style="margin-top:6px">
            <div>จำนวนชุดต่อหมาย <select id="bw_copies" class="sr-select" style="width:auto;display:inline-block;padding:3px 8px">${[1, 2, 3].map((n) => `<option value="${n}" ${n === copies0 ? 'selected' : ''}>${n} ชุด</option>`).join('')}</select></div>
            <div style="margin-top:4px">หมายที่รวม <select id="bw_scope" class="sr-select" style="width:auto;display:inline-block;padding:3px 8px">
              <option value="all" ${scope0 === 'all' ? 'selected' : ''}>รวมทั้งหมด ${list.length} หมาย (ไฟล์เดียว)</option>
              <option value="paid" ${scope0 === 'paid' ? 'selected' : ''} ${nPaid ? '' : 'disabled'}>เฉพาะหมายเงิน ${nPaid} หมาย</option>
              <option value="free" ${scope0 === 'free' ? 'selected' : ''} ${nFree ? '' : 'disabled'}>เฉพาะหมายฟรี ${nFree} หมาย</option>
              <option value="split" ${scope0 === 'split' ? 'selected' : ''} ${nPaid && nFree ? '' : 'disabled'}>แยก 2 ไฟล์: หมายเงิน + หมายฟรี</option></select></div>
            <label style="display:flex;gap:6px;align-items:flex-start;margin-top:4px"><input type="checkbox" id="bw_odd" ${odd0 ? 'checked' : ''}><span>ให้ทุกชุดเริ่มที่หน้าคี่ (ด้านหน้ากระดาษ) สำหรับพิมพ์หน้าคู่<br><span class="sr-muted">หมายที่มีหน้าเดียว ระบบเว้นหน้าว่างด้านหลังให้ ชุดถัดไปจะไม่พิมพ์ทับด้านหลัง</span></span></label>
          </div></span></label>
        ${notReady.length ? `<div class="sr-chip warn" style="margin-top:8px;white-space:normal">มี ${notReady.length} หมายยังไม่ได้กรอกรายงาน — จะใช้ค่าเริ่มต้นจากบัญชีจ่ายหมาย (ตรวจทานก่อนส่งศาล)</div>` : ''}</div>`,
      preConfirm: () => ({ mode: (document.querySelector('input[name="bw_mode"]:checked') || {}).value || 'zip', copies: Number($('#bw_copies').value) || 1, odd: $('#bw_odd').checked, scope: $('#bw_scope').value || 'all' }),
    });
    if (!ch.isConfirmed || !ch.value) return;
    const o = ch.value;
    try { localStorage.setItem('slts_sr_bulkword', JSON.stringify(o)); } catch (_) {}
    const merge = o.mode === 'merge';
    const isPaid = (x) => x.money_type === 'paid';
    const work = merge && o.scope === 'paid' ? list.filter(isPaid) : merge && o.scope === 'free' ? list.filter((x) => !isPaid(x)) : list;
    if (!work.length) return toast('info', 'ไม่มีหมายตามที่เลือก');
    busy(`กำลังสร้างไฟล์ Word ${work.length} รายการ...`);
    try {
      const built = [];
      const memoClaims = work.some((x) => x.money_type !== 'paid') ? await freeMemoClaims(work).catch(() => null) : null; // v2.17.5
      for (let i = 0; i < work.length; i++) {
        Swal.update({ title: `กำลังสร้างไฟล์ Word (${i + 1}/${work.length})...` }); Swal.showLoading();
        built.push(Object.assign({ it: work[i] }, await buildWord(work[i], defaultsFor(work[i]), null, memoClaims)));
      }
      if (merge) {
        Swal.update({ title: 'กำลังรวมเป็นไฟล์เดียว...' }); Swal.showLoading();
        const mergeOf = async (arr) => { const parts = []; arr.forEach((b) => { for (let k = 0; k < o.copies; k++) parts.push(b.blob); }); return DOCX.mergeDocx(parts, { oddPage: o.odd }); };
        const nm = (label, n) => `รายงานผลหมาย_${label}_${n}หมาย_${o.copies}ชุด_${L.todayIso()}.docx`;
        if (o.scope === 'split') {
          const paid = built.filter((b) => isPaid(b.it)); const free = built.filter((b) => !isPaid(b.it));
          if (paid.length) downloadBlob(await mergeOf(paid), nm('หมายเงิน', paid.length));
          if (free.length) { await new Promise((r) => setTimeout(r, 600)); downloadBlob(await mergeOf(free), nm('หมายฟรี', free.length)); }
          done(); toast('success', `รวมไฟล์แล้ว: หมายเงิน ${paid.length} หมาย / หมายฟรี ${free.length} หมาย`);
          return;
        }
        const label = { all: 'รวม', paid: 'หมายเงิน', free: 'หมายฟรี' }[o.scope] || 'รวม';
        const out = await mergeOf(built);
        done(); downloadBlob(out, nm(label, built.length));
        toast('success', `รวม ${built.length} หมาย × ${o.copies} ชุด เป็นไฟล์เดียวแล้ว`);
        return;
      }
      const zip = new window.JSZip(); const names = new Set();
      built.forEach(({ blob, fileName }) => {
        let n = fileName; let k = 2; while (names.has(n)) n = fileName.replace(/\.docx$/, `(${k++}).docx`); names.add(n);
        zip.file(n, blob);
      });
      const out = await zip.generateAsync({ type: 'blob' });
      done(); downloadBlob(out, `รายงานผลหมาย_${L.todayIso()}.zip`);
    } catch (e) { done(); fail(e); }
  }

  // ==================================================================
  // 0) รายงานหมาย — ทำทีละขั้นตอน
  //    ① โซนจ่ายหมาย + ช่วงเวลา (จันทร์สัปดาห์ก่อน → ศุกร์สัปดาห์นี้)
  //    ② ภาพส่งหมายในโซน (ถ่ายจากแอป/อัปโหลดจากมือถือ แท็บเล็ต PC) — ไม่มี → ไปหน้าอัปโหลด
  //    ③ นำเข้าบัญชีจ่ายหมาย (Excel) → ตรวจความครบถ้วน
  //    ④ สร้างแบบรายงานหมาย (Word) ทีละรายการ/ทั้งหมด
  // ==================================================================
  const FL = { weekOffset: 0, viewZone: '', all: false, checkedAt: 0, newIds: new Set(), dt: { q: '', page: 0, size: 25, filter: 'all', sort: 'seq', dir: 1 } };
  const ADDR = () => (typeof THAILAND_ADDRESS_DATA !== 'undefined' ? THAILAND_ADDRESS_DATA : (window.THAILAND_ADDRESS_DATA || {}));
  const PROVINCES = () => (typeof THAILAND_PROVINCES !== 'undefined' ? THAILAND_PROVINCES.map((p) => p.name) : Object.keys(ADDR()));
  /** จังหวัดที่ตั้งค่าไว้ (จังหวัดของผู้ใช้ → จังหวัดที่เลือกในระบบ → อุดรธานี) */
  const defaultProvince = () => {
    const u = currentUser(); const st = appState();
    return String((u && (u.province || u.assignedProvince || u.assigned_province)) || (st && st.selectedProvince) || localStorage.getItem('slts_selected_province') || 'อุดรธานี').replace(/^จ(\.|ังหวัด)\s*/, '');
  };
  const zonePresets = () => (R.boot && R.boot.zonePresets) || [];
  const zoneState = () => (R.boot && R.boot.zone) || null;
  /** Pre-set ที่ศาลใช้งานอยู่ (ใช้ร่วมกันทุกคน) */
  const activePreset = () => { const id = R.boot && R.boot.activePresetId; return (id && zonePresets().find((p) => p.id === Number(id))) || null; };
  const staffList = () => (R.boot && R.boot.staff) || [];
  const rosterOf = (p) => (p && p.roster && p.roster.assign ? p.roster : null);
  /** โซนของฉันตามตารางผู้ส่ง (ตามที่บันทึกไว้ — ไม่เลื่อนเองจนกว่าจะยืนยัน) → { zone, role: 'sender'|'backup' } */
  function myRosterZone(groups, preset) {
    const r = rosterOf(preset); const me = myUser(); if (!r || !me) return null;
    // ยังไม่ได้จับคู่ username → เทียบชื่อในตารางกับชื่อของฉัน (จากบัญชีผู้ใช้)
    const mi = meInfo(); const meStaff = [{ username: me, name: mi.full || myName(), first_name: mi.first }];
    const isMe = (u, txt) => u === me || (!u && txt && (L.matchStaff(txt, meStaff) || {}).username === me);
    let z = groups.find((g) => r.assign[g.key] && isMe(r.assign[g.key].sender_username, r.assign[g.key].sender));
    if (z) return { zone: z, role: 'sender' };
    z = groups.find((g) => r.assign[g.key] && isMe(r.assign[g.key].backup_username, r.assign[g.key].backup));
    return z ? { zone: z, role: 'backup' } : null;
  }
  const zoneInfoOf = (it) => ({ district: it.district, subdistrict: it.subdistrict, moo: it.moo, text: [it.address_raw, it.recipient, it.summon_type].filter(Boolean).join(' ') });
  const photoInfoOf = (p) => ({ district: p.district, subdistrict: p.subdistrict, moo: '', text: p.loc });
  const zoneGroups = (preset) => L.presetZones(preset || activePreset(), ADDR());
  const thDay = (d) => L.thaiDateShort ? L.thaiDateShort(L.dIso(d)) : L.dIso(d);
  const WD = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const thDayLong = (d) => `${WD[d.getDay()]}ที่ ${d.getDate()} ${L.THAI_MONTHS[d.getMonth() + 1]} ${d.getFullYear() + 543}`;

  /**
   * v2.11.2: ลำดับรายการ = ลำดับในไฟล์ Excel ที่นำเข้า (ไฟล์ล่าสุดของรอบ) — ใช้ทุกตาราง ไม่เรียงใหม่เอง
   * (เดิมบางตารางเรียงแค่ "ที่" ในไฟล์ ทำให้รายการจากหลายไฟล์สลับกัน)
   */
  function ordOf(it) {
    if (it.ord != null && it.ord !== '') return Number(it.ord);
    return 8e15 + (Number(it.batch_id) || 0) * 10000 + (Number(it.seq) || 0); // รายการที่เพิ่มเอง/ยังไม่มีลำดับ → ท้ายสุด
  }
  function issuedOrder(a, b) { return ordOf(a) - ordOf(b) || (Number(a.seq) || 0) - (Number(b.seq) || 0) || a.id - b.id; }

  /**
   * รอบจ่ายหมายตามบัญชีจ่ายหมาย (Excel) = ช่วงวันที่ในหัวรายงาน → [{ key, start, end, items, parts }] ล่าสุดก่อน
   * v2.10.18: ไฟล์ของรอบเดียวกันที่ส่งออกต่างวัน (เช่น 30 พ.ย.–1 ธ.ค. และ 30 พ.ย.–2 ธ.ค.) ช่วงวันที่ซ้อนกัน → รวมเป็นรอบเดียว
   * (เดิมแยกเป็นคนละรอบ ทำให้หน้ารายงานหมายแสดงเฉพาะรายการของไฟล์ล่าสุด)
   */
  function issuedPeriods() {
    const m = new Map();
    const me = myUser();
    R.issued.forEach((it) => {
      if (!it.period_start && !it.period_end) return;
      if (!(FL.all && isAdmin()) && me && it.owner && it.owner !== me) return; // บัญชีจ่ายหมายของฉัน
      const k = `${it.period_start || it.period_end}|${it.period_end || it.period_start}`;
      if (!m.has(k)) m.set(k, { key: k, start: it.period_start || it.period_end, end: it.period_end || it.period_start, items: [] });
      m.get(k).items.push(it);
    });
    const raw = [...m.values()].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    const merged = [];
    raw.forEach((p) => {
      const last = merged[merged.length - 1];
      if (last && p.start <= last.end) {
        last.items = last.items.concat(p.items); last.parts.push(p.key);
        if (p.end > last.end) last.end = p.end;
      } else merged.push({ start: p.start, end: p.end, items: p.items.slice(), parts: [p.key] });
    });
    merged.forEach((p) => { p.key = `${p.start}|${p.end}`; });
    return merged.sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : 0));
  }
  /** หารอบจากคีย์ (คีย์รอบรวม / คีย์ของไฟล์ใดไฟล์หนึ่งในรอบ / ช่วงวันที่ที่ซ้อนกัน) */
  function periodByKey(periods, key) {
    if (!key) return null;
    const hit = periods.find((p) => p.key === key || (p.parts || []).includes(key));
    if (hit) return hit;
    const [a, b] = String(key).split('|');
    return (a && periods.find((p) => p.start <= (b || a) && p.end >= a)) || null;
  }
  // ------------------------------------------------------------------
  // v2.17.5: รายงานหมายที่มีภาพส่งหมายแล้วให้อัตโนมัติ (ปิดหมาย)
  //  - วันที่ส่งหมาย = วันที่บนภาพที่แนบ · วันที่รายงานหมาย = วันนี้
  //  - เฉพาะหมายที่ยังไม่รายงาน มีภาพ และไม่มีสถานะอื่นจากแอป (ส่งไม่ได้ / เซ็นรับ / ไม่มีภาพ ฯลฯ)
  //  - เข้าระบบแล้วพบว่าหมายในรอบมีภาพ > 50% → ถามว่าจะรายงานหมายที่มีภาพเป็นวันนี้เลยไหม (วันละครั้งต่อรอบ)
  // ------------------------------------------------------------------
  function autoReportPhoto(it, D) {
    const list = ((D && D.photoMap && D.photoMap.get(it.id)) || photosForIssued(it)).filter((p) => p && !p.noPhoto && p.time);
    return list.length ? list.slice().sort((a, b) => a.time - b.time)[list.length - 1] : null; // ภาพล่าสุด (เหมือนฟอร์มรายงาน)
  }
  function autoReportCandidates(D) {
    return (D.issued || []).filter((it) => {
      if (it.report_status && it.report_status !== 'none') return false; // รายงานแล้ว
      const fr = fieldResultOf(it);
      if (fr && !(fr.has_photo && PHOTO_RESULTS.includes(String(fr.code)))) return false; // มีสถานะอื่น (ส่งไม่ได้ / เซ็นรับ ฯลฯ) → ให้ผู้ใช้รายงานเอง
      return Boolean(autoReportPhoto(it, D));
    });
  }
  function autoReportStats(D) {
    const n = (D.issued || []).length;
    const withPh = (D.issued || []).filter((it) => autoReportPhoto(it, D)).length;
    return { n, withPh, ratio: n ? withPh / n : 0, todo: autoReportCandidates(D) };
  }
  async function runAutoReport(D, list, opt) {
    opt = opt || {};
    const today = L.todayIso();
    const ok = []; const bad = [];
    busy(`กำลังรายงานหมายที่มีภาพ ${list.length} รายการ...`);
    try {
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        try { Swal.update({ title: `กำลังรายงานหมาย (${i + 1}/${list.length})...` }); Swal.showLoading(); } catch (_) {}
        const ph = autoReportPhoto(it, D);
        const r = defaultsFor(it, { photoIds: ph ? [ph.id] : [] });
        if (ph) r.serve_date = L.toIso(new Date(ph.time)); // วันที่ส่งหมาย = วันที่บนภาพ
        if (r.issue_date && r.serve_date && r.issue_date > r.serve_date) r.issue_date = r.serve_date; // วันที่จ่ายหมายต้องไม่หลังวันที่ส่ง
        r.record_date = today; // วันที่รายงานหมาย = วันนี้
        r.auto_reported = { at: new Date().toISOString(), by: myUser() || '' };
        try { await api('sr_report_save', { id: it.id, report: stripReport(r), status: 'saved' }); ok.push(it); } catch (e) { bad.push(`${caseNoOf(it)}: ${e.message || e}`); }
      }
    } finally { done(); }
    await loadIssued().catch(() => {});
    const paidMiss = ok.filter((it) => it.money_type === 'paid' && !(prefillVals(it).book && prefillVals(it).no)).length;
    await Swal.fire({ icon: bad.length ? 'warning' : 'success', title: `รายงานหมายแล้ว ${ok.length} รายการ`,
      html: `<div style="text-align:left;line-height:1.7">วันที่รายงานหมาย: <b>${esc(L.thaiDateText(today))}</b> · วันที่ส่งหมายตามวันที่บนภาพของแต่ละหมาย
        ${paidMiss ? `<br><span class="sr-chip warn">หมายเงิน ${paidMiss} รายการยังไม่มีเลขใบเสร็จ — นำเข้าใบเสร็จหรือแก้ไขรายงานก่อนพิมพ์</span>` : ''}
        ${bad.length ? `<br><b>บันทึกไม่สำเร็จ ${bad.length} รายการ</b><div class="sr-muted">${bad.slice(0, 8).map(esc).join('<br>')}</div>` : ''}
        <div class="sr-muted" style="margin-top:6px">หมายที่ไม่มีภาพ หรือมีสถานะอื่น (เช่น ส่งไม่ได้) ไม่ได้แตะ — กดรายงานผลเองที่ขั้นที่ 2</div></div>`, confirmButtonText: 'ตกลง' });
    if (opt.after) opt.after();
    return ok.length;
  }
  /** ปุ่มในขั้นที่ 2 / ป๊อปอัปตอนเข้าระบบ */
  async function askAutoReport(D, opt) {
    opt = opt || {};
    const st = autoReportStats(D);
    if (!st.todo.length) { if (!opt.silent) toast('info', 'ไม่มีหมายที่มีภาพและยังไม่ได้รายงาน'); return 0; }
    const skipped = st.n - st.withPh;
    const q = await Swal.fire({ icon: 'question', width: 600, title: 'รายงานหมายที่ถ่ายภาพแล้ว',
      html: `<div style="text-align:left;line-height:1.75">หมายในรอบนี้มีภาพส่งหมายแล้ว <b>${st.withPh}</b> จาก ${st.n} รายการ (${Math.round(st.ratio * 100)}%)
        <br>ต้องการให้ระบบ <b>รายงานหมาย ${st.todo.length} รายการ</b> ที่มีภาพและยังไม่ได้รายงาน โดยระบุ<br>
        • วันที่รายงานหมาย = <b>วันนี้ (${esc(L.thaiDateText(L.todayIso()))})</b><br>• วันที่ส่งหมาย = วันที่บนภาพของแต่ละหมาย
        <div class="sr-muted" style="margin-top:6px">ไม่แตะหมายที่ยังไม่มีภาพ${skipped ? ` (${skipped} รายการ)` : ''} หรือมีสถานะอื่น เช่น ส่งไม่ได้ / เซ็นรับ — ให้กดรายงานผลเอง · แก้ไขรายงานภายหลังได้ทุกรายการ</div></div>`,
      showCancelButton: true, confirmButtonText: `<i class="fa-solid fa-check"></i> รายงานเป็นวันนี้ (${st.todo.length})`, cancelButtonText: opt.auto ? 'ยังไม่ต้อง' : 'ยกเลิก' });
    if (!q.isConfirmed) return 0;
    return runAutoReport(D, st.todo, opt);
  }
  /** ตอนเปิดหน้ารายงานหมาย: หมายในรอบมีภาพ > 50% และมีหมายที่ยังไม่รายงาน → ถาม (วันละครั้งต่อรอบ) */
  async function maybePromptAutoReport(D, body) {
    if (!D || !D.per || FL.autoRepPrompting || (FL.all && isAdmin())) return;
    const st = autoReportStats(D);
    if (!st.todo.length || st.ratio <= 0.5) return;
    const key = `slts_sr_autorep_${myUser() || ''}_${D.per.key}`;
    try { if (localStorage.getItem(key) === L.todayIso()) return; localStorage.setItem(key, L.todayIso()); } catch (_) { if (FL.autoRepAsked) return; }
    FL.autoRepAsked = true; FL.autoRepPrompting = true;
    try { await askAutoReport(D, { auto: true, silent: true, after: () => { if (R.sub === 'flow') renderFlow(body); } }); } finally { FL.autoRepPrompting = false; }
  }
  function flowData() {
    const preset = activePreset();
    const groups = zoneGroups();
    const roster = rosterOf(preset);
    const mine = myRosterZone(groups, preset);
    // โซนปัจจุบัน: ตามตารางผู้ส่ง (ยืนยันการเลื่อนแล้ว) → ถ้าไม่อยู่ในตาราง ใช้โซนส่วนตัวแบบหมุนเวียนเดิม
    const st = zoneState();
    const personal = !mine && st && (!st.preset_id || Number(st.preset_id) === (preset && preset.id)) ? L.currentZone(st, groups, new Date()) : null;
    const cur = mine ? { zone: mine.zone, role: mine.role, roster: true } : personal;
    const rs = roster ? L.rosterStatus(roster, new Date()) : null;
    const cal = L.reportWindow(new Date(), FL.weekOffset);
    // ช่วงเวลา 2 สัปดาห์: ยึดช่วงวันที่จ่ายหมายในบัญชีจ่ายหมาย (Excel) เป็นหลัก — ยังไม่นำเข้า → ใช้ช่วงปฏิทินชั่วคราว
    const periods = issuedPeriods();
    const recentIso = L.dIso(new Date(Date.now() - 21 * 864e5));
    let per = null;
    if (FL.periodKey === 'cal') per = null;
    else if (FL.periodKey) per = periodByKey(periods, FL.periodKey);
    else if (mine && roster && roster.period_start && FL.weekOffset === 0) {
      // v2.10.11: อยู่ในตารางผู้ส่ง → ยึดรอบปัจจุบันของตารางผู้ส่ง (เลื่อนโซนแล้ว = แสดงรอบ/โซนใหม่ทันที)
      // v2.10.18: นำเข้าบัญชีจ่ายหมายของรอบถัดไปแล้ว (ยังไม่ได้ยืนยันเลื่อนโซน) → แสดงรอบใหม่ที่นำเข้า ไม่ค้างที่รอบเดิม
      const newer = periods.find((p) => p.start > roster.period_end && p.start <= L.todayIso());
      per = newer || periods.find((p) => p.end >= roster.period_start && p.start <= roster.period_end) || null;
    } else per = periods.find((p) => p.end >= cal.startIso && p.start <= cal.endIso) || (FL.weekOffset === 0 ? periods.find((p) => p.end >= recentIso) : null) || null;
    let win = cal;
    if (!per && !FL.periodKey && mine && roster && roster.period_start && roster.period_end && FL.weekOffset === 0) {
      // รอบใหม่ยังไม่นำเข้าบัญชีจ่ายหมาย → ใช้ช่วงวันที่ของรอบในตารางผู้ส่ง
      const st0 = L.parseIso(roster.period_start); const en0 = L.parseIso(roster.period_end);
      win = { start: st0, end: en0, startIso: roster.period_start, endIso: roster.period_end, from: st0.getTime(), to: Math.min(en0.getTime() + 15 * 864e5 - 1, Date.now() + 864e5), fromRoster: true };
    }
    if (per) {
      const st = L.parseIso(per.start); const en = L.parseIso(per.end);
      // ภาพส่งหมาย: ตั้งแต่วันแรกที่จ่ายหมาย ถึง 14 วันหลังวันสุดท้าย (เวลาออกส่งหมาย) แต่ไม่เกินวันนี้
      const photoTo = Math.min(en.getTime() + 15 * 864e5 - 1, Date.now() + 864e5);
      win = { start: st, end: en, startIso: per.start, endIso: per.end, from: st.getTime(), to: photoTo, fromExcel: true };
    }
    // โซนตามบัญชีจ่ายหมาย: นับว่ารายการในรอบนี้อยู่ในโซนใดมากที่สุด
    let detected = null; let detectedCount = 0; let outside = []; let breakdown = [];
    if (per && groups.length) {
      const cnt = new Map();
      per.items.forEach((it) => {
        const z = L.zoneFor(groups, zoneInfoOf(it));
        if (z) cnt.set(z.key, (cnt.get(z.key) || 0) + 1); else outside.push(it);
      });
      cnt.forEach((n, k) => { if (n > detectedCount) { detectedCount = n; detected = groups.find((g) => g.key === k); } });
      breakdown = [...cnt.entries()].sort((x, y) => y[1] - x[1]).map(([k, n]) => ({ zone: groups.find((g) => g.key === k), n }));
    }
    const zone = (FL.viewZone && groups.find((z) => z.key === FL.viewZone)) || detected || (cur && cur.zone) || null;
    // บัญชีจ่ายหมายของฉันอาจมีหมายหลายโซน (เช่น ช่วงเปลี่ยนโซน) → แสดงทุกรายการในบัญชี เว้นแต่เลือกดูโซนเดียว
    const scope = new Set(FL.viewZone || !per ? (zone ? [zone.key] : []) : breakdown.map((b) => b.zone.key));
    const inScope = (z) => Boolean(z) && scope.has(z.key);
    const me = myUser();
    const seen = new Set();
    const uploads = !zone ? [] : allPhotos()
      .filter((p) => (FL.all && isAdmin()) || !me || p.uploader === me)
      .filter((p) => p.time >= win.from && p.time <= win.to)
      .filter((p) => { const z = L.zoneFor(groups, photoInfoOf(p)); return z ? inScope(z) : L.inZone(zone, p.district, p.subdistrict, p.loc); })
      .filter((p) => (seen.has(p.id) ? false : seen.add(p.id)))
      .sort((a, b) => a.time - b.time);
    const overlap = (it) => (!it.period_end || it.period_end >= win.startIso) && (!it.period_start || it.period_start <= win.endIso);
    const issued = !zone ? [] : (per && !FL.viewZone ? per.items : (per ? per.items : R.issued.filter(overlap)).filter((it) => inScope(L.zoneFor(groups, zoneInfoOf(it)))))
      .slice().sort(issuedOrder);
    const recentBatch = per ? (R.batches || []).find((b) => b.period_start === per.start && b.period_end === per.end) || (R.batches || [])[0] : (R.batches || []).find((b) => new Date(b.created_at).getTime() >= cal.from);
    // จับคู่ภาพ ↔ บัญชีจ่ายหมาย
    const photoMap = new Map();
    issued.forEach((it) => photoMap.set(it.id, photosForIssued(it).filter((p) => p.time >= win.from - 14 * 864e5)));
    const itemsOfPhoto = new Map(); // รหัสภาพ → หมายที่ใช้ภาพนี้
    issued.forEach((it) => photoMap.get(it.id).forEach((p) => { const a = itemsOfPhoto.get(p.id); if (a) a.push(it); else itemsOfPhoto.set(p.id, [it]); }));
    const orphan = uploads.filter((p) => !itemsOfPhoto.has(p.id));
    const withPhoto = issued.filter((it) => (photoMap.get(it.id) || []).length);
    const noPhotoAll = issued.filter((it) => !(photoMap.get(it.id) || []).length);
    const noPhotoOk = noPhotoAll.filter(photoNotNeeded); // รายงานแล้วว่าไม่มีภาพ / รับหมายด้วยตนเอง / ส่งไม่ได้ ฯลฯ
    const noPhoto = noPhotoAll.filter((it) => !photoNotNeeded(it));
    const reported = issued.filter((it) => it.report_status && it.report_status !== 'none');
    // โซนที่ควรเป็นของฉันในรอบจ่ายหมายนี้ (ตามตารางผู้ส่ง + การเลื่อนทุก 2 สัปดาห์)
    const expected = per && roster && mine && mine.role === 'sender' ? L.userZoneAt(groups, roster, myUser(), per.end) : null; // บัญชีจ่ายหมายออกล่วงหน้า → เทียบกับวันสุดท้ายของรอบ
    return { preset, roster, rs, mine, groups, cur, expected, breakdown, zone, win, cal, per, periods, detected, detectedCount, outside, uploads, issued, recentBatch, photoMap, itemsOfPhoto, orphan, withPhoto, noPhoto, noPhotoOk, reported };
  }

  // ------------------------------------------------------------------
  // v2.11.0: ขั้นที่ 3 — บันทึกข้อความ / ใบสำคัญรับเงินของรอบ (จัดทำให้อัตโนมัติเมื่อรายงานครบ)
  // ------------------------------------------------------------------
  const memoOverlaps = (m, start, end) => m.period_start && m.period_end && m.period_start <= end && m.period_end >= start;
  /** ประเภทบันทึกข้อความที่รอบนี้ต้องมี → [{ type, label, list, n, sum, memo }] */
  function roundMemoNeed(D) {
    if (!D || !D.per) return [];
    const { start, end } = D.per;
    const items = D.per.items;
    const out = [];
    const paid = items.filter((it) => it.money_type === 'paid'); // v2.11.9: หมายเงินทุกรายการของรอบ (ทุกไฟล์ที่นำเข้า)
    void paidItemsFor;
    if (paid.length) {
      out.push({ type: 'paid', label: 'หมายเงิน', list: paid, n: paid.length, sum: paid.reduce((a, it) => a + (Number((it.report && it.report.amount) || it.price) || 0), 0),
        memo: (R.memos || []).find((m) => m.report_type === 'paid' && memoOverlaps(m, start, end)) || null });
    }
    const allFree = items.filter((it) => it.money_type !== 'paid');
    const fp = new Map(); allFree.forEach((it) => { if (!fp.has(it.id)) { const plan = claimPlan(claimScope(it)); claimScope(it).forEach((x) => { if (plan.get(x.id)) fp.set(x.id, plan.get(x.id)); }); } });
    const free = allFree.filter((it) => { const p = fp.get(it.id); return p && p.mode !== 'none' && !p.blockedBy; });
    const fb = { all: allFree.length, full: 0, half: 0, house: 0, none: 0 };
    allFree.forEach((it) => { const p = fp.get(it.id) || {}; if (p.blockedBy) fb.house += 1; else if (p.mode === 'none') fb.none += 1; else if (p.eff === 'half') fb.half += 1; else fb.full += 1; });
    if (free.length) {
      out.push({ type: 'free', label: 'หมายฟรี', list: free, n: free.length, fb, sum: free.reduce((a, it) => a + ((fp.get(it.id) || {}).amount || 0), 0),
        memo: (R.memos || []).find((m) => m.report_type !== 'paid' && memoOverlaps(m, start, end)) || null });
    }
    return out;
  }
  // ------------------------------------------------------------------
  // v2.20.0: ขั้นที่ 3 "ตรวจความถูกต้อง" — ตรวจรายงานหมาย / ใบเสร็จ / บันทึกข้อความ ก่อนออกเอกสาร
  // ข้อผิดพลาด (err) ต้องแก้ก่อนออกเอกสาร · คำเตือน (warn) ให้ตรวจทาน
  // ------------------------------------------------------------------
  // ช่องที่แบบรายงาน (Word) ต้องมี — ตรงกับการตรวจตอนบันทึกรายงาน (validate) และค่าสำรองที่ตัวสร้าง Word ใช้
  const REQ_FIELDS = [['issue_date', 'วันที่จ่ายหมาย'], ['serve_date', 'วันที่ส่งหมาย'], ['result_code', 'ผลการส่งหมาย', 'result_text'], ['recipient', 'ส่งหมายถึง'],
    ['reporter_name', 'ผู้บันทึกผลหมาย'], ['reporter_position', 'ตำแหน่งผู้บันทึก'], ['server_name', 'ผู้นำส่งหมาย', 'reporter_name'], ['inspector_name', 'ผู้ตรวจ'], ['payer_name', 'ผู้จ่ายเงิน']];
  function validateItems(D) {
    const out = [];
    const add = (lv, it, msg, fix) => out.push({ lv, id: it ? it.id : 0, cno: it ? caseNoOf(it) : '', seq: it ? it.seq : '', msg, fix: fix || '' });
    const today = L.todayIso(); const planOf = claimPlanner();
    const seen = new Map(); const notRep = [];
    D.issued.forEach((it) => {
      const k = `${caseNoOf(it)}|${String(it.recipient || '').replace(/\s+/g, '')}|${String(it.summon_type || '').replace(/\s+/g, '')}`;
      // คนละช่วงวันที่จ่ายหมาย = ส่งครั้งใหม่ (หมายเดิมส่งได้หลายครั้ง) ไม่ใช่การนำเข้าซ้ำ
      if (seen.has(k) && seen.get(k).period_start === it.period_start) add('warn', it, `ซ้ำกับรายการที่ ${seen.get(k).seq || '-'} (เลขคดี ผู้รับ และชนิดหมายเดียวกัน) — ตรวจว่านำเข้าซ้ำหรือไม่`, 'iedit'); else seen.set(k, it);
      const rep = it.report_status && it.report_status !== 'none';
      if (!rep) { notRep.push(it); return; }
      const r = it.report || {};
      const has = (f) => String(r[f] == null ? '' : r[f]).trim() !== '';
      const miss = REQ_FIELDS.filter(([f, , alt]) => !has(f) && !(alt && has(alt))).map(([, t]) => t);
      if (it.kind === 'T') { if (!String(r.t_no || it.t_no || '').trim()) miss.push('เลขหมาย ต.'); if (!String(r.origin_court || r.payer_court || '').trim()) miss.push('ศาลต้นทาง'); }
      else if (!String(r.black_no || it.black_no || '').trim()) miss.push('คดีหมายเลขดำ');
      if (miss.length) add('err', it, `แบบรายงาน (Word) ยังไม่ครบ: ${miss.join(', ')}`, 'rep');
      if (r.issue_date && r.serve_date && r.issue_date > r.serve_date) add('err', it, `วันที่จ่ายหมาย (${L.thaiDateShort(r.issue_date)}) หลังวันที่ส่งหมาย (${L.thaiDateShort(r.serve_date)})`, 'rep');
      if (r.serve_date && r.serve_date > today) add('err', it, `วันที่ส่งหมาย ${L.thaiDateShort(r.serve_date)} เป็นวันในอนาคต`, 'rep');
      if (r.record_date && r.serve_date && r.record_date < r.serve_date) add('warn', it, `วันที่บันทึกผลหมาย (${L.thaiDateShort(r.record_date)}) ก่อนวันที่ส่งหมาย`, 'rep');
      const wm = r.serve_date && !r.serve_date_ok ? photoServeIso(r, it) : '';
      if (wm && wm !== r.serve_date) add('warn', it, `วันที่ส่งหมาย ${L.thaiDateShort(r.serve_date)} ไม่ตรงกับวันที่บนภาพ (${L.thaiDateShort(wm)})`, 'rep');
      if (it.money_type === 'paid') {
        if (!rcptOf(it)) add('err', it, 'หมายเงินยังไม่มีเลขใบเสร็จ (เล่มที่/เลขที่)', 'rcpt');
        if (!(Number(r.amount || it.price) > 0)) add('err', it, 'หมายเงินยังไม่มีค่าบริการส่ง (บาท)', 'rep');
      } else {
        const p = planOf(it);
        if (p && p.mode !== 'none' && !p.blockedBy && !(p.amount > 0)) add('err', it, 'หมายฟรีที่เบิกได้ แต่หาอัตราเบิกไม่ได้ — ตรวจตำบล/อำเภอ หรืออัตราค่านำหมาย', 'iedit');
        if (p && it.report_status === 'printed' && r.claim !== false && p.mode !== 'none' && Number(r.claim_amount || 0) !== p.amount) add('warn', it, `ยอดเบิกในแบบรายงานที่พิมพ์แล้ว (${L.money2(r.claim_amount || 0)}) ไม่ตรงกับยอดปัจจุบัน (${L.money2(p.amount)}) — พิมพ์ใหม่`, 'rep');
      }
    });
    // ยังไม่รายงาน → รวมเป็นแถวเดียว (ไปขั้นที่ 2 กรอง "ยังไม่รายงาน")
    if (notRep.length) out.unshift({ lv: 'err', id: 0, cno: '', seq: '', msg: `ยังไม่รายงานหมาย ${notRep.length} รายการ: ${notRep.slice(0, 8).map((it) => `#${it.seq || '-'} ${caseNoOf(it)}`).join(', ')}${notRep.length > 8 ? ' …' : ''}`, fix: 'todo', label: 'รายงานหมาย' });
    return out;
  }
  /** ตรวจบันทึกข้อความเทียบกับรายงานหมาย (ดึงรายการในบันทึกจากเซิร์ฟเวอร์) */
  async function validateMemos(D, memoNeed) {
    const out = [];
    const add = (lv, msg) => out.push({ lv, id: 0, msg, fix: 'doc' });
    const near = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005;
    for (const t of memoNeed) {
      const m = t.memo;
      if (!m) { add('warn', `ยังไม่ได้จัดทำบันทึกข้อความ${t.label} — จัดทำในขั้นที่ 4`); continue; }
      if (D.per && (m.period_start !== D.per.start || m.period_end !== D.per.end)) add('warn', `บันทึกข้อความ${t.label}ใช้ช่วงวันที่ ${L.thaiDateShort(m.period_start)} – ${L.thaiDateShort(m.period_end)} ไม่ตรงกับรอบบัญชีจ่ายหมาย (${L.thaiDateShort(D.per.start)} – ${L.thaiDateShort(D.per.end)})`);
      if (m.amount_text && m.amount_text !== L.bahtText(Number(m.total_amount) || 0)) add('err', `บันทึกข้อความ${t.label}: จำนวนเงินตัวอักษร "${m.amount_text}" ไม่ตรงกับยอด ${L.money2(m.total_amount)} บาท`);
      if (m.receipt_date && L.holidayName(m.receipt_date)) add('warn', `วันที่รับเงินของ${t.label} (${L.thaiDateShort(m.receipt_date)}) ตรงกับวันหยุด: ${L.holidayName(m.receipt_date)}`);
      if (t.type === 'paid') {
        if (Number(m.item_count) !== t.n) add('err', `บันทึกข้อความหมายเงินมี ${m.item_count} เรื่อง แต่รายงานหมายเงินในรอบมี ${t.n} เรื่อง — แก้ไขบันทึก (จำนวนเรื่อง/ยอดเงิน)`);
        if (!near(m.total_amount, t.sum)) add('err', `บันทึกข้อความหมายเงินยอด ${L.money2(m.total_amount)} บาท ไม่ตรงกับผลรวมค่าบริการในรายงาน ${L.money2(t.sum)} บาท`);
        continue;
      }
      let items = [];
      try { items = (await api('sr_memo_get', { id: m.id })).items || []; } catch (_) { add('warn', `เปิดรายการในบันทึกข้อความ${t.label}ไม่ได้ — ลองรีเฟรช`); continue; }
      const want = new Map(t.list.map((it) => [it.id, it]));
      const have = new Map(items.filter((x) => x.issued_id).map((x) => [Number(x.issued_id), x]));
      const missing = t.list.filter((it) => !have.has(it.id));
      const extra = items.filter((x) => x.issued_id && !want.has(Number(x.issued_id)));
      if (missing.length) add('err', `บันทึกข้อความหมายฟรีขาด ${missing.length} เรื่อง: ${missing.slice(0, 6).map(caseNoOf).join(', ')}${missing.length > 6 ? ' …' : ''}`);
      if (extra.length) add('err', `บันทึกข้อความหมายฟรีมี ${extra.length} เรื่องที่ไม่เบิกแล้ว/ไม่อยู่ในรอบ: ${extra.slice(0, 6).map((x) => x.case_no).join(', ')}${extra.length > 6 ? ' …' : ''}`);
      let bad = 0; let badDate = 0;
      t.list.forEach((it) => {
        const x = have.get(it.id); if (!x) return;
        const p = claimPlan(claimScope(it)).get(it.id) || {};
        if (!near(x.claim_rate, p.amount)) bad += 1;
        const sd = (it.report && it.report.serve_date) || '';
        if (sd && x.serve_date && String(x.serve_date).slice(0, 10) !== sd) badDate += 1;
      });
      if (bad) add('err', `บันทึกข้อความหมายฟรี: ราคาเบิก ${bad} เรื่องไม่ตรงกับการคำนวณปัจจุบัน (เต็ม/ครึ่ง/บ้านเดียวกัน)`);
      if (badDate) add('err', `บันทึกข้อความหมายฟรี: วันที่ส่งหมาย ${badDate} เรื่องไม่ตรงกับแบบรายงาน`);
      const sum = Math.round(items.reduce((a, x) => a + (Number(x.claim_rate) || 0), 0) * 100) / 100;
      if (!near(sum, m.total_amount)) add('err', `บันทึกข้อความหมายฟรี: ผลรวมราคาเบิก ${L.money2(sum)} ไม่ตรงกับยอดรวม ${L.money2(m.total_amount)} บาท`);
      if (!near(m.total_amount, t.sum)) add('err', `บันทึกข้อความหมายฟรียอด ${L.money2(m.total_amount)} บาท ไม่ตรงกับยอดเบิกที่คำนวณจากรายงาน ${L.money2(t.sum)} บาท`);
    }
    return out;
  }
  /** กุญแจแคชผลตรวจบันทึกข้อความ: เปลี่ยนเมื่อรายงาน/บันทึกเปลี่ยน */
  function chkKey(D, memoNeed) {
    const rep = D.issued.map((it) => `${it.id}:${it.report_status}:${it.reported_at || ''}:${(it.report && it.report.serve_date) || ''}:${(it.report && it.report.amount) || ''}`).join(',');
    const mm = memoNeed.map((t) => (t.memo ? `${t.memo.id}:${t.memo.updated_at || ''}:${t.memo.total_amount}` : '-')).join('|');
    return `${D.per ? D.per.key : ''}#${rep}#${mm}#${memoNeed.map((t) => `${t.n}:${t.sum}`).join('|')}`;
  }
  const CHK_FIX = { rep: ['data-fl-rep', 'fa-file-pen', 'แก้รายงาน'], rcpt: ['data-fl-rcpt', 'fa-receipt', 'ใส่ใบเสร็จ'], iedit: ['data-fl-iedit', 'fa-pen', 'แก้ข้อมูลหมาย'] };
  function chkRowsHtml(list) {
    return list.map((x) => {
      const f = CHK_FIX[x.fix];
      const btn = x.fix === 'doc' ? '<a href="#flPhase4" class="sr-btn sm"><i class="fa-solid fa-arrow-down"></i> ไปขั้นที่ 4</a>'
        : x.fix === 'todo' ? '<button class="sr-btn sm primary" data-fl-todo="1"><i class="fa-solid fa-file-pen"></i> ไปรายงาน (ขั้นที่ 2)</button>'
        : f && x.id ? `<button class="sr-btn sm" ${f[0]}="${x.id}"><i class="fa-solid ${f[1]}"></i> ${f[2]}</button>` : '';
      return `<tr class="${x.lv}"><td><span class="sr-chip ${x.lv === 'err' ? 'red' : 'warn'}">${x.lv === 'err' ? 'ต้องแก้' : 'ตรวจทาน'}</span></td>
        <td>${x.cno ? `<b>${esc(x.cno)}</b>${x.seq ? ` <span class="sr-muted">#${esc(x.seq)}</span>` : ''}` : `<span class="sr-muted">${x.fix === 'todo' ? 'หลายรายการ' : 'บันทึกข้อความ'}</span>`}</td><td>${esc(x.msg)}</td><td class="ctr" style="white-space:nowrap">${btn}</td></tr>`;
    }).join('');
  }
  function chkHtml(D, c, itemIssues, memoIssues) {
    const all = itemIssues.concat(memoIssues || []);
    const nErr = all.filter((x) => x.lv === 'err').length; const nWarn = all.length - nErr;
    const state = !c.nIss ? 'lock' : nErr ? 'todo' : memoIssues ? 'done' : 'todo';
    const head = stepHead(3, 'ตรวจความถูกต้องก่อนออกเอกสาร', state, 'ตรวจแบบรายงาน (Word) · ใบเสร็จหมายเงิน · ยอดเบิกหมายฟรี (เต็ม/ครึ่ง/บ้านเดียวกัน) · บันทึกข้อความเทียบกับรายงาน');
    let inner;
    if (!c.nIss) inner = '<div class="sr-muted">นำเข้ารายการจ่ายหมายในขั้นที่ 1 ก่อน</div>';
    else {
      const sum = `<div class="sr-chk-sum ${nErr ? 'bad' : 'ok'}"><i class="fa-solid ${nErr ? 'fa-circle-xmark' : memoIssues ? 'fa-circle-check' : 'fa-spinner fa-spin'}"></i>
        <div><b>${nErr ? `พบ ${nErr} รายการที่ต้องแก้ก่อนออกเอกสาร` : memoIssues ? 'ถูกต้องครบถ้วน พร้อมออกเอกสาร' : 'กำลังตรวจบันทึกข้อความ…'}</b>
        <div class="sr-muted">${c.nIss} หมายในรอบ · รายงานแล้ว ${D.reported.length} · ${nWarn ? `คำเตือน ${nWarn} รายการ` : 'ไม่มีคำเตือน'}</div></div>
        <button class="sr-btn sm" data-fl="recheck" style="margin-left:auto"><i class="fa-solid fa-rotate-right"></i> ตรวจอีกครั้ง</button></div>`;
      inner = sum + (all.length ? `<div class="sr-scroll" style="max-height:420px;margin-top:10px"><table class="sr-table sr-chk"><thead><tr><th>ระดับ</th><th>หมาย</th><th>รายละเอียด</th><th></th></tr></thead><tbody>${chkRowsHtml(all.sort((a, b) => (a.lv === b.lv ? 0 : a.lv === 'err' ? -1 : 1)))}</tbody></table></div>` : '');
    }
    return `<div class="sr-card sr-step sr-phase ${c.curPhase === 3 ? 'current' : ''}" id="flPhase3">${head}<div id="flChkBody">${inner}</div>${nextBtn(3, c)}</div>`;
  }
  function nextBtn(n, c) {
    if (!c.nIss || n >= 4) return '';
    const lbl = ['', 'ไปขั้นที่ 2: รายงานผล', 'ไปขั้นที่ 3: ตรวจความถูกต้อง', 'ไปขั้นที่ 4: ออกเอกสาร'][n];
    return `<div class="sr-next"><a href="#flPhase${n + 1}" class="sr-btn ${c.curPhase > n ? 'primary' : ''}" data-fl-next="${n + 1}">${lbl} <i class="fa-solid fa-arrow-down"></i></a></div>`;
  }

  function phase3Html(D, c) {
    const head = stepHead(4, 'ออกเอกสาร: บันทึกข้อความ / ใบสำคัญรับเงิน / บัญชีเบิก', c.p3state, 'ระบบจัดทำให้อัตโนมัติเมื่อรายงานหมายครบทุกรายการ — หมายเงินและหมายฟรีแยกกัน · บัญชีเบิกหมายเงินจะถามวันที่จ่ายหมายก่อนพิมพ์');
    let inner;
    if (!c.nIss || !D.per) inner = '<div class="sr-muted">นำเข้ารายการจ่ายหมายและรายงานหมายในขั้นที่ 1–2 ก่อน</div>';
    else if (c.nErr) inner = `<div class="sr-note warn" style="margin-bottom:10px"><i class="fa-solid fa-triangle-exclamation"></i> ขั้นที่ 3 พบ ${c.nErr} รายการที่ต้องแก้ — แก้ให้ครบก่อนพิมพ์เอกสาร เพื่อให้บันทึกข้อความและใบเบิกถูกต้อง <a href="#flPhase3">ดูรายการ</a></div>` + phase3Inner(D, c);
    else inner = phase3Inner(D, c);
    return `<div class="sr-card sr-step sr-phase ${c.curPhase === 4 ? 'current' : ''}" id="flPhase4">${head}${inner}</div>`;
  }
  function phase3Inner(D, c) {
    let inner = '';
    if (!c.memoNeed.length) inner = '<div class="sr-muted">รอบนี้ไม่มีหมายเงิน หรือหมายฟรีที่เบิกได้ — ไม่ต้องทำบันทึกข้อความ</div>';
    else {
      inner = `<div class="sr-p3-grid">${c.memoNeed.map((t) => {
        const m = t.memo;
        const docs = m ? `<div class="sr-p3-docs">
            <button class="sr-btn sm" data-mword="${m.id}"><i class="fa-solid fa-file-word"></i> บันทึกข้อความ Word</button>
            <button class="sr-btn sm" data-mpdf="${m.id}"><i class="fa-solid fa-file-pdf"></i> PDF</button>
            ${t.type === 'paid' ? `<button class="sr-btn sm primary" data-apdf="${m.id}" title="ระบุวันที่จ่ายหมายก่อนพิมพ์"><i class="fa-solid fa-file-pdf"></i> บัญชีเบิก (แบบ 25.)</button><button class="sr-btn sm" data-axlsx="${m.id}"><i class="fa-solid fa-file-excel"></i> บัญชีเบิก Excel</button>`
              : `<button class="sr-btn sm primary" data-rpdf="${m.id}"><i class="fa-solid fa-file-pdf"></i> ใบสำคัญรับเงิน</button><button class="sr-btn sm" data-rxlsx="${m.id}"><i class="fa-solid fa-file-excel"></i> ใบสำคัญ Excel</button><button class="sr-btn sm" data-rdate="${m.id}" title="เปลี่ยนวันที่มุมขวาบนของบัญชี (เช่น ตรงวันหยุด)"><i class="fa-solid fa-calendar-day"></i> วันที่ ${esc(L.thaiDateShort(m.receipt_date || L.receiptFriday(m.period_start, m.period_end)))}${L.holidayName(m.receipt_date || L.receiptFriday(m.period_start, m.period_end)) ? ' <span class="sr-chip warn">วันหยุด</span>' : ''}</button>`}
            <button class="sr-btn sm" data-medit="${m.id}" title="แก้ไขเลขที่/วันที่/ผู้ลงนาม"><i class="fa-solid fa-pen"></i> แก้ไข</button></div>
            <div class="sr-muted"><span class="sr-chip ok">จัดทำแล้ว</span> ${m.doc_no ? 'ที่ ' + esc(m.doc_no) + ' · ' : ''}${esc(L.thaiDateText(m.doc_date))} · ${m.item_count} เรื่อง ${L.money2(m.total_amount)} บาท${(Number(m.item_count) !== t.n || Math.abs(Number(m.total_amount) - t.sum) > 0.005) ? ` <span class="sr-chip warn">ยอดในรอบเปลี่ยนเป็น ${t.n} เรื่อง ${L.money2(t.sum)} บาท — กดแก้ไข</span>` : ''}</div>`
          : c.repDone ? `<button class="sr-btn primary" data-p3-make="${t.type}"><i class="fa-solid fa-wand-magic-sparkles"></i> จัดทำบันทึกข้อความ${t.label}</button>`
            : `<div class="sr-muted">รอรายงานหมายให้ครบ (${D.reported.length}/${c.nIss}) แล้วระบบจะจัดทำให้อัตโนมัติ</div><button class="sr-btn sm" data-p3-make="${t.type}" style="margin-top:6px">จัดทำตอนนี้</button>`;
        return `<div class="sr-p3 ${t.type}"><h4><i class="fa-solid ${t.type === 'paid' ? 'fa-coins' : 'fa-hand-holding-dollar'}"></i> ${t.label}</h4>
          <div class="sr-p3-sum"><b>${t.n}</b> เรื่อง · รวม <b>${L.money2(t.sum)}</b> บาท <span class="sr-muted">(${esc(L.bahtText(t.sum))})</span></div>
          <div class="sr-muted" style="margin:-4px 0 8px">${t.type === 'paid' ? `หมายเงินทั้งหมดในรอบ ${t.n} รายการ (จากรายการจ่ายหมาย ${D.per.items.length} รายการของรอบนี้)`
            : `หมายฟรีในรอบ ${t.fb.all} รายการ — เบิกเต็ม ${t.fb.full} · เบิกครึ่ง ${t.fb.half} · ไม่เบิก: บ้านเดียวกัน ${t.fb.house}${t.fb.none ? ` · เลือกไม่เบิก ${t.fb.none}` : ''}`}</div>${docs}</div>`;
      }).join('')}</div>`;
    }
    return inner;

  }
  /** จัดทำบันทึกข้อความของรอบ (ค่าตั้งต้นจากผู้ลงนามและตั้งค่า) */
  async function makeRoundMemo(type, D) {
    const t = roundMemoNeed(D).find((x) => x.type === type); if (!t || !D.per) return null;
    const { start, end } = D.per;
    const off = defaultSigner('officer') || {}; const dir = defaultSigner('director') || {}; const pay = defaultPayer(type) || {};
    const prof = profile(); const mi = meInfo();
    const data = {
      id: 0, report_type: type, round_label: `รอบ ${thDay(L.parseIso(start))} – ${thDay(L.parseIso(end))}`, doc_no: '', doc_date: L.todayIso(), receipt_date: type === 'paid' ? '' : L.receiptFriday(start, end),
      period_start: start, period_end: end,
      reporter_name: mi.full || prof.name || myName(), reporter_position: mi.position || prof.position || '', reporter_address: settings().reporter_address || '',
      officer_name: off.full_name || '', officer_position: off.position || '', director_name: dir.full_name || '', director_acting: dir.acting ? (dir.acting_title || 'รักษาราชการแทน') : '',
      payer_name: pay.full_name || '', payer_position: pay.position || '', note: '',
    };
    if (type === 'paid') { data.item_count = t.n; data.total_amount = Math.round(t.sum * 100) / 100; data.amount_text = L.bahtText(data.total_amount); }
    else {
      // v2.17.5: คำนวณราคาเบิก (claim_rate) ของแต่ละรายการก่อนบันทึก — เดิมส่งไปแค่ราคาหมาย ทำให้ยอดรวม/ช่องรับเงินเป็น 0 จนกว่าจะเปิดแก้ไขแล้วบันทึกซ้ำ
      const ev = L.evaluateFreeSummonItems(t.list.map(freeMemoItemOf));
      data.items = ev.items; data.amount_text = L.bahtText(ev.total_amount);
    }
    const r = await api('sr_memo_save', data);
    R.memos = (await api('sr_memo_list', {})).memos;
    return r;
  }
  async function loadMemosFresh(maxAgeMs) {
    if (R.memos && R.memosAt && Date.now() - R.memosAt < (maxAgeMs || 60000)) return;
    try { R.memos = (await api('sr_memo_list', {})).memos; R.memosAt = Date.now(); } catch (_) { R.memos = R.memos || []; }
  }

  // ------------------------------------------------------------------
  // v2.11.0: ระบุเลขใบเสร็จ (หมายเงิน) / เลขหนังสือนำส่ง (หมาย ต.) ล่วงหน้า ในขั้นที่ 1
  // ------------------------------------------------------------------
  /** v2.11.3: วันที่จ่ายหมายที่ "ทราบจริง" (ระบุเอง / จากบัญชีใบเสร็จ / ในรายงาน) — '' = ยังไม่ทราบ */
  function payDateOf(it) {
    const r = it.report || {};
    return it.entry_date || (r.issue_date && r.issue_date !== it.period_start ? r.issue_date : '') || '';
  }
  function prefillVals(it) {
    const r = it.report || {}; const sc = it.receipt_scan || {}; const ref = L.parseReceiptRef(it.receipt_ref || '') || {};
    const type = r.rcpt_type || sc.type || ref.type || (L.isEfilingCase(it) ? 'efiling' : 'pink');
    const raw = (v) => String(v || '').replace(/^D/, '').replace(/^ค\s*/, '');
    return { type, book: raw(r.rcpt_book || sc.book || ref.book), no: raw(r.rcpt_no || sc.no || ref.no),
      letter_no: r.letter_no || (it.prefill && it.prefill.letter_no) || '', letter_date: (it.prefill && it.prefill.letter_date) || r.letter_date || '',
      pay_date: payDateOf(it) };
  }
  function prefillHtml(D) {
    const list = D.issued;
    if (!list.length) return '';
    const missPay = list.filter((it) => !payDateOf(it));
    const missing = list.filter((it) => { const v = prefillVals(it); return !v.pay_date || (it.money_type === 'paid' && (!v.book || !v.no)) || (it.kind === 'T' && !v.letter_no); });
    const hasPaid = list.some((it) => it.money_type === 'paid'); const hasT = list.some((it) => it.kind === 'T');
    const rows = list.map((it) => { const v = prefillVals(it); const paid = it.money_type === 'paid'; const T = it.kind === 'T';
      const sd = (it.report && it.report.serve_date) || photoServeIso(null, it);
      const late = v.pay_date && sd && v.pay_date > sd;
      return `<tr data-pf="${it.id}"><td>${esc(it.seq || '')}</td><td><b>${esc(caseNoOf(it))}</b>${T ? ' <span class="sr-chip">หมาย ต.</span>' : ''}</td><td>${esc(it.recipient)}</td>
        <td style="white-space:nowrap"><input type="date" class="sr-input sm" data-pf-k="pay_date" value="${esc(v.pay_date)}" ${sd ? `max="${esc(sd)}"` : ''} title="วันที่จ่ายหมาย (ต้องไม่หลังวันที่ส่งหมาย)">${late ? ' <span class="sr-chip warn">หลังวันที่ส่ง</span>' : ''}${sd ? `<div class="sr-muted">ส่ง ${esc(L.thaiDateShort(sd))}</div>` : ''}</td>
        ${hasPaid ? `<td>${paid ? `<select class="sr-select sm" data-pf-k="type"><option value="pink" ${v.type !== 'efiling' ? 'selected' : ''}>ชมพู</option><option value="efiling" ${v.type === 'efiling' ? 'selected' : ''}>e-Filing</option></select>` : '<span class="sr-muted">หมายฟรี</span>'}</td>
        <td>${paid ? `<input class="sr-input sm" data-pf-k="book" value="${esc(v.book)}" placeholder="เล่มที่" style="width:90px"> / <input class="sr-input sm" data-pf-k="no" value="${esc(v.no)}" placeholder="เลขที่" style="width:90px">` : ''}</td>` : ''}
        ${hasT ? `<td>${T ? `<span class="sr-muted">ศย304.019/</span><input class="sr-input sm" data-pf-k="letter_no" value="${esc(v.letter_no)}" placeholder="เลขที่หนังสือ" style="width:110px"> <input type="date" class="sr-input sm" data-pf-k="letter_date" value="${esc(v.letter_date)}">` : ''}</td>` : ''}</tr>`; }).join('');
    const firstServe = earliestServe(list);
    const defPay = (D.per && D.per.start) || '';
    return `<details class="sr-gap sr-prefill" ${FL.open === 'prefill' || (missing.length && FL.open !== 'x') ? 'open' : ''}><summary><i class="fa-solid fa-calendar-check"></i> ระบุวันที่จ่ายหมาย${hasPaid ? ' / เลขใบเสร็จ' : ''}${hasT ? ' / เลขหนังสือนำส่ง (หมาย ต.)' : ''} ไว้ก่อน — ${missPay.length ? `<b style="color:#b45309">ยังไม่ทราบวันที่จ่ายหมาย ${missPay.length}</b> จาก ${list.length} รายการ` : missing.length ? `<b style="color:#b45309">ยังไม่ครบ ${missing.length}</b> จาก ${list.length} รายการ` : `ครบ ${list.length} รายการ`}</summary>
      <div class="sr-pf-bulk"><b>วันที่จ่ายหมาย</b> <input type="date" class="sr-input sm" id="pfBulkDate" value="${esc(defPay)}" ${firstServe ? `max="${esc(firstServe)}"` : ''}>
        <button type="button" class="sr-btn sm" data-pf-bulk="empty">ใส่ให้รายการที่ยังไม่ระบุ (${missPay.length})</button>
        <button type="button" class="sr-btn sm" data-pf-bulk="all">ใส่ให้ทุกรายการ</button>
        <span class="sr-muted">วันที่จ่ายหมายต้องไม่หลังวันที่ส่งหมาย${firstServe ? ` (ส่งหมายเร็วที่สุด ${esc(L.thaiDateShort(firstServe))})` : ''} · ใช้ในแบบรายงานหมาย และบัญชีเบิก</span></div>
      <div class="sr-muted" style="margin:6px 0">กรอกไว้ตอนนี้ ระบบจะเติมในแบบรายงานหมายให้ตอนรายงาน (และอัปเดตรายงานที่บันทึกแล้ว)${hasPaid ? ' · นำเข้าใบเสร็จจาก PDF/ภาพ ได้ที่ปุ่มในขั้นที่ 2' : ''}</div>
      <div class="sr-scroll" style="max-height:380px"><table class="sr-table"><thead><tr><th>ที่</th><th>เลขคดี</th><th>ผู้รับ</th><th>วันที่จ่ายหมาย</th>${hasPaid ? '<th>ใบเสร็จ</th><th>เล่มที่ / เลขที่</th>' : ''}${hasT ? '<th>หนังสือนำส่ง (หมาย ต.)</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="sr-toolbar" style="margin-top:8px"><span class="grow"></span><button class="sr-btn primary" data-fl-pf-save><i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลที่ระบุไว้</button></div></details>`;
  }
  async function savePrefill(body) {
    const rc = []; const pf = []; const late = [];
    $$('tr[data-pf]', body).forEach((tr) => {
      const it = R.issued.find((x) => x.id === Number(tr.dataset.pf)); if (!it) return;
      const v0 = prefillVals(it); const val = (k) => { const el = tr.querySelector(`[data-pf-k="${k}"]`); return el ? el.value.trim() : undefined; };
      const book = val('book'); const no = val('no'); const type = val('type');
      if (book !== undefined && book && no && (book !== v0.book || no !== v0.no || type !== v0.type)) rc.push({ id: it.id, type, book, no, src: 'ระบุล่วงหน้า' });
      const row = { id: it.id }; let ch = false;
      const ln = val('letter_no'); const ld = val('letter_date');
      if (ln !== undefined && (ln !== v0.letter_no || (ld || '') !== (v0.letter_date || ''))) { row.letter_no = ln; row.letter_date = ld; ch = true; }
      const pd = val('pay_date');
      if (pd !== undefined && pd && pd !== v0.pay_date) {
        row.entry_date = pd; ch = true;
        const sd = (it.report && it.report.serve_date) || photoServeIso(null, it);
        if (sd && pd > sd) late.push(`${caseNoOf(it)} (จ่าย ${L.thaiDateShort(pd)} · ส่ง ${L.thaiDateShort(sd)})`);
      }
      if (ch) pf.push(row);
    });
    if (!rc.length && !pf.length) return toast('info', 'ไม่มีข้อมูลที่เปลี่ยน');
    if (late.length) {
      const q = await Swal.fire({ icon: 'warning', title: 'วันที่จ่ายหมายหลังวันที่ส่งหมาย', html: `วันที่จ่ายหมายต้องไม่หลังวันที่ส่งหมาย:<div class="sr-muted" style="text-align:left;margin-top:6px">${late.slice(0, 12).map(esc).join('<br>')}${late.length > 12 ? `<br>… อีก ${late.length - 12} รายการ` : ''}</div>`,
        showCancelButton: true, confirmButtonText: 'บันทึกต่อ', cancelButtonText: 'กลับไปแก้ไข' });
      if (!q.isConfirmed) return;
    }
    try {
      if (rc.length) await api('sr_issued_receipt', { items: rc });
      if (pf.length) await api('sr_issued_prefill', { items: pf });
      const nPay = pf.filter((x) => x.entry_date).length; const nLet = pf.filter((x) => x.letter_no !== undefined).length;
      toast('success', `บันทึกแล้ว${nPay ? ` · วันที่จ่ายหมาย ${nPay}` : ''}${rc.length ? ` · ใบเสร็จ ${rc.length}` : ''}${nLet ? ` · หนังสือนำส่ง ${nLet}` : ''} รายการ`);
      FL.open = 'prefill';
      await loadIssued().catch(() => {});
      renderFlow(body);
    } catch (e) { fail(e); }
  }

  function stepHead(n, title, state, sub) {
    const ic = state === 'done' ? '<i class="fa-solid fa-check"></i>' : state === 'lock' ? '<i class="fa-solid fa-lock"></i>' : n;
    return `<div class="sr-step-head"><span class="sr-step-no ${state}">${ic}</span><div><div class="sr-step-title">${title}</div>${sub ? `<div class="sr-muted">${sub}</div>` : ''}</div></div>`;
  }

  async function renderFlow(body) {
    body = body || $('#srBody'); if (!body) return;
    // v2.20.1: โหลดภาพ / บัญชีจ่ายหมาย / บันทึกข้อความ พร้อมกัน (เดิมรอทีละอย่าง)
    const needRows = !sheetRows().length;
    if (needRows) body.innerHTML = '<div class="sr-card"><div class="sr-empty"><i class="fa-solid fa-spinner fa-spin"></i> กำลังโหลดภาพส่งหมาย...</div></div>';
    await Promise.all([needRows ? ensureSheetRows() : null, R.loadedIssued ? null : loadIssued().catch(() => {}), loadMemosFresh(60000)]);
    if (R.sub !== 'flow') return;
    // ถึงรอบเลื่อนผู้ส่ง (สัปดาห์ที่ 3) → ถามก่อนเลื่อน วันละครั้ง
    if (!FL.prompting && !FL.promptedOnce) { FL.promptedOnce = true; FL.prompting = true; try { await maybePromptShift(); } catch (_) {} finally { FL.prompting = false; } if (R.sub !== 'flow') return; }
    await loadMemosFresh(60000);
    if (R.sub !== 'flow') return;
    const D = flowData();
    const { zone, cur, win } = D;
    const blockNote = !cur ? '' : cur.roster
      ? `${cur.role === 'backup' ? 'คุณเป็นผู้ส่งสำรอง/แทนในโซนนี้' : 'คุณเป็นผู้ส่งประจำโซนนี้'} · รอบผู้ส่ง ${thDay(L.parseIso(D.roster.period_start))} – ${thDay(L.parseIso(D.roster.period_end))}`
      : `ใช้โซนนี้ตั้งแต่วันจันทร์ที่ ${thDay(cur.blockStart)} · เปลี่ยนเป็น <b>${esc(cur.nextZone.label)}</b> อัตโนมัติวันจันทร์ที่ ${thDay(cur.nextChange)}`;
    const s1done = Boolean(zone);
    // v2.11.0: 3 ขั้นตอนชัดเจน — ① รายการจ่ายหมาย + ภาพส่งหมาย ② รายงานหมาย ③ บันทึกข้อความ/ใบสำคัญ (ไม่ล็อกขั้นใด)
    const nIss = D.issued.length;
    const photoDone = nIss > 0 && D.noPhoto.length === 0;
    const repDone = nIss > 0 && D.reported.length >= nIss;
    const memoNeed = roundMemoNeed(D);
    const memoDone = repDone && memoNeed.every((t) => t.memo);
    const p1state = photoDone ? 'done' : 'todo';
    const p2state = !nIss ? 'lock' : repDone ? 'done' : 'todo';
    const p3state = !nIss ? 'lock' : memoDone ? 'done' : 'todo';
    // v2.20.0: 4 ขั้นต่อเนื่องในหน้าเดียว — ① นำเข้า ② รายงานผล ③ ตรวจความถูกต้อง ④ ออกเอกสาร
    const itemIssues = nIss ? validateItems(D) : [];
    const nErr = itemIssues.filter((x) => x.lv === 'err').length;
    const memoIssues0 = FL.chkCache && FL.chkCache.key === chkKey(D, memoNeed) ? FL.chkCache.list : null;
    const nErrAll = nErr + (memoIssues0 || []).filter((x) => x.lv === 'err').length;
    const chkDone = nIss > 0 && repDone && memoIssues0 && nErrAll === 0;
    const pcState = !nIss ? 'lock' : chkDone ? 'done' : 'todo';
    const curPhase = !nIss || (!photoDone && !D.reported.length) ? 1 : !repDone ? 2 : !chkDone ? 3 : 4;
    const s2state = 'todo'; const s3state = 'todo'; const s4state = p2state; // (ชื่อเดิมที่ใช้ด้านล่าง)
    const stepper = [['นำเข้าบัญชีจ่ายหมาย / ใบเสร็จ', p1state, photoDone ? `ภาพครบ ${nIss}/${nIss}` : nIss ? `${nIss} หมาย · ภาพ ${nIss - D.noPhoto.length}/${nIss}` : 'ยังไม่นำเข้า'],
      ['รายงานผล', p2state, nIss ? `${D.reported.length}/${nIss}` : ''],
      ['ตรวจความถูกต้อง', pcState, !nIss ? '' : nErrAll ? `ต้องแก้ ${nErrAll}` : memoIssues0 ? 'ถูกต้อง' : 'กำลังตรวจ'],
      ['ออกเอกสาร', p3state, memoNeed.length ? memoNeed.map((t) => `${t.label} ${t.memo ? '✓' : '—'}`).join(' · ') : '']]
      .map(([t, st, sub], i) => `<a href="#flPhase${i + 1}" class="sr-stepper-item ${st} ${curPhase === i + 1 ? 'current' : ''}"><span>${st === 'done' ? '<i class="fa-solid fa-check"></i>' : i + 1}</span><div>${t}${sub ? `<small>${sub}</small>` : ''}</div></a>`).join('<i class="fa-solid fa-chevron-right sr-stepper-sep"></i>');

    // ① โซน + ช่วงเวลา (Pre-set ของศาล + ตารางผู้ส่งประจำโซน)
    const preset = D.preset;
    const presets = zonePresets();
    const senderOf = (z) => { const a = D.roster && D.roster.assign[z.key]; return a ? (a.sender || '') : ''; };
    const zoneOpts = D.groups.map((z) => `<option value="${esc(z.key)}" ${zone && z.key === zone.key ? 'selected' : ''}>โซน ${z.no}: ${esc(z.label)}${senderOf(z) ? ` — ${esc(senderOf(z))}` : ''}${cur && z.key === cur.zone.key ? ' (โซนของฉัน)' : ''}</option>`).join('');
    const prevHint = !D.per && cur && !cur.roster && !FL.viewZone && cur.blockStart.getTime() > win.from && D.groups.length > 1
      ? `<div class="sr-note" style="margin-top:10px"><i class="fa-solid fa-circle-info"></i> ช่วงรายงานนี้คาบเกี่ยวโซนก่อนหน้า — <a href="#" data-fl="viewprev">ดูรายการของ${esc(cur.prevZone.label)}</a></div>` : '';
    const areaText = (z) => (z.keywords || []).concat(z.areas.map((a) => (a.subdistrict ? `ต.${a.subdistrict}${a.moo === 'with' ? ' (มีหมู่)' : a.moo === 'without' ? ' (ไม่มีหมู่)' : ''}` : `อ.${a.district}`))).join(', ');
    // แจ้งถึงรอบเลื่อนผู้ส่ง (เข้าสัปดาห์ที่ 3) — ชะลอได้ระหว่างรายงานผล (ไม่เกินวันพุธ)
    // v2.20: แจ้งถึงรอบเลื่อนผู้ส่ง — เฉพาะแอดมินของศาล/ผู้ดูแลระบบ (ผู้ใช้ทั่วไปไม่ต้องทำอะไร)
    const shiftNote = D.rs && D.rs.due && isZoneMgr() ? `<div class="sr-note ${D.rs.afterReport ? 'warn' : ''}" style="margin-top:10px"><i class="fa-solid fa-arrows-rotate"></i>
        ถึงรอบเลื่อนผู้ส่งลง 1 โซนแล้ว (รอบใหม่เริ่มวันจันทร์ที่ ${thDay(D.rs.nextStart)}${D.rs.steps > 1 ? ` · ค้าง ${D.rs.steps} รอบ` : ''}) —
        ${D.rs.afterReport ? 'เลยสัปดาห์รายงานผลของรอบเดิมแล้ว ควรเลื่อนโซน' : `ยังอยู่ในสัปดาห์รายงานผลของรอบเดิม (ถึงวันศุกร์ที่ ${thDay(D.rs.reportUntil)})`}
        · <a href="#" data-fl="shift">เลื่อนผู้ส่งตอนนี้</a> · บัญชีจ่ายหมายของโซนใหม่นำเข้าและตรวจได้ตามปกติ</div>` : '';
    let s1body;
    if (!presets.length) {
      s1body = `<div class="sr-note warn"><i class="fa-solid fa-map-location-dot"></i> ยังไม่ได้ตั้งค่าโซนจ่ายหมาย — นำเข้าไฟล์ Excel ตารางโซน (โซน / เขตตำบล/อำเภอ / ผู้ส่ง) หรือกำหนดเองว่าแต่ละโซนมีตำบล/อำเภอใดบ้าง</div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">${isZoneMgr() ? '<button class="sr-btn primary lg" data-fl="zimport"><i class="fa-solid fa-file-excel"></i> นำเข้าตารางโซนจาก Excel</button>' : '<span class="sr-muted">แจ้งแอดมินของศาลให้นำเข้าตารางโซน</span>'}<button class="sr-btn lg" data-fl="zsettings"><i class="fa-solid fa-sliders"></i> ตั้งค่าโซนเอง</button></div>`;
    } else if (!preset) {
      s1body = `<div class="sr-note warn"><i class="fa-solid fa-map-location-dot"></i> ยังไม่ได้เลือก Pre-set โซนจ่ายหมายที่ศาลใช้งาน</div>
        <div style="margin-top:10px"><button class="sr-btn primary" data-fl="zsettings"><i class="fa-solid fa-sliders"></i> เลือก/ตั้งค่า Pre-set</button></div>`;
    } else if (!zone) {
      const pz = D.groups;
      s1body = `<div class="sr-note warn"><i class="fa-solid fa-user-clock"></i> ไม่พบชื่อของคุณในช่อง "ผู้ส่ง" ของตารางโซน "${esc(preset.name)}" — ให้ผู้ดูแลกำหนดชื่อผู้ส่งในตารางโซน หรือเลือกโซนที่รับผิดชอบเอง</div>
        ${!isZoneMgr() ? '<div class="sr-note" style="margin-top:10px"><i class="fa-solid fa-circle-info"></i> โซนจ่ายหมายกำหนดโดยแอดมินของศาล — แจ้งแอดมินให้ใส่ชื่อของคุณในตารางโซนและผู้ส่ง</div>' : ''}
        <div class="sr-toolbar" style="margin-top:10px;${isZoneMgr() ? '' : 'display:none'}">
          <label class="sr-muted">โซนที่รับผิดชอบ</label><select class="sr-select" id="flZoneInit" style="max-width:360px">${pz.map((z) => `<option value="${esc(z.key)}">โซน ${z.no}: ${esc(z.label)}</option>`).join('')}</select>
          <label class="sr-muted">เริ่มวันจันทร์ที่</label><input type="date" class="sr-input" id="flAnchor" value="${L.dIso(L.mondayOf(new Date()))}">
          <button class="sr-btn primary" data-fl="zinit"><i class="fa-solid fa-check"></i> ใช้โซนนี้</button>
          <button class="sr-btn" data-fl="zsettings"><i class="fa-solid fa-sliders"></i> ตารางโซน/ผู้ส่ง</button></div>`;
    } else {
      const sender = senderOf(zone);
      s1body = `<div class="sr-flow-zone">
          <div class="sr-flow-box"><div class="sr-kicker">${FL.viewZone ? 'กำลังดูโซน' : D.detected ? 'โซนตามบัญชีจ่ายหมาย' : 'โซนจ่ายหมายของฉัน'} · โซน ${zone.no}/${D.groups.length}${sender ? ` · ผู้ส่ง: ${esc(sender)}` : ''}</div><div class="sr-flow-big">${esc(zone.label)}</div>
            ${areaText(zone) !== zone.label ? `<div class="sr-muted">${esc(areaText(zone))}</div>` : ''}
            <div class="sr-muted" style="margin-top:4px">${FL.viewZone ? '<a href="#" data-fl="backcur">กลับไปโซนตามบัญชีจ่ายหมาย/โซนของฉัน</a>' : D.detected ? `ตรวจจากบัญชีจ่ายหมาย (${D.per.items.length} รายการ): ${D.breakdown.map((b) => `โซน ${b.zone.no} ${esc(b.zone.label)} ${b.n}`).join(' · ')}${D.outside.length ? ` · นอกโซน ${D.outside.length}` : ''}${D.breakdown.length > 1 ? ' — แสดงทุกรายการในบัญชี (เลือก "ดูโซน" เพื่อกรอง)' : ''}` : blockNote}</div></div>
          <div class="sr-flow-box"><div class="sr-kicker">${win.fromExcel ? 'ช่วงวันที่จ่ายหมาย (ตามบัญชีจ่ายหมาย Excel)' : 'ช่วงเวลาเบื้องต้น (ยังไม่มีบัญชีจ่ายหมายของช่วงนี้)'}</div><div class="sr-flow-big">${thDay(win.start)} – ${thDay(win.end)}</div><div class="sr-muted">วัน${thDayLong(win.start)} ถึงวัน${thDayLong(win.end)}</div>
            ${win.fromExcel ? '<div class="sr-muted">ภาพส่งหมาย: ตั้งแต่วันแรกที่จ่ายหมาย ถึง 14 วันหลังวันสุดท้าย</div>' : '<div class="sr-muted">จันทร์สัปดาห์ก่อน – ศุกร์สัปดาห์นี้ · เมื่อนำเข้าบัญชีจ่ายหมายแล้วจะใช้ช่วงวันที่ใน Excel แทน</div>'}
            <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              ${D.periods.length ? `<select class="sr-select" id="flPeriod" style="max-width:300px">${D.periods.map((p) => `<option value="${esc(p.key)}" ${D.per && D.per.key === p.key ? 'selected' : ''}>รอบจ่ายหมาย ${thDay(L.parseIso(p.start))} – ${thDay(L.parseIso(p.end))} (${p.items.length})</option>`).join('')}${D.win.fromRoster ? `<option value="" selected>รอบปัจจุบันตามตารางผู้ส่ง ${thDay(D.win.start)} – ${thDay(D.win.end)} (ยังไม่นำเข้าบัญชีจ่ายหมาย)</option>` : ''}<option value="cal" ${!D.per && !D.win.fromRoster ? 'selected' : ''}>ช่วงปฏิทิน (จันทร์สัปดาห์ก่อน – ศุกร์)</option></select>` : ''}
              ${D.win.fromRoster ? `<div class="sr-import-cta"><div><b><i class="fa-solid fa-arrows-rotate"></i> เลื่อนโซนแล้ว — นำเข้าบัญชีจ่ายหมายของรอบใหม่เพื่อทำงานต่อ</b><span>นำเข้าแล้ว รายการจะขึ้นในหน้ารายงานหมาย แผนที่และหมุด และแอปบนมือถือทันที</span></div><button class="sr-btn primary lg" data-fl="import"><i class="fa-solid fa-file-excel"></i> นำเข้าบัญชีจ่ายหมาย (Excel)</button></div>` : ''}
              ${D.win.fromRoster ? `<div class="sr-note warn" style="margin-top:6px">เลื่อนโซนแล้ว — รอบปัจจุบัน ${thDay(D.win.start)} – ${thDay(D.win.end)}${D.cur && D.cur.zone ? ` · โซน <b>${esc(D.cur.zone.label)}</b>` : ''} ยังไม่ได้นำเข้าบัญชีจ่ายหมาย (Excel) ของรอบนี้ · รายงานหมายของรอบเดิมเลือกได้จากรายการรอบด้านบน</div>` : ''}
              ${!D.per ? `<button class="sr-btn sm" data-fl="wkprev"><i class="fa-solid fa-chevron-left"></i> สัปดาห์ก่อน</button>${FL.weekOffset ? '<button class="sr-btn sm" data-fl="wknow">สัปดาห์นี้</button>' : ''}<button class="sr-btn sm" data-fl="wknext" ${FL.weekOffset >= 0 ? 'disabled' : ''}>สัปดาห์ถัดไป <i class="fa-solid fa-chevron-right"></i></button>` : ''}</div></div>
        </div>
        ${D.detected && D.expected && !FL.viewZone && D.detected.key !== D.expected.key ? `<div class="sr-note warn" style="margin-top:10px"><i class="fa-solid fa-triangle-exclamation"></i> บัญชีจ่ายหมายรอบนี้เป็นของ <b>${esc(D.detected.label)}</b> แต่ตามตารางผู้ส่ง รอบวันที่นี้คุณอยู่ <b>${esc(D.expected.label)}</b> — ตรวจว่านำเข้าไฟล์ถูกคน/ถูกรอบ หรือ <a href="#" data-fl="zsettings">แก้ไขตารางผู้ส่ง</a></div>` : ''}
        ${D.per && D.outside.length ? `<div class="sr-note" style="margin-top:10px"><i class="fa-solid fa-circle-info"></i> มี ${D.outside.length} รายการในบัญชีจ่ายหมายรอบนี้ที่ไม่อยู่ในโซนใดของ Pre-set (${esc([...new Set(D.outside.map((it) => 'อ.' + (it.district || '?')))].slice(0, 6).join(', '))}) — ตรวจการตั้งค่าโซน หรือเลือก "ดูโซน" อื่น</div>` : ''}
        ${shiftNote}
        <div class="sr-toolbar" style="margin-top:12px">
          <span class="sr-muted">Pre-set: <b>${esc(preset.name)}</b></span>
          <label class="sr-muted">ดูโซน</label><select class="sr-select" id="flZone" style="max-width:380px">${zoneOpts}</select>
          ${FL.viewZone && !(cur && cur.roster) && isZoneMgr() ? `<button class="sr-btn primary" data-fl="zsetview"><i class="fa-solid fa-thumbtack"></i> ใช้เป็นโซนของฉัน</button>` : ''}
          <button class="sr-btn" data-fl="zsettings"><i class="fa-solid fa-sliders"></i> ตารางโซน/ผู้ส่ง</button>
          ${isAdmin() ? `<label class="sr-muted" style="margin-left:auto"><input type="checkbox" id="flAll" ${FL.all ? 'checked' : ''}> แสดงภาพของผู้ใช้ทุกคน</label>` : ''}
        </div>${prevHint}`;
    }
    const s1 = `<div class="sr-card sr-step sr-round-card"><div class="sr-step-head"><span class="sr-step-no done"><i class="fa-solid fa-calendar-week"></i></span><div><div class="sr-step-title">รอบรายงานหมาย</div><div class="sr-muted">${(() => { const rr = rosterOf(activePreset()); return L.cycleDays(rr) === 7 ? 'รอบละ 1 สัปดาห์ตามบัญชีจ่ายหมาย (Excel) และรายงานผลในสัปดาห์ถัดไป' : 'รอบละ 2 สัปดาห์ตามบัญชีจ่ายหมาย (Excel) และรายงานผลในสัปดาห์ที่ 3'; })()} · โซนกำหนดโดยแอดมินของศาล</div></div></div>${s1body}</div>`;

    // ② ภาพส่งหมาย
    const upRows = D.uploads.map((p, i) => {
      const m = D.itemsOfPhoto.get(p.id) || [];
      return `<tr><td>${i + 1}</td><td><img class="sr-thumb" src="${esc(p.thumb)}" data-view="${esc(p.id)}" referrerpolicy="no-referrer" loading="lazy" alt=""></td>
        <td><b>${esc(p.caseNo || '-')}</b></td><td>${m.length === 1 ? photoPlaceHtml(p, m[0], { sync: true }) : esc(p.loc)}</td><td style="white-space:nowrap">${esc(p.at)}</td>
        <td>${!D.issued.length ? '<span class="sr-muted">รอตรวจกับบัญชี</span>' : m.length ? m.map((it) => `<span class="sr-chip ok">${esc(it.kind === 'T' ? it.t_no : it.black_no)}</span>`).join(' ') : '<span class="sr-chip warn">ไม่พบในบัญชีจ่ายหมาย</span>'}</td>
        <td class="ctr"><button class="sr-btn sm" data-fl-dl="${esc(p.id)}" title="ดาวน์โหลดภาพ"><i class="fa-solid fa-download"></i></button></td></tr>`;
    }).join('');
    const s2 = `<details class="sr-gap sr-photos" ${FL.open === 'photos' ? 'open' : ''}><summary><i class="fa-regular fa-images"></i> ภาพส่งหมายในช่วงนี้ ${D.uploads.length} ภาพ <span class="sr-muted">(ถ่ายจากแอปบนมือถือ / แนบภาพ / อัปโหลดจากมือถือ แท็บเล็ต PC)</span></summary>
      <div class="sr-toolbar" style="margin-top:8px"><span class="grow"></span>
        <button class="sr-btn sm" data-fl="refresh"><i class="fa-solid fa-rotate-right"></i> รีเฟรช</button>
        <button class="sr-btn sm" data-fl="upload"><i class="fa-solid fa-cloud-arrow-up"></i> อัปโหลดภาพ</button>
        ${D.uploads.length ? '<button class="sr-btn sm" data-fl="zip"><i class="fa-solid fa-file-zipper"></i> ดาวน์โหลดภาพทั้งหมด (.zip)</button>' : ''}</div>
      ${D.uploads.length ? `<div class="sr-scroll" style="margin-top:8px;max-height:380px"><table class="sr-table"><thead><tr><th>#</th><th>ภาพ</th><th>เลขคดี</th><th>สถานที่ส่งหมาย</th><th>วันที่/เวลา</th><th>บัญชีจ่ายหมาย</th><th class="ctr"></th></tr></thead><tbody>${upRows}</tbody></table></div>`
        : `<div class="sr-empty" style="padding:14px 10px">ยังไม่มีภาพส่งหมายใน${esc(zone.label)} ช่วง ${thDay(win.start)} – ${thDay(win.end)} — ภาพที่ถ่ายด้วยแอปบนมือถือจะขึ้นที่นี่อัตโนมัติ</div>`}
    </details>`;

    // ③ นำเข้าบัญชีจ่ายหมาย + ตรวจความครบถ้วน
    const chk = (label, n, cls, key) => `<div class="sr-flow-stat ${cls}" ${key ? `data-fl-show="${key}"` : ''}><b>${n}</b><span>${label}</span></div>`;
    const gapRows = (list, kind) => list.map((x) => kind === 'nophoto'
      ? `<tr><td><b>${esc(x.kind === 'T' ? x.t_no : x.black_no)}</b>${x.kind === 'T' ? ' <span class="sr-chip">หมาย ต.</span>' : ''}</td><td>${esc(x.summon_type)}</td><td>${esc(x.recipient)}</td><td>${esc(x.address_raw)} ต.${esc(x.subdistrict)} อ.${esc(x.district)}</td>
        <td class="ctr" style="white-space:nowrap"><button class="sr-btn sm sr-ico" data-fl-attach="${x.id}" title="แนบภาพส่งหมาย (บันทึกเข้าตารางประวัติ)" aria-label="แนบภาพส่งหมาย"><i class="fa-solid fa-camera"></i></button> <button class="sr-btn sm sr-ico" data-fl-nophoto="${x.id}" title="บันทึกโดยไม่มีภาพ (ผู้รับเซ็นรับหมายเอง)" aria-label="บันทึกโดยไม่มีภาพ"><i class="fa-solid fa-signature"></i></button></td></tr>`
      : `<tr><td><b>${esc(x.caseNo || '-')}</b></td><td colspan="2">${esc(x.loc)}</td><td>${esc(x.at)}</td></tr>`).join('');
    const s3 = `<div class="sr-card sr-step sr-phase ${curPhase === 1 ? 'current' : ''}" id="flPhase1">${stepHead(1, 'นำเข้ารายการจ่ายหมาย (Excel) และภาพส่งหมาย', p1state, 'นำเข้าไฟล์ "บัญชีจ่ายหมาย พนักงานศาลนี้ส่ง" ได้ทุกเมื่อ กี่ครั้งก็ได้ (ระบบตรวจรายการซ้ำให้) · ภาพที่ถ่ายจากแอปหรือแนบภาพจะจับคู่กับรายการให้อัตโนมัติ · ภาพครบแล้วไปขั้นที่ 2')}
      ${`<div class="sr-toolbar">
          <button class="sr-btn primary" data-fl="import"><i class="fa-solid fa-file-excel"></i> ${D.recentBatch ? 'นำเข้าบัญชีจ่ายหมายอีกครั้ง' : 'นำเข้าบัญชีจ่ายหมาย (Excel)'}</button>
          <span class="sr-muted">${D.recentBatch ? `นำเข้าล่าสุด: ${esc(D.recentBatch.source_file || '-')} (${esc(new Date(D.recentBatch.created_at).toLocaleString('th-TH'))})` : 'ยังไม่ได้นำเข้าบัญชีจ่ายหมายในช่วงนี้'}</span></div>
        ${D.issued.length ? `<div class="sr-flow-stats">${chk('หมายในบัญชีรอบนี้', D.issued.length, '')}${chk('มีภาพส่งหมายแล้ว', D.withPhoto.length, 'ok')}${D.noPhotoOk.length ? chk('ไม่ต้องมีภาพ (รายงานแล้ว)', D.noPhotoOk.length, 'ok') : ''}${chk('ยังไม่มีภาพ', D.noPhoto.length, D.noPhoto.length ? 'warn' : 'ok', 'nophoto')}${chk('ภาพที่ไม่พบในบัญชี', D.orphan.length, D.orphan.length ? 'bad' : 'ok', 'orphan')}</div>
          ${D.noPhoto.length ? `<details class="sr-gap" ${FL.open === 'nophoto' ? 'open' : ''}><summary>หมายในบัญชีที่ยังไม่มีภาพส่งหมาย (${D.noPhoto.length})</summary><div class="sr-scroll" style="max-height:260px"><table class="sr-table"><thead><tr><th>เลขคดี</th><th>หมาย</th><th>ผู้รับ</th><th>ที่อยู่</th><th class="ctr"></th></tr></thead><tbody>${gapRows(D.noPhoto, 'nophoto')}</tbody></table></div>
            <div class="sr-muted" style="margin-top:6px">ถ้าส่งแล้วแต่ยังไม่อัปโหลดภาพ <a href="#" data-fl="upload">ไปหน้าอัปโหลดภาพ</a> — ถ้าไม่มีภาพถ่าย (เช่น ผู้รับเซ็นรับหมายเอง) กด <b>บันทึกโดยไม่มีภาพ</b></div></details>` : ''}
          ${D.orphan.length ? `<details class="sr-gap bad" ${FL.open === 'orphan' ? 'open' : ''}><summary>ภาพที่ไม่พบในบัญชีจ่ายหมาย (${D.orphan.length}) — ตรวจเลขคดีที่บันทึกตอนถ่ายภาพ</summary><div class="sr-scroll" style="max-height:220px"><table class="sr-table"><thead><tr><th>เลขคดี (จากภาพ)</th><th colspan="2">สถานที่</th><th>วันที่</th></tr></thead><tbody>${gapRows(D.orphan, 'orphan')}</tbody></table></div></details>` : ''}`
        : (D.recentBatch ? `<div class="sr-note warn" style="margin-top:10px"><i class="fa-solid fa-triangle-exclamation"></i> บัญชีจ่ายหมายที่นำเข้าไม่มีหมายของ${esc(zone.label)} ในช่วงนี้ — ตรวจว่าเลือกไฟล์ถูกช่วงวันที่/ถูกโซน</div>` : '')}`}
          ${s2}
      ${prefillHtml(D)}
      ${deletedHtml(D.per ? deletedInRound(D.per.start, D.per.end) : deletedInRound(win.startIso || '', win.endIso || ''))}
      ${nextBtn(1, { nIss, curPhase })}
    </div>`;

    // ④ สร้างแบบรายงานหมาย
    // แผนการเบิกหมายฟรี (คำนวณต่อรอบบัญชีจ่ายหมาย)
    const planOf = claimPlanner();
    let claimTotal = 0; let claimN = 0;
    const claimCell = (it) => {
      if (it.money_type === 'paid') return `หมายเงิน<div><b>${L.money2(it.price)}</b> บาท</div>`;
      const p = planOf(it); if (!p) return 'หมายฟรี';
      const h = p.blockedBy ? R.issued.find((x) => x.id === p.blockedBy) : null;
      const stale = it.report_status === 'printed' && it.report && it.report.claim !== false && p.mode !== 'none' && Number(it.report.claim_amount || 0) !== p.amount;
      return `<div style="white-space:nowrap">หมายฟรี</div>
        <select class="sr-select sr-claim-sel" data-fl-claim="${it.id}" ${h ? 'disabled title="บ้านเลขที่เดียวกันเบิกได้หมายแรกเท่านั้น — ไม่เบิกอัตโนมัติ"' : 'title="ระบบเลือกตามเกณฑ์: เบิกเต็มจำนวน · หมู่บ้านเดียวกันปรับเป็นครึ่งหนึ่ง · บ้านเดียวกันเบิกได้หมายแรก"'}>
          ${h ? '<option value="none" selected>ไม่เบิก (บ้านเดียวกัน)</option>' : `<option value="full" ${p.mode !== 'none' ? 'selected' : ''}>${p.eff === 'half' ? 'เบิกครึ่งหนึ่ง (หมู่บ้านเดียวกัน)' : 'เบิกเต็มจำนวน'}</option>
          <option value="none" ${p.mode === 'none' ? 'selected' : ''}>ไม่เบิก</option>`}</select>
        ${p.mode !== 'none' ? `<div class="sr-muted"><b style="color:#166534">${L.money2(p.amount)}</b>${p.eff === 'half' ? ` <span class="sr-chip warn" title="อัตราเต็ม ${L.money2(p.base)}">ครึ่ง${p.villageCount >= 2 ? ` · หมู่บ้านเดียวกัน ${p.villageCount}` : ''}</span>` : ''}${!p.base ? ' <span class="sr-chip red">ไม่พบอัตรา</span>' : ''}</div>` : ''}
        ${h ? `<div class="sr-muted" style="color:#b45309">บ้านเดียวกับที่ ${esc(h.seq || '-')} (เบิกแล้ว)</div>` : ''}
        ${stale ? '<div class="sr-chip red">ยอดเบิกเปลี่ยน — พิมพ์ใหม่</div>' : ''}`;
    };
    const repRow = (it, hl) => {
      const ph = D.photoMap.get(it.id) || [];
      let st = it.report_status === 'printed' ? '<span class="sr-chip ok">พิมพ์แล้ว</span>' : it.report_status === 'saved' ? '<span class="sr-chip ok">บันทึกแล้ว</span>' : '<span class="sr-chip">ยังไม่รายงาน</span>';
      const wmIso = it.report && it.report.serve_date && !it.report.serve_date_ok ? photoServeIso(it.report, it) : '';
      if (wmIso && wmIso !== it.report.serve_date) st += `<div><span class="sr-chip warn" title="วันที่ส่งหมายในรายงาน ${esc(L.thaiDateShort(it.report.serve_date))} ไม่ตรงกับวันที่บนภาพ ${esc(L.thaiDateShort(wmIso))}">วันที่ส่งไม่ตรงภาพ</span></div>`;
      return `<tr><td>${esc(it.seq || '')}${FL.newIds.has(it.id) ? '<div><span class="sr-chip ok">ใหม่</span></div>' : ''}</td><td><b>${hl(it.kind === 'T' ? it.t_no : it.black_no)}</b>${it.kind === 'T' ? `<div class="sr-muted">หมาย ต.${it.black_no ? ' · ' + hl(it.black_no) : ''}</div>` : (it.red_no ? `<div class="sr-muted">แดง ${hl(it.red_no)}</div>` : '')}</td><td>${hl(it.summon_type)}</td><td>${hl(it.recipient)}</td>
        <td style="min-width:220px;max-width:340px">${locCell(it, ph)}</td>
        <td>${claimCell(it)}</td>
        <td class="sr-rc-cell">${rcptCell(it, hl)}</td>
        <td><div style="display:flex;align-items:center;gap:6px;white-space:nowrap">${ph.length ? `<img class="sr-thumb" src="${esc(ph[0].thumb)}" data-view="${esc(ph[0].id)}" referrerpolicy="no-referrer" loading="lazy" alt="">${ph.length > 1 ? ` <span class="sr-muted">+${ph.length - 1}</span>` : ''} ` : (photoNotNeeded(it) ? '<span class="sr-chip ok" title="รายงานแล้วว่าไม่มีภาพประกอบ (เช่น รับหมายด้วยตนเอง / ส่งไม่ได้) — ไม่ต้องตรวจภาพ">ไม่ต้องมีภาพ</span> ' : '')}<button class="sr-btn sm sr-ico" data-fl-attach="${it.id}" title="${ph.length ? 'แนบภาพใหม่ (แทนภาพเดิม)' : 'แนบภาพส่งหมาย / บันทึกหมายเซ็นรับ'} (บันทึกเข้าตารางประวัติ)" aria-label="แนบรูป"><i class="fa-solid ${ph.length ? 'fa-camera-rotate' : 'fa-camera'}"></i></button></div></td>
        <td>${st}${frBadge(it)}</td>
        <td class="ctr" style="white-space:nowrap">${it.report_status && it.report_status !== 'none'
          ? `<button class="sr-btn sm sr-ico" data-fl-rep="${it.id}" title="แก้ไขรายงานหมาย" aria-label="แก้ไขรายงานหมาย"><i class="fa-solid fa-pen-to-square"></i></button>`
          : `<button class="sr-btn sm primary sr-ico" data-fl-rep="${it.id}" title="รายงานหมาย (กรอกผลการส่ง)" aria-label="รายงานหมาย"><i class="fa-solid fa-file-pen"></i></button>`}
          ${it.money_type === 'paid' ? `<button class="sr-btn sm sr-ico" data-fl-rcpt="${it.id}" title="อัปโหลดรูปใบเสร็จของคดีนี้ (อ่านเลขใบเสร็จ + วันที่จ่ายหมาย)" aria-label="อัปโหลดรูปใบเสร็จ"><i class="fa-solid fa-receipt"></i></button>` : ''}
          ${it.report ? `<button class="sr-btn sm sr-ico" data-fl-word="${it.id}" title="ดาวน์โหลด Word" aria-label="ดาวน์โหลด Word"><i class="fa-solid fa-file-word"></i></button>` : ''}
          <button class="sr-btn sm sr-ico" data-fl-iedit="${it.id}" title="แก้ไขข้อมูลหมาย (เลขคดี / ผู้รับ / ที่อยู่ ที่นำเข้าจาก Excel)" aria-label="แก้ไขข้อมูลหมาย"><i class="fa-solid fa-pencil"></i></button>
          <button class="sr-btn sm sr-ico danger" data-fl-idel="${it.id}" title="ลบรายการนี้ออกจากรายการจ่ายหมาย (เก็บประวัติ กู้คืนได้)" aria-label="ลบรายการ"><i class="fa-solid fa-trash"></i></button></td></tr>`;
    };
    const pct = D.issued.length ? Math.round((D.reported.length / D.issued.length) * 100) : 0;
    D.issued.forEach((it) => { if (it.money_type === 'paid') return; const p = planOf(it); if (p && p.mode !== 'none') { claimTotal += p.amount; claimN += 1; } });
    FL.dtCtx = { D, repRow };
    const s4 = `<div class="sr-card sr-step sr-phase ${curPhase === 2 ? 'current' : ''}" id="flPhase2">${stepHead(2, 'รายงานหมาย (แบบรายงาน Word)', p2state, '<i class="fa-solid fa-file-pen"></i> รายงานหมาย · <i class="fa-solid fa-pen-to-square"></i> แก้ไขรายงาน · <i class="fa-solid fa-file-word"></i> ดาวน์โหลด Word · วันที่ส่งหมายตั้งต้นตามวันที่บนลายน้ำของภาพ · หมายฟรีเลือกการเบิกตามเกณฑ์ให้อัตโนมัติ')}
      ${s4state === 'lock' ? '<div class="sr-muted">นำเข้ารายการจ่ายหมาย (Excel) ในขั้นที่ 1 ก่อน</div>' : `${!photoDone ? `<div class="sr-note" style="margin-bottom:8px"><i class="fa-solid fa-circle-info"></i> ภาพส่งหมายยังไม่ครบ (${nIss - D.noPhoto.length}/${nIss}) — รายงานหมายที่มีภาพแล้วได้เลย</div>` : ''}<div class="sr-toolbar"><div class="sr-progress"><div style="width:${pct}%"></div></div><span><b>${D.reported.length}</b> / ${D.issued.length} รายการรายงานแล้ว</span><span class="sr-muted">· เบิกหมายฟรี <b>${claimN}</b> หมาย รวม <b>${L.money2(claimTotal)}</b> บาท</span><span class="grow"></span>
          <button class="sr-btn primary" data-fl="receipts" title="อัปโหลดไฟล์ PDF รวมใบเสร็จ หรือภาพใบเสร็จรายคดี — ระบบอ่านเล่มที่/เลขที่/เลขคดี/วันที่ แล้วบันทึกในรายงานหมายให้"><i class="fa-solid fa-receipt"></i> นำเข้าใบเสร็จ (PDF/ภาพ)</button>
          ${(() => { const n = autoReportCandidates(D).length; return n ? `<button class="sr-btn primary" data-fl="autorep" title="รายงานหมายที่มีภาพแล้วทั้งหมด: วันที่ส่ง = วันที่บนภาพ · วันที่รายงาน = วันนี้ (ไม่แตะหมายที่ส่งไม่ได้/ไม่มีภาพ)"><i class="fa-solid fa-camera"></i> รายงานหมายที่มีภาพ (${n})</button>` : ''; })()}
          <button class="sr-btn" data-fl="wordall" ${D.reported.length ? '' : 'disabled'}><i class="fa-solid fa-file-zipper"></i> ดาวน์โหลด Word ที่รายงานแล้ว (แยกไฟล์ / รวมไฟล์เดียว)</button></div>
        <div id="flDt" class="sr-dt">${dtShell()}</div>`}
      ${nextBtn(2, { nIss, curPhase })}
    </div>`;

    const sChk = chkHtml(D, { nIss, curPhase }, itemIssues, memoIssues0);
    const s5 = phase3Html(D, { repDone, nIss, curPhase, p3state, memoNeed, nErr: nErrAll });
    body.innerHTML = `<div class="sr-stepper sr-stepper3 sr-stepper4">${stepper}</div>${s1}${s3}${s4}${sChk}${s5}
      <div class="sr-muted" style="text-align:right;margin-top:4px"><a href="#" data-fl="legacy"><i class="fa-solid fa-route"></i> ดูรายการเส้นทางส่งหมายจากมือถือ (หน้าเดิม)</a></div>`;
    bindFlow(body, D);
    // v2.11.0: ปุ่มขั้นที่ 1 (ระบุล่วงหน้า) / ขั้นที่ 3 (บันทึกข้อความ) — ก่อนตัวจัดการเดิม
    const prevClick = body.onclick;
    body.onclick = async (e) => {
      if (e.target.closest('[data-fl-pf-save]')) return savePrefill(body);
      const pb = e.target.closest('[data-pf-bulk]');
      if (pb) {
        const v = ($('#pfBulkDate', body) || {}).value || '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return toast('warning', 'เลือกวันที่จ่ายหมายก่อน');
        let n = 0;
        $$('tr[data-pf] [data-pf-k="pay_date"]', body).forEach((inp) => { if (pb.dataset.pfBulk === 'all' || !inp.value) { inp.value = v; n += 1; inp.style.background = '#ecfeff'; } });
        return toast('info', `ใส่วันที่จ่ายหมาย ${L.thaiDateShort(v)} ให้ ${n} รายการ — กด "บันทึกข้อมูลที่ระบุไว้"`);
      }
      const idl = e.target.closest('[data-fl-idel]');
      if (idl) { const it = R.issued.find((x) => x.id === Number(idl.dataset.flIdel)); return it ? deleteIssuedItems([it], () => renderFlow(body)) : null; }
      const irs = e.target.closest('[data-irestore]');
      if (irs) return restoreIssuedItems([Number(irs.dataset.irestore)], () => renderFlow(body));
      const ie = e.target.closest('[data-fl-iedit]');
      if (ie) { const it = R.issued.find((x) => x.id === Number(ie.dataset.flIedit)); return it ? openIssuedEditor(it) : null; }
      const mk = e.target.closest('[data-p3-make]');
      if (mk) {
        mk.disabled = true;
        try { await makeRoundMemo(mk.dataset.p3Make, D); toast('success', 'จัดทำบันทึกข้อความแล้ว'); } catch (er) { fail(er); }
        return renderFlow(body);
      }
      const mb = e.target.closest('#flPhase4 [data-mword],#flPhase4 [data-mpdf],#flPhase4 [data-axlsx],#flPhase4 [data-apdf],#flPhase4 [data-rxlsx],#flPhase4 [data-rpdf],#flPhase4 [data-medit],#flPhase4 [data-rdate]');
      if (e.target.closest('[data-fl="recheck"]')) { FL.chkCache = null; return renderFlow(body); }
      if (e.target.closest('[data-fl-todo]')) {
        const fb = body.querySelector('#flDt [data-dt-f="todo"]'); if (fb) fb.click();
        const el = document.getElementById('flPhase2'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return;
      }
      const nx = e.target.closest('[data-fl-next],.sr-stepper4 a.sr-stepper-item,a[href^="#flPhase"]');
      if (nx) { e.preventDefault(); const id = (nx.getAttribute('href') || '').slice(1); const el = id && document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if (mb) return memoAction(mb, () => renderFlow(body));
      if (prevClick) return prevClick.call(body, e);
    };
    dtRender(body);
    // v2.20.0: ตรวจบันทึกข้อความเทียบกับรายงาน (ดึงรายการในบันทึก) แล้ววาดขั้นที่ 3 ใหม่
    if (nIss && !memoIssues0) {
      const key = chkKey(D, memoNeed);
      validateMemos(D, memoNeed).then((list) => {
        FL.chkCache = { key, list };
        if (R.sub === 'flow' && document.body.contains(body)) renderFlow(body);
      }).catch((e) => console.warn('chk', e));
    }
    setTimeout(() => { if (R.sub === 'flow' && document.body.contains(body)) maybePromptAutoReport(D, body).catch((e) => console.warn('autorep', e)); }, 700); // v2.17.5
    // รายงานครบแล้ว → จัดทำบันทึกข้อความของรอบให้อัตโนมัติ (ครั้งเดียวต่อรอบ/ประเภท)
    if (repDone && D.per && !(FL.all && isAdmin()) && D.per.end >= isoAdd(L.todayIso(), -35)) {
      FL.autoMade = FL.autoMade || {};
      const todo = memoNeed.filter((t) => !t.memo && !FL.autoMade[`${D.per.key}|${t.type}`]);
      if (todo.length) {
        todo.forEach((t) => { FL.autoMade[`${D.per.key}|${t.type}`] = 1; });
        (async () => {
          const done = [];
          for (const t of todo) { try { await makeRoundMemo(t.type, D); done.push(t.label); } catch (er) { console.warn('auto memo', er); } }
          if (done.length) { toast('success', `รายงานหมายครบแล้ว — จัดทำบันทึกข้อความ${done.join(' / ')}ให้แล้ว (ขั้นที่ 4)`); if (R.sub === 'flow') renderFlow(body); }
        })();
      }
    }
  }

  // ------------------------------------------------------------------
  // v2.10: ตารางสร้างแบบรายงานหมาย แบบ DataTables (ค้นหาอัจฉริยะ / กรอง / เรียง / แบ่งหน้า — ไม่ต้องเลื่อนหา)
  // เรียงตามลำดับในบัญชีจ่ายหมาย (Excel) เป็นค่าเริ่มต้น
  // ------------------------------------------------------------------
  const DT_FILTERS = [
    ['all', 'ทั้งหมด'], ['todo', 'ยังไม่รายงาน'], ['done', 'รายงานแล้ว'], ['nophoto', 'ยังไม่มีภาพ'],
    ['norcpt', 'หมายเงินยังไม่มีใบเสร็จ'], ['paid', 'หมายเงิน'], ['free', 'หมายฟรี'], ['new', 'นำเข้าใหม่'],
  ];
  /** ทำข้อความให้ค้นหาได้: เลขไทย→อารบิก, ตัดช่องว่าง/จุด/ขีด, ตัวพิมพ์เล็ก */
  const dtNorm = (v) => L.toArabicDigits(String(v == null ? '' : v)).toLowerCase().replace(/[\s.\-_,()]+/g, '');
  /** รูปแบบเลขคดีที่ใช้ค้นหาได้: "ผบE2749/2568" → ผบe2749/2568, ผบ2749/2568, 2749/2568, 2749/68, 2749 */
  function caseVariants(v) {
    const t = dtNorm(v); if (!t) return '';
    const out = [t, t.replace(/e/g, '')];
    const m = t.match(/^([^\d]*?)(\d{1,7})\/(\d{2,4})/);
    if (m) { const px = m[1].replace(/e/g, ''); out.push(`${m[2]}/${m[3]}`, `${m[2]}/${m[3].slice(-2)}`, m[2], `${px}${m[2]}/${m[3].slice(-2)}`, `${m[1]}${m[2]}/${m[3].slice(-2)}`); }
    return out.join(' ');
  }
  function dtHaystack(it, ph) {
    const rp = it.report || {};
    const st = it.report_status === 'printed' ? 'พิมพ์แล้ว รายงานแล้ว' : it.report_status === 'saved' ? 'บันทึกแล้ว รายงานแล้ว' : 'ยังไม่รายงาน';
    const ro = rcptOf(it);
    const rc = ro ? `${ro.book}/${ro.no} ${ro.book} ${ro.no} ${String(ro.no).replace(/\D+/g, '')} ใบเสร็จ` : (it.money_type === 'paid' ? 'ยังไม่มีใบเสร็จ' : '');
    return [
      '#' + (it.seq || ''), caseVariants(it.t_no), caseVariants(it.black_no), caseVariants(it.red_no),
      dtNorm(it.summon_type), dtNorm(it.recipient), dtNorm(it.defendant), dtNorm(it.plaintiff), dtNorm(it.payer_court),
      dtNorm(it.house_no), 'ม' + dtNorm(it.moo), 'หมู่' + dtNorm(it.moo), dtNorm(it.subdistrict), 'ต' + dtNorm(it.subdistrict), dtNorm(it.district), 'อ' + dtNorm(it.district),
      dtNorm(issuedAddr(it)), st, it.money_type === 'paid' ? 'หมายเงิน หมายนำ' : 'หมายฟรี หมายศาล', it.kind === 'T' ? 'หมายต หมายต่างจังหวัด' : '',
      dtNorm(rc), ph.length ? 'มีภาพ' : 'ไม่มีภาพ ยังไม่มีภาพ', FL.newIds.has(it.id) ? 'ใหม่' : '',
    ].join(' ');
  }
  function dtFilterOk(it, f, ph) {
    const rep = it.report_status && it.report_status !== 'none';
    const rp = it.report || {};
    switch (f) {
      case 'todo': return !rep;
      case 'done': return rep;
      case 'nophoto': return !ph.length && !photoNotNeeded(it);
      case 'norcpt': return it.money_type === 'paid' && !rp.rcpt_book && !L.parseReceiptRef(it.receipt_ref || '') && !(it.receipt_scan && it.receipt_scan.book);
      case 'paid': return it.money_type === 'paid';
      case 'free': return it.money_type !== 'paid';
      case 'new': return FL.newIds.has(it.id);
      default: return true;
    }
  }
  const dtOrder = (a, b) => issuedOrder(a, b);
  /** ใบเสร็จของหมาย: ที่บันทึกในรายงาน → ที่สแกน → จากบัญชีใบเสร็จ Excel */
  function rcptOf(it) {
    if (it.money_type !== 'paid') return null;
    const rp = it.report || {};
    if (rp.rcpt_book || rp.rcpt_no) return { type: rp.rcpt_type || 'pink', book: rp.rcpt_book || '', no: rp.rcpt_no || '', date: rp.receipt_date || '', src: 'report' };
    const sc = it.receipt_scan;
    if (sc && sc.book) return { type: sc.type, book: sc.book, no: sc.no, date: sc.date || '', src: 'scan' };
    const p = L.parseReceiptRef(it.receipt_ref || '');
    if (p && p.book) return { type: p.type, book: p.book, no: p.no, date: '', src: 'excel' };
    return null;
  }
  /** ช่องเลขใบเสร็จ: เล่มที่/เลขที่ ตามที่พิมพ์บนใบเสร็จ + วันที่ + ที่มา */
  function rcptCell(it, hl) {
    if (it.money_type !== 'paid') return '<span class="sr-muted">— (หมายฟรี)</span>';
    const r = rcptOf(it);
    if (!r) return `<span class="sr-chip warn">ยังไม่มีใบเสร็จ</span>${L.isEfilingCase(it) ? '<div class="sr-muted">ใช้ใบเสร็จ e-Filing</div>' : ''}`;
    const src = { report: ['ok', 'ในรายงาน'], scan: ['ok', 'สแกน'], excel: ['', 'จาก Excel'] }[r.src];
    return `<div class="sr-rc-no">${hl(r.book)}/${hl(r.no)}</div>
      <div class="sr-muted">${r.type === 'efiling' ? 'e-Filing' : 'ชมพู'}${r.date ? ` · ${esc(thDay(L.parseIso(r.date)))}` : ''}</div>
      <span class="sr-chip ${src[0]}">${src[1]}</span>`;
  }
  function dtShell() {
    const o = FL.dt;
    return `<div class="sr-dt-bar">
        <div class="sr-dt-search"><i class="fa-solid fa-magnifying-glass"></i><input id="flDtQ" type="search" autocomplete="off" placeholder="ค้นหา: เลขคดี (เช่น 2749 หรือ ผบ2749/68), เลข ต., ผู้รับหมาย, บ้านเลขที่ หมู่ ตำบล, สถานะ, ใบเสร็จ…" value="${esc(o.q)}"><button type="button" id="flDtClr" title="ล้างคำค้น" ${o.q ? '' : 'hidden'}><i class="fa-solid fa-xmark"></i></button></div>
        <label class="sr-dt-size">แสดง <select id="flDtSize" class="sr-select">${[10, 25, 50, 100, 0].map((n) => `<option value="${n}" ${o.size === n ? 'selected' : ''}>${n || 'ทั้งหมด'}</option>`).join('')}</select> รายการ</label>
      </div>
      <div class="sr-dt-chips" id="flDtChips"></div>
      <div class="sr-dt-wrap"><table class="sr-table sr-dt-table"><thead><tr>
        <th data-dt-sort="seq">ที่</th><th data-dt-sort="case">เลขคดี</th><th>หมาย</th><th data-dt-sort="recipient">ผู้รับหมาย</th><th>ที่ตั้ง (บัญชี / <i class="fa-solid fa-camera"></i> ภาพ)</th><th style="min-width:150px">ประเภท / การเบิก</th><th data-dt-sort="rcpt" style="min-width:130px">เลขใบเสร็จ</th><th>ภาพ</th><th data-dt-sort="status">สถานะ</th><th class="ctr">จัดการ</th>
      </tr></thead><tbody id="flDtBody"></tbody></table></div>
      <div class="sr-dt-foot"><span id="flDtInfo" class="sr-muted"></span><span class="grow"></span><div class="sr-dt-pager" id="flDtPager"></div></div>`;
  }
  function dtRender(body) {
    const host = $('#flDt', body || document); const ctx = FL.dtCtx;
    if (!host || !ctx) return;
    const o = FL.dt; const D = ctx.D;
    const all = D.issued.slice().sort(dtOrder);
    const phOf = (it) => D.photoMap.get(it.id) || [];
    // ค้นหา: ทุกคำต้องพบ (AND) — ไม่สนช่องว่าง จุด เลขไทย/อารบิก ตัว E ในเลขคดี
    const toks = String(o.q || '').trim().split(/\s+/).map(dtNorm).filter(Boolean);
    const hay = new Map();
    const matchQ = (it) => { if (!toks.length) return true; let h = hay.get(it.id); if (!h) { h = dtHaystack(it, phOf(it)); hay.set(it.id, h); } return toks.every((t) => h.includes(t) || h.includes(t.replace(/e/g, ''))); };
    const qList = all.filter(matchQ);
    const counts = {}; DT_FILTERS.forEach(([k]) => { counts[k] = qList.filter((it) => dtFilterOk(it, k, phOf(it))).length; });
    if (!counts[o.filter] && o.filter !== 'all') o.filter = 'all';
    let list = qList.filter((it) => dtFilterOk(it, o.filter, phOf(it)));
    const key = { seq: null, case: (it) => caseKeyLite(it.kind === 'T' ? it.t_no : it.black_no), recipient: (it) => String(it.recipient || ''), status: (it) => (it.report_status === 'printed' ? 2 : it.report_status === 'saved' ? 1 : 0),
      rcpt: (it) => { const r = rcptOf(it); return r ? `${r.type === 'efiling' ? 'b' : 'a'}|${String(r.book).replace(/\D+/g, '').padStart(6, '0')}|${String(r.no).replace(/\D+/g, '').padStart(7, '0')}` : 'z'; } }[o.sort];
    if (key) list = list.slice().sort((a, b) => { const x = key(a); const y = key(b); return (x < y ? -1 : x > y ? 1 : dtOrder(a, b)) * o.dir; });
    else if (o.dir < 0) list = list.slice().reverse();
    const size = o.size || list.length || 1;
    const pages = Math.max(1, Math.ceil(list.length / size));
    if (o.page >= pages) o.page = pages - 1; if (o.page < 0) o.page = 0;
    const rows = list.slice(o.page * size, o.page * size + size);
    const rx = toks.length ? new RegExp('(' + toks.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi') : null;
    const hl = (v) => { const t = esc(v == null ? '' : v); return rx ? t.replace(rx, '<mark>$1</mark>') : t; };
    $('#flDtBody', host).innerHTML = rows.length ? rows.map((it) => ctx.repRow(it, hl)).join('')
      : `<tr><td colspan="10"><div class="sr-empty"><i class="fa-solid fa-magnifying-glass"></i> ไม่พบรายการ${o.q ? ` ที่ตรงกับ "<b>${esc(o.q)}</b>"` : ''}</div></td></tr>`;
    $('#flDtChips', host).innerHTML = DT_FILTERS.filter(([k]) => k === 'all' || counts[k] || o.filter === k)
      .map(([k, t]) => `<button type="button" class="sr-dt-chip ${o.filter === k ? 'on' : ''}" data-dt-f="${k}">${t} <b>${counts[k] || 0}</b></button>`).join('');
    $('#flDtInfo', host).textContent = list.length ? `แสดง ${o.page * size + 1}–${Math.min(list.length, o.page * size + size)} จาก ${list.length} รายการ${list.length !== all.length ? ` (กรองจากทั้งหมด ${all.length})` : ''}` : `0 จาก ${all.length} รายการ`;
    const pg = []; const add = (p, t, dis, on) => pg.push(`<button type="button" data-dt-p="${p}" ${dis ? 'disabled' : ''} class="${on ? 'on' : ''}">${t}</button>`);
    add(o.page - 1, '<i class="fa-solid fa-chevron-left"></i>', o.page === 0);
    const win = new Set([0, pages - 1, o.page - 1, o.page, o.page + 1].filter((p) => p >= 0 && p < pages));
    let last = -1; [...win].sort((a, b) => a - b).forEach((p) => { if (p - last > 1) pg.push('<span>…</span>'); add(p, p + 1, false, p === o.page); last = p; });
    add(o.page + 1, '<i class="fa-solid fa-chevron-right"></i>', o.page >= pages - 1);
    $('#flDtPager', host).innerHTML = pages > 1 ? pg.join('') : '';
    $$('th[data-dt-sort]', host).forEach((th) => { th.classList.toggle('sorted', th.dataset.dtSort === o.sort); th.dataset.dir = o.dir > 0 ? 'asc' : 'desc'; });
    const clr = $('#flDtClr', host); if (clr) clr.hidden = !o.q;
    // การเลือกการเบิก (select) ในแถวที่วาดใหม่
    $$('select[data-fl-claim]', host).forEach((sel) => {
      sel.onchange = async () => {
        const it = R.issued.find((x) => x.id === Number(sel.dataset.flClaim)); if (!it) return;
        try { await setFreeClaim(it, sel.value); } catch (er) { fail(er); }
        renderFlow($('#srBody'));
      };
    });
    if (!host.__dtBound) {
      host.__dtBound = true;
      let tm = 0;
      host.addEventListener('input', (e) => {
        if (e.target.id !== 'flDtQ') return;
        clearTimeout(tm); tm = setTimeout(() => { o.q = e.target.value; o.page = 0; dtRender(); }, 180);
      });
      host.addEventListener('keydown', (e) => { if (e.target.id === 'flDtQ' && e.key === 'Escape') { e.target.value = ''; o.q = ''; o.page = 0; dtRender(); } });
      host.addEventListener('change', (e) => { if (e.target.id === 'flDtSize') { o.size = Number(e.target.value) || 0; o.page = 0; try { localStorage.setItem('slts_sr_dt_size', String(o.size)); } catch (_) {} dtRender(); } });
      host.addEventListener('click', (e) => {
        const f = e.target.closest('[data-dt-f]'); if (f) { o.filter = f.dataset.dtF; o.page = 0; dtRender(); return; }
        const p = e.target.closest('[data-dt-p]'); if (p && !p.disabled) { o.page = Number(p.dataset.dtP); dtRender(); host.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
        const th = e.target.closest('th[data-dt-sort]'); if (th) { const k = th.dataset.dtSort; if (o.sort === k) o.dir = -o.dir; else { o.sort = k; o.dir = 1; } dtRender(); return; }
        if (e.target.closest('#flDtClr')) { o.q = ''; o.page = 0; const i = $('#flDtQ', host); if (i) { i.value = ''; i.focus(); } dtRender(); }
      });
    }
  }
  /** คีย์เรียงเลขคดี: ปี → อักษร → เลข */
  const caseKeyLite = (v) => { const t = L.toArabicDigits(String(v || '')); const m = t.match(/([^\d]*)(\d+)\/(\d+)/); return m ? `${m[3]}|${m[1].replace(/[\sE.]/gi, '')}|${m[2].padStart(7, '0')}` : t; };
  try { const z = Number(localStorage.getItem('slts_sr_dt_size')); if (z || z === 0 && localStorage.getItem('slts_sr_dt_size') === '0') FL.dt.size = z; } catch (_) {}

  async function setZone(zoneKey, anchorIso, presetId) {
    const r = await api('sr_zone_set', { preset_id: presetId || (activePreset() && activePreset().id), zone_key: zoneKey, anchor: anchorIso });
    if (R.boot) R.boot.zone = r.zone;
    FL.viewZone = '';
  }
  /**
   * บันทึกรายการส่งหมายโดยไม่มีภาพถ่าย (เช่น ผู้รับเซ็นรับหมายเอง) จากรายการในบัญชีจ่ายหมาย
   * → เข้าตารางประวัติส่งหมายเหมือนรายการที่มีภาพ เพื่อให้รายงานหมายได้ครบ
   */
  async function recordNoPhoto(it) {
    if (!it) return false;
    const caseNo = caseNoOf(it);
    const loc = issuedLocText(it);
    const today = L.dIso(new Date());
    const res = await Swal.fire({
      title: 'บันทึกส่งหมายโดยไม่มีภาพถ่าย',
      html: `<div style="text-align:left;font-size:14px;line-height:1.7">
          <div><b>${esc(caseNo)}</b> · ${esc(it.summon_type || '')} · ${esc(it.recipient || '')}</div>
          <div class="sr-muted">${esc(loc)}</div>
          <label style="display:block;margin-top:10px;font-weight:700">เหตุที่ไม่มีภาพ</label>
          <select id="npReason" class="swal2-select" style="width:100%;margin:4px 0;display:block">
            <option>ผู้รับเซ็นรับหมายเอง (ไม่มีภาพถ่าย)</option>
            <option>มารับหมายที่ศาล (ไม่มีภาพถ่าย)</option>
            <option value="__other">อื่น ๆ (ระบุ)</option>
          </select>
          <input id="npOther" class="swal2-input" placeholder="ระบุเหตุผล" style="display:none;width:100%;margin:4px 0">
          <label style="display:block;margin-top:8px;font-weight:700">วันที่ส่งหมาย</label>
          <input id="npDate" type="date" class="swal2-input" value="${today}" max="${today}" style="width:100%;margin:4px 0">
        </div>`,
      showCancelButton: true, confirmButtonText: '<i class="fa-solid fa-floppy-disk"></i> บันทึก', cancelButtonText: 'ยกเลิก',
      didOpen: () => { const r = document.getElementById('npReason'); const o = document.getElementById('npOther'); r.onchange = () => { o.style.display = r.value === '__other' ? 'block' : 'none'; }; },
      preConfirm: () => {
        const r = document.getElementById('npReason').value; const o = document.getElementById('npOther').value.trim();
        if (r === '__other' && !o) { Swal.showValidationMessage('กรุณาระบุเหตุผล'); return false; }
        return { reason: r === '__other' ? o : r, date: document.getElementById('npDate').value || today };
      },
    });
    if (!res.isConfirmed) return false;
    return saveNoPhoto(it, res.value.reason, res.value.date);
  }
  /** วันที่ (yyyy-mm-dd) → ข้อความวันเวลาแบบไทยของระบบ (วันนี้ = เวลาปัจจุบัน, วันอื่น = 12:00) */
  function thaiStamp(d) {
    return (window.WatermarkEngine && window.WatermarkEngine.formatThaiDateTime) ? window.WatermarkEngine.formatThaiDateTime(d) : d.toLocaleString('th-TH');
  }
  /** ข้อมูลที่ตั้งสำหรับบันทึกเข้าระบบ — ตำบล/อำเภอ/จังหวัด ตามบัญชีจ่ายหมายเสมอ */
  function issuedPlace(it) {
    const u = currentUser() || {};
    return {
      caseNumber: caseNoOf(it), courtType: u.assignedCourt || u['ศาลที่สังกัด'] || '', province: issuedProvince(it),
      district: it.district || '', subdistrict: it.subdistrict || '', locationType: 'หมายบ้าน', locationText: issuedLocText(it),
      issuedId: it.id, // v2.10: ผูกรายการในตารางประวัติกับหมายนี้
      recipient: it.recipient || '', // v2.10.5: ภาพนี้เป็นของผู้รับคนไหน
    };
  }
  async function saveNoPhoto(it, reason, dateIso) {
    const today = L.dIso(new Date());
    const d = L.parseIso(dateIso || today); const now = new Date();
    if ((dateIso || today) !== today) d.setHours(12, 0, 0, 0); else d.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), 0);
    busy('กำลังบันทึกรายการ...');
    try {
      await SLTS.api('upload_image', Object.assign(issuedPlace(it), {
        dateTime: thaiStamp(d), noPhoto: true, noPhotoReason: reason, clientUploadId: 'nophoto-' + it.id + '-' + Date.now(),
      }));
      try { if (typeof window.loadGoogleSheetData === 'function') await window.loadGoogleSheetData(true, true); } catch (_) {}
      done(); toast('success', `บันทึก ${caseNoOf(it)} (ไม่มีภาพถ่าย) แล้ว`);
      return true;
    } catch (e) { done(); fail(e); return false; }
  }

  /**
   * แนบภาพส่งหมายจากหน้ารายงานหมาย (ไม่ต้องกรอกข้อมูล — ใช้ข้อมูลจากบัญชีจ่ายหมาย)
   * - ตรวจลายน้ำพิกัดบนภาพ (OCR) → มีแล้วไม่ประทับซ้ำ / ไม่มีจะประทับลายน้ำให้ (ถ้ามีพิกัด)
   * - พิกัดจากลายน้ำ → EXIF GPS → พิมพ์เอง ; วันที่ส่งหมายจากภาพ
   * - หรือเลือก "ไม่มีภาพถ่าย — ผู้รับเซ็นรับหมายเอง"
   * คืน { photoId } เมื่อบันทึกสำเร็จ, null เมื่อยกเลิก
   */
  async function attachPhoto(it) {
    if (!it) return null;
    const caseNo = caseNoOf(it);
    const existingNo = photosForIssued(it).find((p) => p.noPhoto && p.rowId);
    const nowLocal = toLocalInput(new Date());
    const st = { file: null, dataUrl: '', wm: null, token: 0 };
    const res = await Swal.fire({
      title: '<i class="fa-solid fa-camera"></i> แนบภาพส่งหมาย',
      width: 640,
      html: `<div style="text-align:left;font-size:14px;line-height:1.6">
        <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:10px;padding:8px 12px">
          <div><b>${esc(caseNo)}</b>${it.kind === 'T' ? ' <span class="sr-chip">หมาย ต.</span>' : ''} · ${esc(it.summon_type || '')} · ${esc(it.recipient || '')}</div>
          <div><i class="fa-solid fa-location-dot" style="color:#e11d48"></i> ${esc(issuedLocText(it))}</div>
          <div class="sr-muted" style="font-size:12px">ข้อมูลคดีและที่ตั้งใช้ตามบัญชีจ่ายหมาย — ไม่ต้องกรอก</div>
        </div>
        <div class="sr-radio" style="margin:10px 0 6px;display:flex;gap:14px;flex-wrap:wrap">
          <label><input type="radio" name="apMode" value="photo" checked> <b>แนบภาพถ่ายส่งหมาย</b></label>
          <label><input type="radio" name="apMode" value="nophoto"> <b>ไม่มีภาพถ่าย — ผู้รับเซ็นรับหมายเอง</b></label>
        </div>
        <div id="apPhoto">
          <input id="apFile" type="file" accept="image/jpeg,image/png,image/webp,image/heic" class="sr-input" style="width:100%">
          <div id="apPrevWrap" style="display:none;margin-top:8px;background:#0f172a;border-radius:10px;text-align:center"><img id="apPrev" style="display:block;margin:0 auto;max-height:220px;max-width:100%;border-radius:8px" alt=""></div>
          <div id="apStatus" class="sr-muted" style="margin-top:6px;font-size:13px">เลือกไฟล์ภาพ ระบบจะตรวจลายน้ำพิกัดและวันที่บนภาพให้</div>
          <label style="display:flex;gap:6px;align-items:flex-start;margin-top:6px"><input type="checkbox" id="apWm" style="margin-top:4px">
            <span><b>ภาพมีลายน้ำ/พิกัดบนภาพแล้ว</b> <span class="sr-muted">(ไม่ประทับลายน้ำซ้ำ — ถ้าไม่ติ๊ก ระบบจะประทับลายน้ำพิกัดให้)</span></span></label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
            <div><label style="font-weight:700;font-size:13px">พิกัดจุดส่งหมาย (lat, lng)</label>
              <input id="apCoord" class="sr-input" style="width:100%" placeholder="เช่น 17.4144, 102.7881">
              <div id="apMap" style="font-size:12px;margin-top:2px"></div></div>
            <div><label style="font-weight:700;font-size:13px">วันเวลาส่งหมาย</label>
              <input id="apDate" type="datetime-local" class="sr-input" style="width:100%" value="${nowLocal}" max="${nowLocal}">
              <div id="apDateSrc" class="sr-muted" style="font-size:12px;margin-top:2px"></div></div>
          </div>
          ${existingNo ? `<div class="sr-note warn" style="margin-top:8px;font-size:12px"><i class="fa-solid fa-circle-info"></i> หมายนี้เคยบันทึกแบบไม่มีภาพถ่าย (${esc(existingNo.reason)}) — ภาพที่แนบจะแทนที่รายการนั้น</div>` : ''}
        </div>
        <div id="apNo" style="display:none">
          <label style="display:block;font-weight:700">เหตุที่ไม่มีภาพ</label>
          <select id="apReason" class="sr-select" style="width:100%;margin:4px 0">
            <option>ผู้รับเซ็นรับหมายเอง (ไม่มีภาพถ่าย)</option><option>มารับหมายที่ศาล (ไม่มีภาพถ่าย)</option><option value="__other">อื่น ๆ (ระบุ)</option></select>
          <input id="apOther" class="sr-input" placeholder="ระบุเหตุผล" style="display:none;width:100%;margin:4px 0">
          <label style="display:block;margin-top:6px;font-weight:700">วันที่ส่งหมาย</label>
          <input id="apNoDate" type="date" class="sr-input" value="${L.dIso(new Date())}" max="${L.dIso(new Date())}" style="width:100%">
        </div></div>`,
      showCancelButton: true, confirmButtonText: '<i class="fa-solid fa-cloud-arrow-up"></i> บันทึกเข้าระบบ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#1d4ed8',
      didOpen: (pop) => {
        const q = (id) => pop.querySelector('#' + id);
        const mode = () => (pop.querySelector('input[name=apMode]:checked') || {}).value;
        const syncMode = () => { const no = mode() === 'nophoto'; q('apPhoto').style.display = no ? 'none' : ''; q('apNo').style.display = no ? '' : 'none'; Swal.getConfirmButton().style.background = no ? '#7c3aed' : '#1d4ed8'; };
        pop.querySelectorAll('input[name=apMode]').forEach((r) => { r.onchange = syncMode; });
        q('apReason').onchange = () => { q('apOther').style.display = q('apReason').value === '__other' ? 'block' : 'none'; };
        const showMap = () => { const c = parseCoord(q('apCoord').value); q('apMap').innerHTML = c ? `<a href="${mapsLink(c.lat, c.lng)}" target="_blank" rel="noopener"><i class="fa-solid fa-map-location-dot"></i> ดูตำแหน่งบนแผนที่</a>` : (q('apCoord').value.trim() ? '<span style="color:#b91c1c">รูปแบบพิกัดไม่ถูกต้อง</span>' : '<span class="sr-muted">ไม่มีพิกัด</span>'); };
        q('apCoord').oninput = () => { q('apCoord').dataset.touched = '1'; showMap(); };
        q('apDate').oninput = () => { q('apDate').dataset.touched = '1'; q('apDateSrc').textContent = '(แก้ไขเอง)'; };
        showMap();
        q('apFile').onchange = async () => {
          const f = q('apFile').files && q('apFile').files[0]; if (!f) return;
          const tk = ++st.token; st.file = f; st.wm = null;
          try { st.dataUrl = await fileToDataUrl(f); } catch (_) { st.dataUrl = ''; }
          if (tk !== st.token) return;
          q('apPrev').src = st.dataUrl; q('apPrevWrap').style.display = st.dataUrl ? '' : 'none';
          const geo = window.SLTS && SLTS.geo;
          const setCoord = (c) => { if (c && !q('apCoord').dataset.touched) { q('apCoord').value = `${Number(c.lat).toFixed(6)}, ${Number(c.lng).toFixed(6)}`; showMap(); } };
          q('apStatus').innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังตรวจลายน้ำและวันที่บนภาพ…';
          const exif = geo && geo.readExif ? await geo.readExif(f).catch(() => null) : null;
          if (tk !== st.token) return;
          setCoord(exif);
          // วันที่ส่งหมาย (EXIF → ตัวอักษรบนภาพ → วันที่ไฟล์)
          (geo && geo.readPhotoDate ? geo.readPhotoDate(f, st.dataUrl).catch(() => null) : Promise.resolve(null)).then((r) => {
            if (tk !== st.token || q('apDate').dataset.touched) return;
            if (r && r.date) { q('apDate').value = toLocalInput(r.date); q('apDateSrc').textContent = r.source === 'exif' ? '(จากข้อมูลภาพถ่าย)' : r.source === 'ocr' ? '(อ่านจากวันที่บนภาพ — โปรดตรวจสอบ)' : '(จากวันที่ของไฟล์ — โปรดตรวจสอบ)'; }
            else q('apDateSrc').textContent = '(ไม่พบวันที่ในภาพ — แก้ไขได้)';
          });
          let wm = null;
          try { wm = geo && geo.readWatermark ? await geo.readWatermark(st.dataUrl) : null; } catch (_) { wm = null; }
          if (tk !== st.token) return;
          st.wm = wm;
          q('apWm').checked = Boolean(wm);
          if (wm) { setCoord(wm); q('apStatus').innerHTML = `<span style="color:#166534;font-weight:700"><i class="fa-solid fa-circle-check"></i> ตรวจพบลายน้ำพิกัดบนภาพ</span> (${Number(wm.lat).toFixed(4)}, ${Number(wm.lng).toFixed(4)}) — จะใช้ภาพตามเดิม ไม่ประทับซ้ำ`; }
          else if (exif) q('apStatus').innerHTML = '<span style="color:#1d4ed8;font-weight:700"><i class="fa-solid fa-location-crosshairs"></i> ไม่พบลายน้ำบนภาพ</span> — ใช้พิกัด GPS ในไฟล์ภาพ และระบบจะประทับลายน้ำให้';
          else q('apStatus').innerHTML = '<span style="color:#b45309;font-weight:700"><i class="fa-solid fa-triangle-exclamation"></i> ไม่พบลายน้ำและพิกัดในภาพ</span> — ใส่พิกัดเองได้ (ถ้าไม่ใส่ ระบบจะบันทึกภาพตามเดิมโดยไม่มีพิกัด)';
        };
      },
      preConfirm: () => {
        const pop = Swal.getPopup(); const q = (id) => pop.querySelector('#' + id);
        const mode = (pop.querySelector('input[name=apMode]:checked') || {}).value;
        if (mode === 'nophoto') {
          const r = q('apReason').value; const o = q('apOther').value.trim();
          if (r === '__other' && !o) { Swal.showValidationMessage('กรุณาระบุเหตุผล'); return false; }
          return { mode, reason: r === '__other' ? o : r, date: q('apNoDate').value };
        }
        if (!st.file || !st.dataUrl) { Swal.showValidationMessage('กรุณาเลือกไฟล์ภาพส่งหมาย'); return false; }
        const raw = q('apCoord').value.trim(); const c = raw ? parseCoord(raw) : null;
        if (raw && !c) { Swal.showValidationMessage('พิกัดไม่ถูกต้อง (ตัวอย่าง 17.4144, 102.7881)'); return false; }
        const d = q('apDate').value ? new Date(q('apDate').value) : new Date();
        if (isNaN(d) || d.getTime() > Date.now() + 864e5) { Swal.showValidationMessage('วันเวลาส่งหมายไม่ถูกต้อง'); return false; }
        return { mode, coord: c, date: d, hasWm: q('apWm').checked };
      },
    });
    if (!res.isConfirmed) return null;
    const v = res.value;
    if (v.mode === 'nophoto') return (await saveNoPhoto(it, v.reason, v.date)) ? { photoId: '' } : null;

    return uploadIssuedPhoto(it, st.dataUrl, v, existingNo);
  }
  /**
   * บันทึกภาพส่งหมายของรายการในบัญชีจ่ายหมายเข้าตารางประวัติส่งหมาย (ข้อมูลคดี/ที่ตั้งตามบัญชี)
   * v: { coord, date, hasWm } · existingNo: รายการแบบไม่มีภาพเดิม (แทนที่) · คืน { photoId } หรือ null
   */
  async function uploadIssuedPhoto(it, srcDataUrl, v, existingNo, opt) {
    const quiet = opt && opt.quiet;
    if (!quiet) busy(v.hasWm || !v.coord ? 'กำลังเตรียมภาพ...' : 'กำลังประทับลายน้ำและเตรียมภาพ...');
    try {
      const st = { dataUrl: srcDataUrl };
      const place = issuedPlace(it);
      const dateTime = thaiStamp(v.date);
      let dataUrl = st.dataUrl;
      if (!v.hasWm && v.coord && window.WatermarkEngine) {
        const img = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = st.dataUrl; });
        const r = await window.WatermarkEngine.renderWatermark(img, { caseNumber: place.caseNumber, locationText: place.locationText, lat: v.coord.lat, lng: v.coord.lng, heading: 0, dateTime });
        dataUrl = r.dataUrl;
      }
      const small = typeof window.compressImageToMax1MB === 'function' ? await window.compressImageToMax1MB(dataUrl, 500 * 1024) : dataUrl;
      const payload = Object.assign(place, {
        lat: v.coord ? v.coord.lat : null, lng: v.coord ? v.coord.lng : null, heading: 0, dateTime,
        fileName: place.caseNumber.replace(/\//g, '-') + '.jpg', imageBase64: small,
      });
      let out;
      if (existingNo) out = await SLTS.api('edit_record', Object.assign(payload, { recordId: existingNo.rowId }));
      else out = await SLTS.api('upload_image', Object.assign(payload, { clientUploadId: 'rpt-' + it.id + '-' + Date.now() }));
      try { if (typeof window.loadGoogleSheetData === 'function') await window.loadGoogleSheetData(true, true); } catch (_) {}
      if (!quiet) done();
      toast('success', quiet ? `บันทึกภาพ ${place.caseNumber} เข้าตารางประวัติส่งหมายแล้ว` : `แนบภาพ ${place.caseNumber} แล้ว`);
      return { photoId: (out && out.fileId) || '' };
    } catch (e) { if (!quiet) done(); fail(e); return null; }
  }
  /** ตรวจภาพอัตโนมัติ (ลายน้ำ/พิกัด/วันที่) แล้วบันทึกเข้าตารางประวัติ — ไม่ต้องกรอกข้อมูล */
  async function autoUploadIssuedPhoto(it, file) {
    const geo = window.SLTS && SLTS.geo;
    const dataUrl = await fileToDataUrl(file);
    const exif = geo && geo.readExif ? await geo.readExif(file).catch(() => null) : null;
    let wm = null; try { wm = geo && geo.readWatermark ? await geo.readWatermark(dataUrl) : null; } catch (_) { wm = null; }
    const pd = geo && geo.readPhotoDate ? await geo.readPhotoDate(file, dataUrl).catch(() => null) : null;
    const c = wm || exif;
    const coord = c && Number(c.lat) && Number(c.lng) ? { lat: Number(c.lat), lng: Number(c.lng) } : null;
    const existingNo = photosForIssued(it).find((p) => p.noPhoto && p.rowId);
    return uploadIssuedPhoto(it, dataUrl, { coord, date: (pd && pd.date) || new Date(), hasWm: Boolean(wm) }, existingNo, { quiet: true });
  }
  function toLocalInput(d) {
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
  }
  function fileToDataUrl(f) { return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); }); }
  function parseCoord(t) {
    const m = String(t || '').match(/(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)/);
    if (!m) return null;
    const lat = Number(m[1]); const lng = Number(m[2]);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? { lat, lng } : null;
  }

  function bindFlow(body, D) {
    const z = $('#flZone', body);
    if (z) z.onchange = () => { const base = D.detected || (D.cur && D.cur.zone); FL.viewZone = (base && z.value === base.key) ? '' : z.value; renderFlow(body); };
    const pr = $('#flPeriod', body); if (pr) pr.onchange = () => { FL.periodKey = pr.value; FL.weekOffset = 0; FL.viewZone = ''; renderFlow(body); };
    const all = $('#flAll', body); if (all) all.onchange = () => { FL.all = all.checked; renderFlow(body); };
    $$('select[data-fl-claim]', body).forEach((sel) => {
      sel.onchange = async () => {
        const it = R.issued.find((x) => x.id === Number(sel.dataset.flClaim)); if (!it) return;
        try { await setFreeClaim(it, sel.value); } catch (er) { fail(er); }
        renderFlow(body);
      };
    });
    body.onclick = async (e) => {
      const a = e.target.closest('[data-fl],[data-fl-dl],[data-fl-rep],[data-fl-word],[data-view],[data-fl-show],[data-fl-nophoto],[data-fl-attach],[data-fl-sync],[data-fl-rcpt]');
      if (!a) return;
      if (a.tagName === 'A') e.preventDefault();
      try {
        if (a.dataset.view) return viewPhoto(a.dataset.view);
        if (a.dataset.flShow) { FL.open = a.dataset.flShow; const d = body.querySelector(`details.sr-gap${a.dataset.flShow === 'orphan' ? '.bad' : ':not(.bad)'}`); if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'center' }); } return; }
        if (a.dataset.flDl) { const p = D.uploads.find((x) => x.id === a.dataset.flDl); if (p) downloadPhoto(p); return; }
        if (a.dataset.flRep) { const id = Number(a.dataset.flRep); const ph = D.photoMap.get(id) || []; return openReportForm(id, { photoIds: ph.map((p) => p.id) }); }
        if (a.dataset.flWord) return quickWord(Number(a.dataset.flWord));
        if (a.dataset.flRcpt) return receiptForItem(R.issued.find((x) => x.id === Number(a.dataset.flRcpt)));
        if (a.dataset.flAttach) { if (await attachPhoto(R.issued.find((x) => x.id === Number(a.dataset.flAttach)))) { await loadIssued().catch(() => {}); renderFlow(body); } return; }
        if (a.dataset.flSync) {
          const [pid, iid] = a.dataset.flSync.split('|');
          const p = allPhotos().find((x) => x && x.id === pid);
          if (await syncPhotoPlace(p, R.issued.find((x) => x.id === Number(iid)))) renderFlow(body);
          return;
        }
        if (a.dataset.flNophoto) { if (await recordNoPhoto(R.issued.find((x) => x.id === Number(a.dataset.flNophoto)))) renderFlow(body); return; }
        const act = a.dataset.fl;
        if (act === 'wkprev') { FL.weekOffset -= 1; FL.periodKey = FL.periodKey || ''; return renderFlow(body); }
        if (act === 'wknext') { FL.weekOffset = Math.min(0, FL.weekOffset + 1); return renderFlow(body); }
        if (act === 'wknow') { FL.weekOffset = 0; return renderFlow(body); }
        if (act === 'backcur') { FL.viewZone = ''; return renderFlow(body); }
        if (act === 'viewprev') { FL.viewZone = D.cur.prevZone.key; return renderFlow(body); }
        if (act === 'zinit') { await setZone($('#flZoneInit').value, $('#flAnchor').value || L.dIso(L.mondayOf(new Date())), D.preset && D.preset.id); toast('success', 'ตั้งโซนของคุณแล้ว'); return renderFlow(body); }
        if (act === 'zsettings') { R.sub = 'zones'; return renderSub(); }
        if (act === 'zimport') { if (await importZoneExcel()) { R.sub = 'flow'; renderSub(); } return; }
        if (act === 'shift') { if (await shiftRosterFlow(D.preset)) renderFlow(body); return; }
        if (act === 'zsetview') {
          const g = D.zone;
          const ok = await Swal.fire({ icon: 'question', title: 'ใช้เป็นโซนของฉัน?', html: `<b>${esc(g.label)}</b><br><span class="sr-muted">เริ่มนับ 2 สัปดาห์ตั้งแต่วันจันทร์ที่ ${thDay(L.mondayOf(new Date()))} (ใช้เมื่อไม่มีชื่อคุณในตารางผู้ส่ง)</span>`, showCancelButton: true, confirmButtonText: 'ตั้งค่า', cancelButtonText: 'ยกเลิก' });
          if (!ok.isConfirmed) return;
          await setZone(g.key, L.dIso(L.mondayOf(new Date())), D.preset && D.preset.id); return renderFlow(body);
        }
        if (act === 'upload') { window.switchTab('form'); return; }
        if (act === 'refresh') {
          busy('กำลังตรวจสอบภาพส่งหมาย...');
          try { if (typeof window.loadGoogleSheetData === 'function') await window.loadGoogleSheetData(true, true); } catch (_) {}
          await loadIssued().catch(() => {}); done(); return renderFlow(body);
        }
        if (act === 'zip') return zipPhotos(D.uploads, `ภาพส่งหมาย_${D.zone.label}_${D.win.startIso}`);
        if (act === 'import') { FL.periodKey = ''; FL.viewZone = ''; await importExcelFlow(); return; }
        if (act === 'wordall') return bulkWord(D.reported.map((it) => it.id));
        if (act === 'autorep') return askAutoReport(D, { after: () => renderFlow(body) });
        if (act === 'receipts') return importReceiptsFlow(D.issued);
        if (act === 'memo') { R.sub = 'memos'; return renderSub(); }
        if (act === 'legacy') { openLegacyRouteBatch(); }
      } catch (er) { done(); fail(er); }
    };
  }
  /** เลือก Pre-set ที่ศาลใช้งาน (ใช้ร่วมกันทุกคน) */
  async function usePreset(id) {
    const p = zonePresets().find((x) => x.id === Number(id)); if (!p) return false;
    const ok = await Swal.fire({ icon: 'question', title: `ใช้ Pre-set "${esc(p.name)}"?`, html: 'Pre-set นี้จะเป็นตารางโซนจ่ายหมายที่ใช้งานของทุกคนในระบบ', showCancelButton: true, confirmButtonText: 'ใช้ Pre-set นี้', cancelButtonText: 'ยกเลิก' });
    if (!ok.isConfirmed) return false;
    const r = await api('sr_zone_activate', { id: p.id });
    R.boot.activePresetId = r.activePresetId;
    toast('success', `ใช้ Pre-set "${p.name}" แล้ว`);
    return true;
  }
  const presetFresh = async (id) => { await ensureBoot(true); return zonePresets().find((x) => x.id === Number(id)) || null; };
  const zoneIdsOf = (p) => (p.zones || []).map((z) => String(z.id));
  /**
   * เลื่อนผู้ส่งลง 1 โซน (ทุก 2 สัปดาห์) — ถามก่อนเสมอ
   * เข้าสัปดาห์ที่ 3 ยังเป็นช่วงรายงานผลของรอบเดิม (ไม่เกินวันพุธ) จึงให้ชะลอได้
   */
  async function shiftRosterFlow(preset, auto) {
    preset = preset && await presetFresh(preset.id); if (!preset) return false;
    const r = rosterOf(preset); if (!r || !r.period_start) { if (!auto) Swal.fire({ icon: 'info', title: 'ยังไม่มีตารางผู้ส่งของ Pre-set นี้' }); return false; }
    const st = L.rosterStatus(r, new Date());
    const steps = Math.max(1, st.steps || 1);
    const ids = zoneIdsOf(preset);
    const next = L.shiftRoster(ids, r, steps);
    const groups = zoneGroups(preset);
    const me = myUser();
    const myNow = groups.find((g) => r.assign[g.key] && r.assign[g.key].sender_username === me);
    const myNext = groups.find((g) => next.assign[g.key] && next.assign[g.key].sender_username === me);
    const backups = ids.filter((id) => r.assign[id] && r.assign[id].backup).length;
    const res = await Swal.fire({
      icon: 'question',
      title: auto ? 'ถึงรอบเปลี่ยนโซนจ่ายหมายแล้ว' : 'เลื่อนผู้ส่งลง 1 โซน?',
      html: `<div style="text-align:left;font-size:14px;line-height:1.7">
        รอบปัจจุบัน: <b>${thDay(L.parseIso(r.period_start))} – ${thDay(L.parseIso(r.period_end))}</b><br>
        รอบใหม่: <b>${thDay(L.parseIso(next.period_start))} – ${thDay(L.parseIso(next.period_end))}</b>${steps > 1 ? ` <span style="color:#b45309">(เลื่อน ${steps} รอบให้ตรงกับวันนี้)</span>` : ''}<br>
        ${myNow || myNext ? `โซนของคุณ: ${myNow ? esc(myNow.label) : '-'} → <b>${myNext ? esc(myNext.label) : '-'}</b><br>` : ''}
        ${st.due && !st.afterReport ? `<div style="margin-top:8px;padding:8px 10px;background:#fffbeb;border:1px solid #fde2b4;border-radius:6px;color:#92400e">ตอนนี้ยังอยู่ในสัปดาห์รายงานผลการส่งหมายของรอบเดิม (ถึงวันศุกร์ที่ ${thDay(st.reportUntil)}) — ถ้ายังรายงานไม่เสร็จ เลือก "ยังก่อน" ได้ ระหว่างนี้นำเข้าบัญชีจ่ายหมายของโซนใหม่ได้ตามปกติ</div>` : ''}
        ${!st.due ? `<div style="margin-top:8px;color:#b45309">ยังไม่ครบรอบปัจจุบัน (${cycleLabel(r)})</div>` : ''}
        ${backups ? `<div style="margin-top:6px;color:#64748b;font-size:13px">ผู้ส่งสำรอง/แทน ${backups} โซนจะถูกล้าง (ใช้เฉพาะรอบเดิม)</div>` : ''}
        <div style="margin-top:6px;color:#64748b;font-size:13px">มีผลกับทุกคนในตารางผู้ส่ง · ย้อนกลับได้ที่หน้าตารางโซน</div></div>`,
      showCancelButton: true, confirmButtonText: steps > 1 ? `เลื่อน ${steps} รอบ` : 'เลื่อนผู้ส่งตอนนี้', cancelButtonText: auto ? 'ยังก่อน (ถามใหม่พรุ่งนี้)' : 'ยกเลิก', reverseButtons: true,
    });
    if (!res.isConfirmed) { if (auto) { try { localStorage.setItem(snoozeKey(preset), L.todayIso()); } catch (_) {} } return false; }
    busy('กำลังเลื่อนผู้ส่ง...');
    try {
      await api('sr_zone_roster_save', { preset_id: preset.id, mode: 'shift', roster: next, expect_period_start: r.period_start });
      await ensureBoot(true); afterZoneChange(); done();
      const go = await Swal.fire({ icon: 'success', title: 'เลื่อนผู้ส่งลง 1 โซนแล้ว', html: 'หน้ารายงานหมายและแผนที่เปลี่ยนเป็นรอบ/โซนใหม่แล้ว<br><b>นำเข้าบัญชีจ่ายหมาย (Excel) ของรอบใหม่เลยไหม?</b><div class="sr-muted" style="margin-top:6px">นำเข้าแล้ว รายการจ่ายหมายจะขึ้นในแผนที่และแอปบนมือถือทันที</div>', showCancelButton: true, confirmButtonText: '<i class="fa-solid fa-file-excel"></i> นำเข้าบัญชีจ่ายหมาย', cancelButtonText: 'ภายหลัง' });
      if (go.isConfirmed) await window.sltsImportIssuedExcel();
      return true;
    } catch (er) { done(); await ensureBoot(true).catch(() => {}); fail(er); return true; }
  }
  /**
   * v2.10.11: หลังเลื่อนโซน (ที่เครื่องนี้หรือผู้อื่นเลื่อน) — หน้ารายงานหมายกลับไปที่รอบ/โซนปัจจุบัน
   * และแผนที่และหมุดดึงรายการจ่ายหมายของรอบใหม่
   */
  function afterZoneChange() {
    FL.periodKey = ''; FL.viewZone = ''; FL.weekOffset = 0; FL.dt.page = 0;
    const IR = window.SLTS && SLTS.issuedRoute;
    if (IR && IR.invalidate) IR.invalidate();
    const mapTab = document.getElementById('tabContentMap');
    if (mapTab && !mapTab.classList.contains('hidden') && typeof window.sltsSyncIssuedIntoMap === 'function') window.sltsSyncIssuedIntoMap({ fresh: true }).catch(() => {});
    LIVE.zoneStamp = '';
  }
  const snoozeKey = (p) => `slts_zone_shift_snooze_${p.id}_${(p.roster && p.roster.period_start) || ''}`;
  /** เข้าหน้ารายงานหมาย: ถึงรอบเลื่อนแล้ว และวันนี้ยังไม่ได้ถาม → ถาม (เฉพาะคนที่อยู่ในตารางผู้ส่ง หรือผู้ดูแล) */
  async function maybePromptShift() {
    const p = activePreset(); const r = rosterOf(p); if (!r) return false;
    const st = L.rosterStatus(r, new Date()); if (!st.due) return false;
    if (!isZoneMgr()) return false; // v2.20: เลื่อนโซนเฉพาะแอดมินของศาล/ผู้ดูแลระบบ
    let snoozed = ''; try { snoozed = localStorage.getItem(snoozeKey(p)) || ''; } catch (_) {}
    if (snoozed === L.todayIso()) return false;
    return shiftRosterFlow(p, true);
  }

  // ---------------- นำเข้าตารางโซนจาก Excel ----------------
  async function importZoneExcel() {
    const files = await pickFiles('.xls,.xlsx', false); if (!files.length) return false;
    let sheets = [];
    busy('กำลังอ่านไฟล์ตารางโซน...');
    try { sheets = await readWorkbook(files[0]); } finally { done(); }
    const prov = defaultProvince();
    const parsed = [];
    let lastErr = null;
    sheets.forEach((sh) => { try { parsed.push({ name: sh.name, ...L.parseZoneSheet(sh.rows, prov, ADDR()) }); } catch (er) { lastErr = er; } });
    if (!parsed.length) { fail(lastErr || new Error('ไม่พบตารางโซนในไฟล์')); return false; }
    return zoneImportPreview(parsed, prov, files[0].name);
  }
  async function zoneImportPreview(parsed, prov, fileName) {
    let pick = 0;
    const staff = staffList();
    const muang = L.muangOf(prov, ADDR()) || ('เมือง' + prov);
    const userOpts = (sel) => `<option value="">— ไม่ระบุ —</option>${staff.map((u) => `<option value="${esc(u.username)}" ${u.username === sel ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}`;
    const build = () => {
      const P = parsed[pick];
      P.zones.forEach((z) => {
        if (z._m === undefined) { const m = L.matchStaff(z.sender, staff); z._m = m && m.username ? m.username : ''; z._amb = m && m.ambiguous ? m.ambiguous.length : 0; }
        if (z._b === undefined) { const m = z.backup ? L.matchStaff(z.backup, staff) : null; z._b = m && m.username ? m.username : ''; }
      });
      const chips = (z) => [].concat(
        (z.keywords || []).map((k) => `<span class="sr-chip">${esc(k)}</span>`),
        (z.subdistricts || []).map((t) => `<span class="sr-chip ok">ต.${esc(t)}${z.moo[t] === 'with' ? ' มีหมู่' : z.moo[t] === 'without' ? ' ไม่มีหมู่' : ''}</span>`),
        (z.others || []).map((o) => `<span class="sr-chip ok">ต.${esc(o.subdistrict)} อ.${esc(o.district)}</span>`),
        (z.districts || []).map((d) => `<span class="sr-chip ok">อ.${esc(d)}</span>`),
        (z.unresolved || []).map((u) => `<span class="sr-chip bad" title="ไม่พบในข้อมูลจังหวัด">? ${esc(u)}</span>`)).join(' ');
      const errs = L.validatePreset({ zones: P.zones });
      const unmatched = P.zones.filter((z) => z.sender && !z._m).length;
      return `<div style="text-align:left;font-size:14px">
        ${parsed.length > 1 ? `<div class="sr-toolbar"><label class="sr-muted">แผ่นงาน</label><select class="sr-select" id="ziSheet">${parsed.map((x, i) => `<option value="${i}" ${i === pick ? 'selected' : ''}>${esc(x.name)} (${x.zones.length} โซน)</option>`).join('')}</select></div>` : ''}
        <div class="sr-toolbar" style="margin-top:6px"><label class="sr-muted">ชื่อ Pre-set</label><input class="sr-input" id="ziName" style="width:280px" value="${esc(FL.ziName || `ตารางโซน ${P.period_start ? thDay(L.parseIso(P.period_start)) + ' – ' + thDay(L.parseIso(P.period_end)) : ''}`)}">
          <label class="sr-muted">รอบผู้ส่ง</label><input type="date" class="sr-input" id="ziStart" value="${esc(P.period_start)}"> – <input type="date" class="sr-input" id="ziEnd" value="${esc(P.period_end)}"></div>
        <div class="sr-muted" style="margin:6px 0">จังหวัด${esc(prov)} · อำเภอเมือง = ${esc(muang)} · ผู้ส่งเทียบกับช่อง "ชื่อ" ในบัญชีผู้ใช้ (ชื่อสะกดต่าง 1 ตัวอักษรก็จับคู่ได้)${unmatched ? ` · <b style="color:#b45309">ยังไม่พบผู้ใช้ ${unmatched} ชื่อ</b> — บัญชีผู้ใช้ยังไม่มีชื่อ-นามสกุลตรงกัน: เลือกเอง หรือบันทึกไว้ก่อนแล้วกด "จับคู่ผู้ส่งอีกครั้ง" หลังกรอกชื่อผู้ใช้` : ''}</div>
        ${errs.length ? `<div class="sr-note warn">${errs.map(esc).join('<br>')}</div>` : ''}
        <div class="sr-scroll" style="max-height:52vh;margin-top:6px"><table class="sr-table"><thead><tr><th>โซน</th><th>เขตตำบล/อำเภอ (ในไฟล์ → ในระบบ)</th><th>ผู้ส่ง</th><th>ผู้ส่งสำรอง/แทน</th></tr></thead><tbody>
        ${P.zones.map((z, i) => `<tr><td><b>${z.no}</b></td><td>${esc(z.raw)}<div style="margin-top:3px">${chips(z)}</div></td>
          <td>${esc(z.sender || '-')}<select class="sr-select" data-zim="${i}" style="width:100%;margin-top:3px;${z.sender && !z._m ? 'border-color:#f59e0b' : ''}">${userOpts(z._m)}</select>${z._amb ? `<div class="sr-muted">ชื่อซ้ำ ${z._amb} คน — เลือกเอง</div>` : ''}</td>
          <td>${esc(z.backup || '')}${z.backup ? `<select class="sr-select" data-zib="${i}" style="width:100%;margin-top:3px">${userOpts(z._b)}</select>` : ''}</td></tr>`).join('')}
        </tbody></table></div></div>`;
    };
    const res = await Swal.fire({
      title: 'นำเข้าตารางโซนจ่ายหมาย', width: 1100, html: build(), showCancelButton: true, confirmButtonText: 'บันทึกและใช้ตารางโซนนี้', cancelButtonText: 'ยกเลิก',
      didOpen: (el) => {
        el.addEventListener('change', (e) => {
          const t = e.target;
          if (t.id === 'ziSheet') { FL.ziName = $('#ziName').value; pick = Number(t.value); Swal.update({ html: build() }); }
          if (t.dataset.zim) parsed[pick].zones[+t.dataset.zim]._m = t.value;
          if (t.dataset.zib) parsed[pick].zones[+t.dataset.zib]._b = t.value;
        });
      },
      preConfirm: () => {
        const P = parsed[pick];
        const errs = L.validatePreset({ zones: P.zones });
        if (errs.length) { Swal.showValidationMessage(errs[0]); return false; }
        const name = ($('#ziName').value || '').trim(); if (!name) { Swal.showValidationMessage('กรุณาตั้งชื่อ Pre-set'); return false; }
        return { name, start: $('#ziStart').value, end: $('#ziEnd').value };
      },
    });
    FL.ziName = '';
    if (!res.isConfirmed) return false;
    const P = parsed[pick];
    const stamp = Date.now().toString(36);
    const nameOf = (u) => { const x = staff.find((s0) => s0.username === u); return x ? x.name : ''; };
    const zones = P.zones.map((z, i) => ({ id: `z${stamp}${i}`, name: z.raw.replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim(), subdistricts: z.subdistricts, moo: z.moo, others: z.others, districts: z.districts, keywords: z.keywords }));
    const assign = {};
    P.zones.forEach((z, i) => { assign[zones[i].id] = { sender: z.sender || nameOf(z._m), sender_username: z._m || '', backup: z.backup ? z.backup.replace(/\(.*?\)/g, '').trim() : '', backup_username: z._b || '' }; });
    busy('กำลังบันทึกตารางโซน...');
    try {
      await api('sr_zone_preset_save', { name: res.value.name, province: prov, muang, zones, roster: { period_start: res.value.start, period_end: res.value.end, assign }, source_file: fileName, activate: true });
      await ensureBoot(true); done(); toast('success', 'นำเข้าตารางโซนแล้ว และตั้งเป็น Pre-set ที่ใช้งาน'); return true;
    } catch (er) { done(); fail(er); return false; }
  }

  // ---------------- โซนจ่ายหมาย: ตั้งค่า Pre-set เอง ----------------
  const ZE = { draft: null, open: -1 };
  const newZoneId = () => 'z' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function blankPreset() {
    const prov = defaultProvince();
    return { id: null, name: zonePresets().length ? `Pre-set ${zonePresets().length + 1}` : 'โซนจ่ายหมาย', province: prov, muang: L.muangOf(prov, ADDR()), zones: [{ id: newZoneId(), name: '', subdistricts: [], districts: [] }] };
  }
  const canEditPreset = (p) => Boolean(p) && isZoneMgr();
  function rosterCard(p) {
    if (!p) return '';
    const groups = zoneGroups(p); const r = rosterOf(p) || { period_start: '', period_end: '', assign: {} };
    const st = r.period_start ? L.rosterStatus(r, new Date()) : null;
    const edit = canEditPreset(p); const staff = staffList(); const me = myUser();
    const opts = (sel, raw) => `<option value="">${raw ? esc(raw) + ' (ยังไม่จับคู่)' : '— ไม่ระบุ —'}</option>${staff.map((u) => `<option value="${esc(u.username)}" ${u.username === sel ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}`;
    const rows = groups.map((z) => {
      const a = r.assign[z.key] || {};
      const mine = a.sender_username === me || a.backup_username === me;
      return `<tr class="${mine ? 'sr-row-me' : ''}"><td><b>${z.no}</b></td><td>${esc(z.label)}</td>
        <td>${edit ? `<select class="sr-select" data-rs="${esc(z.key)}" style="width:100%">${opts(a.sender_username, a.sender_username ? '' : a.sender)}</select>` : esc(a.sender || '-')}${a.sender && !a.sender_username ? '<div class="sr-muted" style="color:#b45309">ไม่พบผู้ใช้ชื่อนี้ในระบบ</div>' : ''}</td>
        <td>${edit ? `<select class="sr-select" data-rb="${esc(z.key)}" style="width:100%">${opts(a.backup_username, a.backup_username ? '' : a.backup)}</select>` : esc(a.backup || '')}</td></tr>`;
    }).join('');
    return `<div class="sr-card"><div class="sr-toolbar"><h3 style="margin:0">ตารางโซนและผู้ส่ง — ${esc(p.name)}</h3><span class="sr-chip ok">ใช้งานอยู่</span><span class="grow"></span>
        ${r.period_start && edit ? `<button class="sr-btn primary" data-zr="shift"><i class="fa-solid fa-arrow-down-short-wide"></i> เลื่อนผู้ส่งลง 1 โซน</button>` : ''}
        ${edit ? '<button class="sr-btn" data-zr="rematch" title="จับคู่ชื่อผู้ส่ง/ผู้ส่งสำรองกับชื่อ-นามสกุลของผู้ใช้ในระบบอีกครั้ง"><i class="fa-solid fa-user-check"></i> จับคู่ผู้ส่งอีกครั้ง</button>' : ''}
        ${edit ? '<button class="sr-btn" data-zr="undo" title="ย้อนการเลื่อน/แก้ไขผู้ส่งครั้งล่าสุด"><i class="fa-solid fa-rotate-left"></i> ย้อนกลับ</button>' : ''}
        <button class="sr-btn" data-zr="log"><i class="fa-solid fa-clock-rotate-left"></i> ประวัติ</button></div>
      <div class="sr-toolbar" style="margin-top:8px"><label class="sr-muted">รอบผู้ส่ง</label>
        ${edit ? `<input type="date" class="sr-input" id="rsStart" value="${esc(r.period_start)}"> – <input type="date" class="sr-input" id="rsEnd" value="${esc(r.period_end)}">` : `<b>${r.period_start ? thDay(L.parseIso(r.period_start)) + ' – ' + thDay(L.parseIso(r.period_end)) : '-'}</b>`}
        <label class="sr-muted" style="margin-left:8px">รอบรายงานหมาย</label>
        ${edit ? `<select class="sr-select" id="rsCycle" title="ทุกสัปดาห์: จ่ายหมายสัปดาห์ที่ 1 → รายงานสัปดาห์ที่ 2 พร้อมเริ่มโซนใหม่ · ทุก 2 สัปดาห์: รายงานสัปดาห์ที่ 3 พร้อมเริ่มโซนใหม่"><option value="14" ${L.cycleDays(r) === 14 ? 'selected' : ''}>ทุก 2 สัปดาห์</option><option value="7" ${L.cycleDays(r) === 7 ? 'selected' : ''}>ทุกสัปดาห์</option></select>` : `<b>${cycleLabel(r)}</b>`}
        ${st ? `<span class="sr-muted">${st.due ? `<b style="color:#b45309">ถึงรอบเลื่อนแล้ว</b> (รอบใหม่เริ่ม ${thDay(st.nextStart)}; รายงานผลรอบเดิมได้ถึงวันศุกร์ที่ ${thDay(st.reportUntil)})` : `เลื่อนรอบถัดไปได้ตั้งแต่วันจันทร์ที่ ${thDay(st.nextStart)} (ระบบจะถามแอดมินก่อนเลื่อน)`}</span>` : ''}</div>
      ${(() => { const un = Object.values(r.assign || {}).filter((a) => a.sender && !a.sender_username).length; return un ? `<div class="sr-note warn" style="margin-top:8px"><i class="fa-solid fa-user-xmark"></i> ผู้ส่ง ${un} ชื่อยังจับคู่กับบัญชีผู้ใช้ไม่ได้ — ระบบเทียบ "ชื่อ" ในตารางกับช่อง <b>ชื่อ</b> ในบัญชีผู้ใช้ ให้ผู้ดูแลเพิ่มผู้ใช้/กรอกชื่อ-นามสกุลที่ จัดการผู้ใช้งาน (หรือผู้ใช้กรอกเองที่ ข้อมูลของฉัน) แล้วกด "จับคู่ผู้ส่งอีกครั้ง" · ผู้ใช้ที่ชื่อตรงจะเห็นโซนของตนได้ทันทีแม้ยังไม่ได้กดจับคู่</div>` : ''; })()}
      <div class="sr-muted" style="margin:6px 0">ผู้ส่งเลื่อนลงทีละ 1 โซน${cycleLabel(r)} (โซนสุดท้าย → โซน 1) · สัปดาห์ถัดจากสิ้นรอบ = <b>สัปดาห์รายงานหมายของรอบเดิม</b> และเป็นสัปดาห์แรกของโซนใหม่ (นำเข้าบัญชีจ่ายหมายโซนใหม่ได้ตามปกติ ไม่กระทบการรายงานรอบเดิม) · ผู้ส่งสำรอง/แทนใช้เฉพาะรอบนั้น · <b>กำหนดโดยแอดมินของศาลเท่านั้น</b></div>
      <div class="sr-scroll" style="max-height:520px"><table class="sr-table"><thead><tr><th style="width:56px">โซน</th><th>เขตตำบล/อำเภอ</th><th style="width:24%">ผู้ส่ง</th><th style="width:22%">ผู้ส่งสำรอง/แทน</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${edit ? '<div class="sr-toolbar" style="margin-top:10px"><span class="grow"></span><button class="sr-btn primary" data-zr="save"><i class="fa-solid fa-floppy-disk"></i> บันทึกตารางผู้ส่ง</button></div>' : '<div class="sr-muted" style="margin-top:8px">โซนและผู้ส่งกำหนดโดยแอดมินของศาล — หากโซนของคุณไม่ถูกต้อง แจ้งแอดมินของศาล</div>'}</div>`;
  }
  function renderZones(body) {
    body = body || $('#srBody'); if (!body) return;
    const presets = zonePresets(); const act = activePreset();
    const list = presets.map((p) => {
      const zs = zoneGroups(p); const r = rosterOf(p);
      return `<tr><td><b>${esc(p.name)}</b> ${act && act.id === p.id ? '<span class="sr-chip ok">ใช้งานอยู่</span>' : ''}<div class="sr-muted">จ.${esc(p.province)} · ${zs.length} โซน${r && r.period_start ? ` · รอบผู้ส่ง ${thDay(L.parseIso(r.period_start))} – ${thDay(L.parseIso(r.period_end))}` : ''}</div>${p.source_file ? `<div class="sr-muted">นำเข้าจาก ${esc(p.source_file)}</div>` : ''}</td>
        <td><details><summary class="sr-muted" style="cursor:pointer">ดูโซนทั้งหมด</summary>${zs.map((z) => `<div><b>โซน ${z.no}</b> ${esc(z.label)}${r && r.assign[z.key] && r.assign[z.key].sender ? ` — <span class="sr-muted">${esc(r.assign[z.key].sender)}</span>` : ''}</div>`).join('')}</details></td>
        <td class="ctr" style="white-space:nowrap">${act && act.id === p.id || !isZoneMgr() ? '' : `<button class="sr-btn sm primary" data-zp-use="${p.id}"><i class="fa-solid fa-circle-check"></i> ใช้ Pre-set นี้</button>`}
          ${canEditPreset(p) ? `<button class="sr-btn sm" data-zp-edit="${p.id}"><i class="fa-solid fa-pen"></i> แก้ไขโซน</button>` : ''}
          ${isZoneMgr() ? `<button class="sr-btn sm" data-zp-copy="${p.id}" title="คัดลอกเป็น Pre-set ใหม่"><i class="fa-regular fa-copy"></i></button>` : ''}
          ${canEditPreset(p) ? `<button class="sr-btn sm danger" data-zp-del="${p.id}" title="ลบ"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`;
    }).join('');
    body.innerHTML = `${rosterCard(act)}
      <div class="sr-card"><div class="sr-toolbar"><h3 style="margin:0">Pre-set โซนจ่ายหมายของศาล</h3><span class="grow"></span>
        ${isZoneMgr() ? `<button class="sr-btn primary" data-zp-import="1"><i class="fa-solid fa-file-excel"></i> นำเข้าตารางโซนจาก Excel</button>
        <button class="sr-btn" data-zp-new="1"><i class="fa-solid fa-plus"></i> สร้าง Pre-set เอง</button>` : '<span class="sr-chip">ดูได้อย่างเดียว · กำหนดโดยแอดมินของศาล</span>'}</div>
        <div class="sr-muted" style="margin:4px 0 10px">นำเข้าไฟล์ตารางโซน (หัว "วันที่ ... ถึง วันที่ ..." และคอลัมน์ โซน / เขตตำบล/อำเภอ / ผู้ส่ง / ผู้ส่งสำรอง) แล้วจัดโซนให้อัตโนมัติ — หรือกำหนดเองว่าแต่ละโซนมี <b>ตำบลในอำเภอเมือง</b> (แบ่ง มีหมู่/ไม่มีหมู่ ได้) <b>อำเภอ</b> หรือ <b>หน่วยงาน</b> (เช่น อัยการ เรือนจำ) ใดบ้าง · ใช้ได้ทีละ Pre-set ทั้งศาล — ถ้าการแบ่งโซนเปลี่ยน ให้สร้าง/นำเข้า Pre-set ใหม่แล้วเลือกใช้</div>
        ${presets.length ? `<table class="sr-table"><thead><tr><th style="width:30%">Pre-set</th><th>โซน (ตามลำดับ)</th><th class="ctr">จัดการ</th></tr></thead><tbody>${list}</tbody></table>` : '<div class="sr-empty">ยังไม่มี Pre-set — นำเข้าตารางโซนจาก Excel หรือสร้างเอง</div>'}
      </div><div id="zpEditor"></div>`;
    if (ZE.draft) drawEditor();
    // v2.20: เปลี่ยนรอบรายงาน → ปรับวันสิ้นรอบเป็นวันศุกร์ของสัปดาห์สุดท้ายของรอบให้อัตโนมัติ
    const cyc = $('#rsCycle', body);
    if (cyc) cyc.onchange = () => {
      const st0 = L.parseIso(($('#rsStart', body) || {}).value); const en = $('#rsEnd', body);
      if (st0 && en) en.value = L.dIso(new Date(L.mondayOf(st0).getTime() + (Number(cyc.value) - 3) * 864e5));
    };
    body.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.zr) {
          const p = activePreset(); if (!p) return;
          if (b.dataset.zr === 'shift') { if (await shiftRosterFlow(p)) renderZones(body); return; }
          if (b.dataset.zr === 'rematch') {
            const r0 = rosterOf(p) || { assign: {} }; const staff = staffList();
            let n = 0; const assign = {};
            Object.keys(r0.assign || {}).forEach((k) => {
              const a = { ...r0.assign[k] };
              if (a.sender && !a.sender_username) { const m = L.matchStaff(a.sender, staff); if (m && m.username) { a.sender_username = m.username; n += 1; } }
              if (a.backup && !a.backup_username) { const m = L.matchStaff(a.backup, staff); if (m && m.username) { a.backup_username = m.username; n += 1; } }
              assign[k] = a;
            });
            if (!n) { toast('info', 'ไม่พบชื่อที่จับคู่เพิ่มได้ — ตรวจว่าผู้ใช้กรอกชื่อ-นามสกุลในบัญชีแล้ว'); return; }
            busy('กำลังบันทึก...');
            await api('sr_zone_roster_save', { preset_id: p.id, mode: 'edit', roster: { ...r0, assign } }); await ensureBoot(true); done();
            toast('success', `จับคู่เพิ่ม ${n} ชื่อ`); return renderZones(body);
          }
          if (b.dataset.zr === 'undo') {
            const ok = await Swal.fire({ icon: 'question', title: 'ย้อนการเปลี่ยนผู้ส่งครั้งล่าสุด?', showCancelButton: true, confirmButtonText: 'ย้อนกลับ', cancelButtonText: 'ยกเลิก' });
            if (!ok.isConfirmed) return;
            await api('sr_zone_roster_undo', { preset_id: p.id }); await ensureBoot(true); toast('success', 'ย้อนกลับแล้ว'); return renderZones(body);
          }
          if (b.dataset.zr === 'log') {
            const r = await api('sr_zone_log', { preset_id: p.id });
            const name = { import: 'นำเข้า', create: 'สร้าง', shift: 'เลื่อนผู้ส่ง', edit: 'แก้ไขผู้ส่ง', undo: 'ย้อนกลับ', activate: 'เลือกใช้' };
            return Swal.fire({ title: 'ประวัติตารางผู้ส่ง', width: 720, html: `<table class="sr-table" style="font-size:13.5px"><thead><tr><th>เมื่อ</th><th>รายการ</th><th>รอบ</th><th>โดย</th></tr></thead><tbody>${r.items.map((x) => `<tr><td>${esc(new Date(x.created_at).toLocaleString('th-TH'))}</td><td>${esc(name[x.action] || x.action)}${x.undone ? ' <span class="sr-muted">(ย้อนแล้ว)</span>' : ''}</td><td>${x.roster_after && x.roster_after.period_start ? esc(thDay(L.parseIso(x.roster_after.period_start)) + ' – ' + thDay(L.parseIso(x.roster_after.period_end))) : '-'}</td><td>${esc(x.created_by)}</td></tr>`).join('') || '<tr><td colspan="4">ยังไม่มีประวัติ</td></tr>'}</tbody></table>` });
          }
          if (b.dataset.zr === 'save') {
            const r0 = rosterOf(p) || { assign: {} };
            const staff = staffList(); const nameOf = (u) => { const x = staff.find((y) => y.username === u); return x ? x.name : ''; };
            const assign = {};
            zoneGroups(p).forEach((z) => {
              const a = r0.assign[z.key] || {};
              const su = ($(`select[data-rs="${CSS.escape(z.key)}"]`, body) || {}).value || '';
              const bu = ($(`select[data-rb="${CSS.escape(z.key)}"]`, body) || {}).value || '';
              assign[z.key] = { sender: su ? nameOf(su) : (a.sender_username ? '' : a.sender || ''), sender_username: su, backup: bu ? nameOf(bu) : (a.backup_username ? '' : a.backup || ''), backup_username: bu };
            });
            const roster = { period_start: $('#rsStart', body).value, period_end: $('#rsEnd', body).value, assign, cycle_days: Number(($('#rsCycle', body) || {}).value) || L.cycleDays(rosterOf(p)) };
            busy('กำลังบันทึก...');
            await api('sr_zone_roster_save', { preset_id: p.id, mode: 'edit', roster }); await ensureBoot(true); done(); toast('success', 'บันทึกตารางผู้ส่งแล้ว'); return renderZones(body);
          }
        }
        if (b.dataset.zpImport) { if (await importZoneExcel()) renderZones(body); return; }
        if (b.dataset.zpNew) { ZE.draft = blankPreset(); ZE.open = 0; return drawEditor(true); }
        if (b.dataset.zpEdit || b.dataset.zpCopy) {
          const p = presets.find((x) => x.id === Number(b.dataset.zpEdit || b.dataset.zpCopy));
          ZE.draft = JSON.parse(JSON.stringify(p)); ZE.open = -1;
          if (b.dataset.zpCopy) {
            const map = {};
            ZE.draft.id = null; ZE.draft.name = `${p.name} (สำเนา)`;
            ZE.draft.zones.forEach((z) => { const nid = newZoneId(); map[z.id] = nid; z.id = nid; });
            const r = ZE.draft.roster || {}; const assign = {};
            Object.keys(r.assign || {}).forEach((k) => { if (map[k]) assign[map[k]] = r.assign[k]; });
            ZE.draft.roster = { ...r, assign };
          }
          ZE.draft.muang = ZE.draft.muang || L.muangOf(ZE.draft.province, ADDR());
          return drawEditor(true);
        }
        if (b.dataset.zpUse) { if (await usePreset(Number(b.dataset.zpUse))) renderZones(body); return; }
        if (b.dataset.zpDel) {
          const p = presets.find((x) => x.id === Number(b.dataset.zpDel));
          const ok = await Swal.fire({ icon: 'warning', title: `ลบ Pre-set "${esc(p.name)}"?`, text: activePreset() && activePreset().id === p.id ? 'Pre-set นี้กำลังใช้งานอยู่ ทุกคนจะไม่มีตารางโซนจนกว่าจะเลือกชุดใหม่' : '', showCancelButton: true, confirmButtonText: 'ลบ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#b91c1c' });
          if (!ok.isConfirmed) return;
          await api('sr_zone_preset_delete', { id: p.id }); await ensureBoot(true); if (ZE.draft && ZE.draft.id === p.id) ZE.draft = null; return renderZones(body);
        }
      } catch (er) { done(); fail(er); }
    };
  }
  function drawEditor(scroll) {
    const host = $('#zpEditor'); if (!host) return;
    const d = ZE.draft; if (!d) { host.innerHTML = ''; return; }
    const A = L.provinceAreas(d.province, ADDR());
    d.muang = A.muang;
    const owner = new Map(); // พื้นที่ → [{ zone, cond }]
    const own = (k, i, cond) => { if (!owner.has(k)) owner.set(k, []); owner.get(k).push({ i, cond }); };
    d.zones.forEach((z, i) => { (z.subdistricts || []).forEach((t) => own('t:' + t, i, (z.moo && z.moo[t]) || '')); (z.districts || []).forEach((x) => own('d:' + x, i, '')); });
    const box = (zi, kind, name) => {
      const k = (kind === 't' ? 't:' : 'd:') + name; const list = owner.get(k) || [];
      const mine = list.some((x) => x.i === zi);
      const others = list.filter((x) => x.i !== zi);
      // ตำบลที่โซนอื่นใช้แบบ "มีหมู่/ไม่มีหมู่" ยังเลือกส่วนที่เหลือได้
      const other = others.length > 0 && !(kind === 't' && others.length === 1 && others[0].cond);
      const o = others.length ? others[0].i : undefined;
      const condTxt = (c) => (c === 'with' ? 'มีหมู่' : c === 'without' ? 'ไม่มีหมู่' : '');
      return `<label class="sr-zcheck ${mine ? 'on' : ''} ${other ? 'used' : ''}" title="${o !== undefined ? `โซน ${o + 1}${others[0].cond ? ' (' + condTxt(others[0].cond) + ')' : ''}` : ''}"><input type="checkbox" data-za="${zi}|${kind}|${esc(name)}" ${mine ? 'checked' : ''} ${other ? 'disabled' : ''}> ${kind === 't' ? 'ต.' : 'อ.'}${esc(name)}${o !== undefined && !mine ? ` <small>(โซน ${o + 1}${others[0].cond ? ' ' + condTxt(others[0].cond) : ''})</small>` : ''}</label>`;
    };
    const zonesHtml = d.zones.map((z, i) => {
      const auto = L.autoZoneName(z, A.muang); const cnt = (z.subdistricts || []).length + (z.districts || []).length + (z.others || []).length + (z.keywords || []).length;
      const mooRows = (z.subdistricts || []).map((t) => `<label class="sr-zmoo">ต.${esc(t)} <select class="sr-select" data-zmoo="${i}|${esc(t)}"><option value="">ทั้งตำบล</option><option value="without" ${z.moo && z.moo[t] === 'without' ? 'selected' : ''}>เฉพาะที่อยู่ไม่มีหมู่</option><option value="with" ${z.moo && z.moo[t] === 'with' ? 'selected' : ''}>เฉพาะที่อยู่มีหมู่</option></select></label>`).join('');
      return `<details class="sr-zone" ${ZE.open === i ? 'open' : ''} data-zi="${i}"><summary><b>โซน ${i + 1}</b> <span>${esc(z.name || auto)}</span> <span class="sr-muted">${cnt} พื้นที่</span>
          <span class="grow"></span><button class="sr-btn sm" data-zu="${i}" ${i ? '' : 'disabled'} title="เลื่อนขึ้น"><i class="fa-solid fa-arrow-up"></i></button><button class="sr-btn sm" data-zd="${i}" ${i < d.zones.length - 1 ? '' : 'disabled'} title="เลื่อนลง"><i class="fa-solid fa-arrow-down"></i></button><button class="sr-btn sm danger" data-zx="${i}" title="ลบโซน"><i class="fa-solid fa-xmark"></i></button></summary>
        <div class="sr-zone-body"><label class="sr-muted">ชื่อโซน (เว้นว่าง = ตั้งชื่อจากพื้นที่)</label><input class="sr-input" data-zn="${i}" value="${esc(z.name || '')}" placeholder="${esc(auto)}" style="width:100%;max-width:520px">
          ${A.muang ? `<div class="sr-zgroup"><div class="sr-zgroup-h">ตำบลในอำเภอ${esc(A.muang)} <a href="#" data-zall="${i}|t">เลือกที่เหลือทั้งหมด</a> · <a href="#" data-znone="${i}|t">ล้าง</a></div><div class="sr-zgrid">${A.muangSubdistricts.map((t) => box(i, 't', t)).join('')}</div></div>` : ''}
          ${mooRows ? `<div class="sr-zgroup"><div class="sr-zgroup-h">แบ่งตำบลตามที่อยู่ (ใช้เมื่อตำบลเดียวแยก 2 โซน เช่น ต.หมากแข้ง ไม่มีหมู่/มีหมู่)</div><div class="sr-zgrid">${mooRows}</div></div>` : ''}
          <div class="sr-zgroup"><div class="sr-zgroup-h">อำเภอ${A.muang ? ' (นอกจากอำเภอ' + esc(A.muang) + ')' : ''} <a href="#" data-znone="${i}|d">ล้าง</a></div><div class="sr-zgrid">${A.districts.map((x) => box(i, 'd', x)).join('')}</div></div>
          ${(z.others || []).length ? `<div class="sr-zgroup"><div class="sr-zgroup-h">ตำบลในอำเภออื่น</div>${z.others.map((o, k) => `<span class="sr-chip ok">ต.${esc(o.subdistrict)} อ.${esc(o.district)} <a href="#" data-zorm="${i}|${k}" title="เอาออก">✕</a></span>`).join(' ')}</div>` : ''}
          <div class="sr-zgroup"><div class="sr-zgroup-h">หน่วยงาน/คำค้นในที่อยู่หรือชื่อผู้รับ (คั่นด้วย ,) — เช่น อัยการ, เรือนจำ, คุมประพฤติ <span class="sr-muted" style="font-weight:400">ตรวจก่อนพื้นที่</span></div>
            <input class="sr-input" data-zkw="${i}" value="${esc((z.keywords || []).join(', '))}" style="width:100%;max-width:620px" placeholder="เว้นว่างได้"></div>
        </div></details>`;
    }).join('');
    const usedT = new Set(d.zones.flatMap((z) => z.subdistricts || [])).size; const usedD = new Set(d.zones.flatMap((z) => z.districts || [])).size;
    host.innerHTML = `<div class="sr-card" id="zpEditCard"><h3 style="margin-top:0">${d.id ? 'แก้ไข Pre-set' : 'สร้าง Pre-set ใหม่'}</h3>
      <div class="sr-toolbar"><label class="sr-muted">ชื่อ Pre-set</label><input class="sr-input" id="zpName" value="${esc(d.name)}" style="width:260px">
        <label class="sr-muted">จังหวัด</label><select class="sr-select" id="zpProv" style="width:200px">${PROVINCES().map((p) => `<option ${p === d.province ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
        <span class="sr-muted">อำเภอเมือง: <b>${esc(A.muang || '— (ไม่มี)')}</b> · เลือกแล้ว ต. ${usedT}/${A.muangSubdistricts.length} · อ. ${usedD}/${A.districts.length}</span></div>
      <div style="margin-top:10px">${zonesHtml}</div>
      <div class="sr-toolbar" style="margin-top:12px"><button class="sr-btn" data-zadd="1"><i class="fa-solid fa-plus"></i> เพิ่มโซน</button><span class="grow"></span>
        <button class="sr-btn" data-zcancel="1">ยกเลิก</button><button class="sr-btn primary" data-zsave="1"><i class="fa-solid fa-floppy-disk"></i> บันทึก Pre-set</button></div></div>`;
    if (scroll) host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    host.oninput = (e) => {
      const t = e.target;
      if (t.id === 'zpName') d.name = t.value;
      if (t.dataset.zkw !== undefined) d.zones[+t.dataset.zkw].keywords = t.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
      if (t.dataset.zn !== undefined) { d.zones[+t.dataset.zn].name = t.value; const sm = t.closest('details').querySelector('summary > span'); if (sm) sm.textContent = t.value || L.autoZoneName(d.zones[+t.dataset.zn], A.muang); }
    };
    host.onchange = async (e) => {
      const t = e.target;
      if (t.id === 'zpProv') {
        const has = d.zones.some((z) => (z.subdistricts || []).length || (z.districts || []).length);
        if (has) { const ok = await Swal.fire({ icon: 'question', title: 'เปลี่ยนจังหวัด?', text: 'พื้นที่ที่เลือกไว้ในทุกโซนจะถูกล้าง', showCancelButton: true, confirmButtonText: 'เปลี่ยน', cancelButtonText: 'ยกเลิก' }); if (!ok.isConfirmed) { t.value = d.province; return; } }
        d.province = t.value; d.zones.forEach((z) => { z.subdistricts = []; z.districts = []; }); return drawEditor();
      }
      if (t.dataset.zmoo) {
        const [zi, name] = t.dataset.zmoo.split('|'); const z = d.zones[+zi]; z.moo = z.moo || {};
        if (t.value) z.moo[name] = t.value; else delete z.moo[name];
        ZE.open = +zi; return drawEditor();
      }
      if (t.dataset.za) {
        const [zi, kind, name] = t.dataset.za.split('|'); const z = d.zones[+zi]; const key = kind === 't' ? 'subdistricts' : 'districts';
        z[key] = z[key] || [];
        if (t.checked) {
          if (!z[key].includes(name)) z[key].push(name);
          // ตำบลที่โซนอื่นใช้แบบ มีหมู่/ไม่มีหมู่ → โซนนี้ได้ส่วนที่เหลือ
          if (kind === 't') { const o = d.zones.find((x, j) => j !== +zi && (x.subdistricts || []).includes(name) && x.moo && x.moo[name]); if (o) { z.moo = z.moo || {}; z.moo[name] = o.moo[name] === 'with' ? 'without' : 'with'; } }
        } else { z[key] = z[key].filter((x) => x !== name); if (z.moo) delete z.moo[name]; }
        ZE.open = +zi; drawEditor();
      }
    };
    host.onclick = async (e) => {
      const rm = e.target.closest('a[data-zorm]');
      if (rm) { e.preventDefault(); const [zi, k] = rm.dataset.zorm.split('|'); d.zones[+zi].others.splice(+k, 1); ZE.open = +zi; return drawEditor(); }
      const a = e.target.closest('a[data-zall],a[data-znone]');
      if (a) {
        e.preventDefault();
        const [zi, kind] = (a.dataset.zall || a.dataset.znone).split('|'); const z = d.zones[+zi]; const key = kind === 't' ? 'subdistricts' : 'districts';
        if (a.dataset.znone) z[key] = [];
        else { const taken = new Set(d.zones.filter((_, j) => j !== +zi).flatMap((x) => x[key] || [])); z[key] = (kind === 't' ? A.muangSubdistricts : A.districts).filter((x) => !taken.has(x)); }
        ZE.open = +zi; return drawEditor();
      }
      const b = e.target.closest('button'); if (!b) return;
      if (b.closest('summary')) e.preventDefault();
      if (b.dataset.zu || b.dataset.zd) { const i = +(b.dataset.zu || b.dataset.zd); const j = b.dataset.zu ? i - 1 : i + 1; [d.zones[i], d.zones[j]] = [d.zones[j], d.zones[i]]; ZE.open = j; return drawEditor(); }
      if (b.dataset.zx) { d.zones.splice(+b.dataset.zx, 1); ZE.open = -1; return drawEditor(); }
      if (b.dataset.zadd) { d.zones.push({ id: newZoneId(), name: '', subdistricts: [], districts: [] }); ZE.open = d.zones.length - 1; return drawEditor(); }
      if (b.dataset.zcancel) { ZE.draft = null; host.innerHTML = ''; return; }
      if (b.dataset.zsave) {
        d.name = ($('#zpName').value || '').trim();
        const errs = (d.name ? [] : ['กรุณาตั้งชื่อ Pre-set']).concat(L.validatePreset(d));
        if (errs.length) return Swal.fire({ icon: 'warning', title: 'ตรวจสอบการตั้งค่าโซน', html: errs.map(esc).join('<br>') });
        const left = A.muangSubdistricts.length + A.districts.length - (usedT + usedD);
        if (left > 0) { const ok = await Swal.fire({ icon: 'question', title: 'ยังมีพื้นที่ที่ไม่อยู่ในโซนใด', text: `${left} พื้นที่ยังไม่ถูกเลือก (เช่น อยู่นอกเขตจ่ายหมาย) — บันทึกต่อไหม?`, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'กลับไปแก้ไข' }); if (!ok.isConfirmed) return; }
        try {
          busy('กำลังบันทึก...');
          await api('sr_zone_preset_save', { id: d.id, name: d.name, province: d.province, muang: A.muang, zones: d.zones, roster: d.id ? undefined : d.roster });
          await ensureBoot(true); done(); ZE.draft = null; toast('success', 'บันทึก Pre-set แล้ว'); renderZones();
        } catch (er) { done(); fail(er); }
      }
    };
  }

  /** เปิดหน้า "รายการส่งหมายรอบนี้" แบบเดิม (เส้นทางจากมือถือ) */
  function openLegacyRouteBatch() {
    FL.legacy = true;
    try { window.switchTab('route_batch'); } finally { FL.legacy = false; }
  }

  // ---------------- 2) บันทึกข้อความ / ใบสำคัญรับเงิน ----------------
  async function renderMemos(body) {
    // v2.11.0: แยกหมายเงิน / หมายฟรี เป็นคนละแท็บ — ประวัติแยกกันชัดเจน
    const T = R.memoTab === 'paid' ? 'paid' : 'free';
    const TL = { free: 'หมายฟรี', paid: 'หมายเงิน' };
    body.innerHTML = `<div class="sr-card">
      <div class="sr-memo-tabs" role="tablist">
        <button type="button" role="tab" class="sr-memo-tab ${T === 'free' ? 'on' : ''}" data-mtab="free"><i class="fa-solid fa-hand-holding-dollar"></i> หมายฟรี <small>ขออนุมัติเบิก + ใบสำคัญรับเงิน</small><b id="srMemoN_free"></b></button>
        <button type="button" role="tab" class="sr-memo-tab paid ${T === 'paid' ? 'on' : ''}" data-mtab="paid"><i class="fa-solid fa-coins"></i> หมายเงิน <small>บันทึกข้อความ + บัญชีเบิก (แบบ 25.)</small><b id="srMemoN_paid"></b></button>
      </div>
      <div class="sr-toolbar" style="margin-top:12px">
        <button class="sr-btn primary" data-new="${T}"><i class="fa-solid fa-plus"></i> สร้างรายงาน${TL[T]}${T === 'free' ? ' (ขออนุมัติเบิก + ใบสำคัญรับเงิน)' : ''}</button>
        <span class="grow"></span><span class="sr-muted">คำสั่งศาลฉบับล่าสุด: ${esc(((R.boot.orders || [])[0] || {}).order_text || '-')}</span></div>
      <div class="sr-scroll" style="margin-top:12px"><table class="sr-table"><thead><tr><th>รอบ</th><th>เลขที่ / วันที่</th><th class="num">จำนวนเรื่อง</th><th class="num">จำนวนเงิน</th><th>ผู้รายงาน</th><th class="ctr">เอกสาร</th><th class="ctr">จัดการ</th></tr></thead><tbody id="srMemoRows"><tr><td colspan="7"><div class="sr-empty"><i class="fa-solid fa-spinner fa-spin"></i></div></td></tr></tbody></table></div></div>`;
    body.querySelectorAll('[data-new]').forEach((b) => { b.onclick = () => openMemoForm(b.dataset.new, null); });
    body.querySelectorAll('[data-mtab]').forEach((b) => { b.onclick = () => { R.memoTab = b.dataset.mtab; renderMemos(body); }; });
    try { R.memos = (await api('sr_memo_list', {})).memos; } catch (e) { return fail(e); }
    ['free', 'paid'].forEach((k) => { const el = $('#srMemoN_' + k); if (el) el.textContent = R.memos.filter((m) => (m.report_type === 'paid' ? 'paid' : 'free') === k).length || ''; });
    const tb = $('#srMemoRows');
    const list = R.memos.filter((m) => (m.report_type === 'paid' ? 'paid' : 'free') === T);
    tb.innerHTML = list.map((m) => `<tr>
      <td>${esc(m.round_label || '-')}${m.period_start ? `<div class="sr-muted">${esc(L.thaiDateShort(m.period_start))} – ${esc(L.thaiDateShort(m.period_end))}</div>` : ''}</td>
      <td>${esc(m.doc_no || '-')}<div class="sr-muted">${esc(L.thaiDateText(m.doc_date))}</div></td>
      <td class="num">${m.item_count}</td><td class="num">${L.money2(m.total_amount)}</td><td>${esc(m.reporter_name)}</td>
      <td class="ctr" style="white-space:nowrap"><button class="sr-btn sm" data-mword="${m.id}" title="บันทึกข้อความ Word"><i class="fa-solid fa-file-word"></i> Word</button>
        <button class="sr-btn sm" data-mpdf="${m.id}" title="บันทึกข้อความ PDF"><i class="fa-solid fa-file-pdf"></i> PDF</button>
        ${m.report_type === 'paid' ? `<button class="sr-btn sm" data-axlsx="${m.id}" title="แบบ 25. บัญชีขอเบิกจ่ายเงิน (Excel)"><i class="fa-solid fa-file-excel"></i> บัญชีเบิก</button><button class="sr-btn sm" data-apdf="${m.id}" title="แบบ 25. บัญชีขอเบิกจ่ายเงิน (PDF)"><i class="fa-solid fa-file-pdf"></i> บัญชีเบิก PDF</button>` : ''}
        ${m.report_type !== 'paid' ? `<button class="sr-btn sm" data-rxlsx="${m.id}" title="ใบสำคัญรับเงิน Excel"><i class="fa-solid fa-file-excel"></i> ใบสำคัญ</button><button class="sr-btn sm" data-rpdf="${m.id}" title="ใบสำคัญรับเงิน PDF"><i class="fa-solid fa-file-pdf"></i> ใบสำคัญ PDF</button>` : ''}</td>
      <td class="ctr" style="white-space:nowrap"><button class="sr-btn sm" data-medit="${m.id}"><i class="fa-solid fa-pen"></i></button><button class="sr-btn sm danger" data-mdel="${m.id}"><i class="fa-solid fa-trash"></i></button></td></tr>`).join('')
      || `<tr><td colspan="7"><div class="sr-empty">ยังไม่มีรายงาน${TL[T]} — สร้างจากปุ่มด้านบน หรือจากขั้นที่ 4 ของหน้ารายงานหมาย</div></td></tr>`;
    tb.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      await memoAction(b, () => renderSub());
    };
  }
  /** ปุ่มเอกสารของบันทึกข้อความ (data-mword / mpdf / axlsx / apdf / rxlsx / rpdf / medit / mdel) */
  async function memoAction(b, after) {
      const id = Number(b.dataset.mword || b.dataset.mpdf || b.dataset.rxlsx || b.dataset.rpdf || b.dataset.axlsx || b.dataset.apdf || b.dataset.medit || b.dataset.mdel || b.dataset.rdate);
      try {
        if (b.dataset.mdel) {
          const ok = await Swal.fire({ icon: 'warning', title: 'ลบรายงานนี้?', showCancelButton: true, confirmButtonText: 'ลบ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#b91c1c' });
          if (ok.isConfirmed) { await api('sr_memo_delete', { id }); R.memosAt = 0; (after || renderSub)(); }
          return;
        }
        const { memo, items } = await api('sr_memo_get', { id });
        if (b.dataset.medit) return openMemoForm(memo.report_type, { memo, items });
        // v2.11.8: บัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ (หมายฟรี) — ยืนยัน/เปลี่ยนวันที่มุมขวาบนก่อนพิมพ์
        if (b.dataset.rpdf || b.dataset.rxlsx || b.dataset.rdate) {
          const rd = await askReceiptDate(memo);
          if (!rd) return;
          memo.receipt_date = rd;
          if (b.dataset.rdate) return (after || renderSub)();
        }
        if (b.dataset.mword) {
          const tpl = await template(memo.report_type === 'paid' ? 'memo_paid' : 'memo_free');
          downloadBlob(await DOCX.fillReportDocx(tpl, E.memoVars(memo), []), `บันทึกข้อความ-${memo.report_type === 'paid' ? 'หมายมีเงิน' : 'หมายฟรี'}-${(memo.round_label || id).toString().replace(/[\\/:*?"<>|]/g, '-')}.docx`);
        } else if (b.dataset.mpdf) await openPdf(E.memoPrintHtml(memo, baseUrl()), `บันทึกข้อความ-${memo.report_type === 'paid' ? 'หมายมีเงิน' : 'หมายฟรี'}-${memo.round_label || id}`);
        else if (b.dataset.rxlsx) { const { wb } = E.receiptWorkbook(memo, items); downloadBlob(await wb.toBlob(), `ใบสำคัญรับเงินฟรี-${(memo.round_label || id).toString().replace(/[\\/:*?"<>|]/g, '-')}.xlsx`); }
        else if (b.dataset.axlsx) await accExpense(memo, 'xlsx');
        else if (b.dataset.apdf) await accExpense(memo, 'pdf');
        else if (b.dataset.rpdf) await openPdf(E.receiptPrintHtml(memo, items, baseUrl()), `ใบสำคัญรับเงิน-หมายฟรี-${memo.round_label || id}`);
      } catch (er) { fail(er); }
  }

  /** วันที่ในบัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ: ค่าตั้งต้นวันศุกร์สัปดาห์ที่ 3 — เปลี่ยนได้ (เช่น ตรงวันหยุด) และบันทึกไว้กับบันทึกข้อความ */
  async function askReceiptDate(memo) {
    const def = memo.receipt_date || L.receiptFriday(memo.period_start, memo.period_end) || L.todayIso();
    const r = await Swal.fire({
      title: 'วันที่ในบัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ', icon: 'question',
      html: `<div style="text-align:left">วันที่ที่จะพิมพ์มุมขวาบน (ตั้งต้น: วันศุกร์ของสัปดาห์รายงานหมาย (สัปดาห์ถัดจากสิ้นรอบ)${memo.period_start ? ` = ${esc(L.thaiDateText(L.receiptFriday(memo.period_start, memo.period_end)))}` : ''})
        <input type="date" id="sr_rdate" class="swal2-input" style="width:auto;display:block;margin:10px 0" value="${esc(def)}">
        <div id="sr_rdate_note" class="sr-muted" style="min-height:20px"></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><button type="button" class="sr-btn sm" id="sr_rdate_prev">« วันทำการก่อนหน้า</button><button type="button" class="sr-btn sm" id="sr_rdate_next">วันทำการถัดไป »</button><button type="button" class="sr-btn sm" id="sr_rdate_def">วันศุกร์สัปดาห์ที่ 3</button></div>
        <div class="sr-muted" style="margin-top:8px">ระบบเตือนเฉพาะเสาร์-อาทิตย์และวันหยุดที่วันที่ตายตัว · วันหยุดตามจันทรคติ/วันหยุดชดเชย/วันหยุดพิเศษ กรุณาตรวจเอง</div></div>`,
      showCancelButton: true, confirmButtonText: 'ใช้วันที่นี้', cancelButtonText: 'ยกเลิก',
      didOpen: (pop) => {
        const inp = pop.querySelector('#sr_rdate'); const note = pop.querySelector('#sr_rdate_note');
        const chk = () => { const h = L.holidayName(inp.value); note.innerHTML = h ? `<span style="color:#b45309"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(L.thaiDateText(inp.value))} ตรงกับ${esc(h)} — เปลี่ยนเป็นวันทำการได้ด้วยปุ่มด้านล่าง</span>` : (inp.value ? `<span style="color:#166534"><i class="fa-solid fa-check"></i> ${esc(L.thaiDateText(inp.value))}</span>` : ''); };
        inp.addEventListener('input', chk); inp.addEventListener('change', chk);
        pop.querySelector('#sr_rdate_prev').onclick = () => { inp.value = L.shiftWorkday(inp.value, -1); chk(); };
        pop.querySelector('#sr_rdate_next').onclick = () => { inp.value = L.shiftWorkday(inp.value, 1); chk(); };
        pop.querySelector('#sr_rdate_def').onclick = () => { inp.value = L.receiptFriday(memo.period_start, memo.period_end) || inp.value; chk(); };
        chk();
      },
      preConfirm: () => { const v = document.getElementById('sr_rdate').value; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { Swal.showValidationMessage('กรุณาระบุวันที่'); return false; } return v; },
    });
    if (!r.isConfirmed) return '';
    if (r.value !== (memo.receipt_date || '')) {
      try { await api('sr_memo_receipt_date', { id: memo.id, receipt_date: r.value }); R.memosAt = 0; const mm = (R.memos || []).find((x) => x.id === memo.id); if (mm) mm.receipt_date = r.value; }
      catch (e) { fail(e); return ''; }
    }
    return r.value;
  }

  const roleOf = (rec) => ((String(rec || '').match(/(จำเลย|โจทก์|ผู้ร้องสอด|ผู้ร้อง|ผู้คัดค้าน|ผู้เสียหาย|ผู้ประกัน|นายประกัน|บุคคลภายนอก)(ร่วม)?(ที่\s*\d+)?/) || [''])[0] || 'ผู้รับ').replace(/ที่\s+(\d)/, 'ที่ $1');
  /** แถวใบสำคัญรับเงินหมายฟรีจากหมายในบัญชีจ่ายหมาย (กรอกข้อมูลให้ครบ) */
  function freeMemoItemOf(it) {
    const rep = it.report || {};
    const ph = photosForIssued(it);
    const photoDate = ph[0] && ph[0].time ? L.toIso(new Date(ph[0].time)) : '';
    const plan = claimPlan(claimScope(it)).get(it.id) || {};
    const ch = claimChoice(it);
    return {
      issued_id: it.id, case_prefix: 'คดีดำ', case_no: it.kind === 'T' ? it.t_no : it.black_no,
      issue_date: payDateOf(it) || rep.issue_date || it.period_start || '', serve_date: rep.serve_date || photoDate || '',
      summon_type: it.summon_type || '', recipient: it.recipient || '', recipient_role: roleOf(it.recipient),
      house_no: it.house_no || '', moo: it.moo || '', subdistrict: it.subdistrict || '', district: it.district || '', province: 'จ.อุดรธานี',
      base_rate: freeRateFor(it) || Number(rep.claim_amount) || 0,
      claim_mode: ch.mode || 'full', claim_eff: plan.eff || ch.mode || 'full',
      reported: Boolean(it.report && it.report_status && it.report_status !== 'none'),
    };
  }
  /** หมายฟรีที่เลือก "เบิก" (เต็ม/ครึ่ง) ในช่วงวันที่ — ช่วงจ่ายหมายทับซ้อน หรือวันที่ส่งอยู่ในช่วง */
  function claimableFree(from, to) {
    const me = myUser();
    return R.issued.filter((it) => it.money_type !== 'paid' && (!me || !it.owner || it.owner === me || isAdmin()))
      .filter((it) => { const m = claimChoice(it).mode; if (m !== 'full' && m !== 'half') return false; const p = claimPlan(claimScope(it)).get(it.id); return !(p && (p.blockedBy || p.eff === 'none')); })
      .filter((it) => {
        if (!from && !to) return true;
        const ps = it.period_start || it.period_end || ''; const pe = it.period_end || it.period_start || '';
        const overlap = ps && pe && (!to || ps <= to) && (!from || pe >= from);
        const sd = (it.report && it.report.serve_date) || '';
        return overlap || (sd && (!from || sd >= from) && (!to || sd <= to));
      })
      .sort((a, b) => (a.period_start || '').localeCompare(b.period_start || '') || issuedOrder(a, b));
  }

  /** ที่อยู่ส่งหมายเต็มตามบัญชีจ่ายหมาย */
  function issuedAddr(it) {
    const raw = String(it.address_raw || '').replace(/\s*(ซ\.|ถ\.)\s*-(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
    const parts = [raw || [it.house_no, it.moo ? 'ม.' + it.moo : '', it.soi && it.soi !== '-' ? 'ซ.' + it.soi : '', it.road && it.road !== '-' ? 'ถ.' + it.road : ''].filter(Boolean).join(' ')];
    if (it.subdistrict && !raw.includes('ต.' + it.subdistrict) && !raw.includes('ตำบล' + it.subdistrict)) parts.push('ต.' + it.subdistrict);
    if (it.district && !raw.includes('อ.' + it.district) && !raw.includes('อำเภอ' + it.district)) parts.push('อ.' + it.district);
    return parts.filter(Boolean).join(' ');
  }
  const caseNoOf = (it) => (it.kind === 'T' && it.t_no ? it.t_no : it.black_no);
  const issuedProvince = (it) => String(it.province || defaultProvince()).replace(/^จ(\.|ังหวัด)\s*/, '');
  /** ที่อยู่เต็มตามบัญชีจ่ายหมาย (ใช้บันทึกเข้าระบบ) */
  function issuedLocText(it) {
    const raw = String(it.address_raw || '').replace(/\s*(ซ\.|ถ\.)\s*-(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
    return [raw, it.subdistrict && !raw.includes('ต.' + it.subdistrict) ? 'ต.' + it.subdistrict : '', it.district && !raw.includes('อ.' + it.district) ? 'อ.' + it.district : '', 'จ.' + issuedProvince(it)]
      .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  const mapsLink = (lat, lng) => `https://www.google.com/maps?q=${encodeURIComponent(Number(lat).toFixed(6) + ',' + Number(lng).toFixed(6))}`;
  const ADMIN_RE = /(?:^|\s)(?:ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด)\s*[^\s,]+/g;
  /** ตำบล/อำเภอที่ภาพบันทึกไว้ (จากพิกัด GPS) */
  function photoAdmin(p) {
    const loc = String(p.loc || '');
    const pick = (re) => { const m = loc.match(re); return m ? m[1] : ''; };
    const sub = String(p.subdistrict || '').trim() || pick(/(?:ต\.|ตำบล|แขวง)\s*([^\s,]+)/);
    const dist = String(p.district || '').trim() || pick(/(?:อ\.|อำเภอ|เขต)\s*([^\s,]+)/);
    return { sub: L.cleanSubdistrict(sub), dist: L.cleanDistrict(dist) };
  }
  /** ตำบล/อำเภอในภาพไม่ตรงบัญชีจ่ายหมาย → คืนข้อความที่อ่านจาก GPS, ตรงกัน → '' */
  function placeMismatch(p, it) {
    if (!p || p.noPhoto) return '';
    const a = photoAdmin(p);
    const subBad = a.sub && it.subdistrict && L.subKey(a.sub) !== L.subKey(it.subdistrict);
    const distBad = a.dist && it.district && L.districtKey(a.dist) !== L.districtKey(it.district);
    return subBad || distBad ? [a.sub ? 'ต.' + a.sub : '', a.dist ? 'อ.' + a.dist : ''].filter(Boolean).join(' ') : '';
  }
  /** ที่ตั้งของภาพ: บ้านเลขที่/หมู่ตามภาพ + ตำบล/อำเภอ/จังหวัดตามบัญชีจ่ายหมายเสมอ */
  function photoPlaceText(p, it) {
    if (!it) return String(p.loc || '');
    const base = String(p.loc || '').replace(ADMIN_RE, ' ').replace(/\s*(ซ\.|ถ\.)\s*-(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
    const tail = ['ต.' + (it.subdistrict || ''), 'อ.' + (it.district || ''), 'จ.' + issuedProvince(it)].filter((x) => x.length > 2).join(' ');
    return [base, tail].filter(Boolean).join(' ');
  }
  /** บรรทัดที่ตั้งจากภาพ: ข้อความ (ตามบัญชี) + พิกัดกดดูแผนที่ + เตือนเมื่อ GPS อ่านตำบล/อำเภอต่างจากบัญชี */
  function photoPlaceHtml(p, it, opt) {
    if (p.noPhoto) return `<i class="fa-solid fa-signature" style="color:#7c3aed"></i> ${esc(p.reason)}`;
    const hasXY = p.lat && p.lng && Number(p.lat) && Number(p.lng);
    const mm = placeMismatch(p, it);
    return `<i class="fa-solid fa-camera"></i> ${esc(photoPlaceText(p, it) || '-')}`
      + (hasXY ? ` <a href="${mapsLink(p.lat, p.lng)}" target="_blank" rel="noopener" title="เปิดตำแหน่งที่ถ่ายภาพใน Google Maps" style="white-space:nowrap"><i class="fa-solid fa-map-location-dot"></i> ${Number(p.lat).toFixed(4)}, ${Number(p.lng).toFixed(4)}</a>` : ' <span class="sr-chip">ไม่มีพิกัด</span>')
      + (p.recipient ? ` <span class="sr-chip ${it && recipKey(p.recipient) === recipKey(it.recipient) ? 'ok' : ''}" title="ผู้รับหมายที่ระบุตอนถ่ายภาพ"><i class="fa-solid fa-user"></i> ${esc(p.recipient)}</span>` : (p.issuedId > 0 && it && p.issuedId === it.id ? ' <span class="sr-chip ok">ผูกกับหมายนี้</span>' : ''))
      + (mm ? ` <span class="sr-chip warn" title="ตำบล/อำเภอที่อ่านจาก GPS ของภาพไม่ตรงกับบัญชีจ่ายหมาย — ระบบยึดตามบัญชีจ่ายหมาย">GPS อ่านเป็น ${esc(mm)}</span>${opt && opt.sync && p.rowId ? ` <a href="#" data-fl-sync="${esc(p.id)}|${it.id}" title="แก้ตำบล/อำเภอของรายการภาพนี้ในระบบให้ตรงกับบัญชีจ่ายหมาย">ปรับตามบัญชี</a>` : ''}` : '');
  }
  /** แก้ข้อมูลตำบล/อำเภอ/ที่อยู่ของรายการภาพในระบบให้ตรงบัญชีจ่ายหมาย (พิกัดคงเดิม) */
  async function syncPhotoPlace(p, it) {
    if (!p || !p.rowId || !it) return false;
    const pl = issuedPlace(it);
    const ok = await Swal.fire({ icon: 'question', title: 'ปรับที่ตั้งของภาพตามบัญชีจ่ายหมาย?',
      html: `<div style="text-align:left;font-size:14px"><div><b>${esc(p.caseNo)}</b> · ${esc(p.at)}</div><div class="sr-muted">เดิม: ${esc(p.loc)}</div><div style="margin-top:4px">ใหม่: <b>${esc(photoPlaceText(p, it))}</b></div><div class="sr-muted" style="font-size:12px;margin-top:4px">พิกัดและภาพคงเดิม</div></div>`,
      showCancelButton: true, confirmButtonText: 'ปรับข้อมูล', cancelButtonText: 'ยกเลิก' });
    if (!ok.isConfirmed) return false;
    busy('กำลังปรับข้อมูล...');
    try {
      await SLTS.api('edit_record', { recordId: p.rowId, province: pl.province, district: pl.district, subdistrict: pl.subdistrict, locationText: photoPlaceText(p, it) });
      try { if (typeof window.loadGoogleSheetData === 'function') await window.loadGoogleSheetData(true, true); } catch (_) {}
      done(); toast('success', 'ปรับที่ตั้งตามบัญชีจ่ายหมายแล้ว'); return true;
    } catch (e) { done(); fail(e); return false; }
  }
  /** ช่องที่ตั้ง: ตามบัญชี + ตามภาพส่งหมาย (ตำบล/อำเภอยึดบัญชี, กดพิกัดเปิดแผนที่) */
  function locCell(it, ph) {
    const p = (ph || [])[0];
    return `<div><i class="fa-solid fa-house" style="color:#64748b"></i> ${esc(issuedAddr(it))}</div>`
      + (p ? `<div class="sr-muted" style="margin-top:2px">${photoPlaceHtml(p, it, { sync: true })}</div>` : '');
  }

  /**
   * หมายเงินของช่วงวันที่ในบันทึกข้อความ (v2.10.8)
   *  - ยึด "รอบจ่ายหมาย" (ช่วงวันที่ในบัญชีจ่ายหมาย Excel) เป็นหลัก: หมายเงินทุกรายการของรอบที่ตรงกับช่วงนี้
   *    (เดิมยึดวันที่ส่งหมาย/วันที่ลงข้อมูลใบเสร็จ ซึ่งมักอยู่นอกช่วง และเป็นข้อความวันที่ไทยเทียบกันไม่ได้ → นับขาด)
   *  - รายการที่ไม่มีรอบ: ใช้วันที่ส่งหมายตามรายงาน → วันที่ลงข้อมูล (แปลงเป็นวันที่ก่อนเทียบ)
   */
  function paidItemsFor(from, to) {
    const me = myUser();
    const iso = (v) => { const t = String(v || '').trim(); if (!t) return ''; if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10); try { return L.toIso(L.parseThaiTextDate(t) || t) || ''; } catch (_) { return ''; } };
    const mine = R.issued.filter((it) => it.money_type === 'paid' && (!me || !it.owner || it.owner === me || isAdmin()));
    const ps = (it) => iso(it.period_start || it.period_end); const pe = (it) => iso(it.period_end || it.period_start);
    // รอบที่ตรงกับช่วงพอดี → ใช้รอบนั้น, ไม่มี → รอบที่อยู่ในช่วง/คาบเกี่ยวช่วง
    const exact = mine.filter((it) => ps(it) && ps(it) === from && pe(it) === to);
    // ไม่ตรงพอดี → รอบที่อยู่ในช่วงนี้อย่างน้อยครึ่งหนึ่งของรอบ (กันดึงรอบข้างเคียงที่คาบเกี่ยวเล็กน้อยมาซ้ำ)
    const day = (d) => Date.parse(d + 'T00:00:00Z') / 864e5;
    const mostlyIn = (it) => {
      const a = day(ps(it)); const b = day(pe(it)); if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      const lo = Math.max(a, from ? day(from) : a); const hi = Math.min(b, to ? day(to) : b);
      return hi >= lo && (hi - lo + 1) / (b - a + 1) >= 0.5;
    };
    // v2.11.9: รอบที่นำเข้าหลายไฟล์ (ช่วงวันที่ต่างกัน) → รวมทุกไฟล์ของรอบ (เดิมถ้ามีไฟล์ที่ตรงพอดีจะเอาเฉพาะไฟล์นั้น)
    const inRound = mine.filter((it) => ps(it) && ((ps(it) === from && pe(it) === to) || mostlyIn(it)));
    void exact;
    const noRound = mine.filter((it) => !ps(it)).filter((it) => {
      const d = iso(it.report && it.report.serve_date) || iso(it.entry_date);
      return d && (!from || d >= from) && (!to || d <= to);
    });
    return inRound.concat(noRound)
      .sort((a, b) => String(ps(a)).localeCompare(String(ps(b))) || issuedOrder(a, b));
  }
  /** ใบเสร็จแบบบัญชีเบิก: "97335/110(900)" — e-Filing ตัด D/ค/เลข 0 นำหน้า → "2570/544(850)" */
  function accReceipt(it) {
    const rep = it.report || {};
    const amt = Number(rep.amount || it.price) || 0;
    const amtTxt = amt ? `(${Number.isInteger(amt) ? amt : amt.toFixed(2)})` : '';
    let book = rep.rcpt_book; let no = rep.rcpt_no;
    if (!book && !no) { const p = L.parseReceiptRef(it.receipt_ref || rep.receipt_ref || ''); if (p) { book = p.book; no = p.no; } }
    const dg = (v) => L.toArabicDigits(String(v || '')).replace(/\D+/g, '');
    if (book || no) return `${dg(book).replace(/^0+(?=\d)/, '')}/${dg(no) ? String(parseInt(dg(no), 10)) : ''}${amtTxt}`;
    const raw = String(it.receipt_ref || '').trim();
    return raw ? (/\(/.test(raw) ? raw : raw + amtTxt) : '';
  }
  function accRowsOf(list) {
    const staff = staffList();
    const nameOf = (u) => { const x = staff.find((s0) => s0.username === u); return x ? x.name : ''; };
    return list.map((it) => {
      const rep = it.report || {};
      const rc = accReceipt(it);
      return {
        entry_date: it.entry_date || rep.issue_date || it.period_start || '', t_no: it.kind === 'T' ? it.t_no : '', black_no: it.black_no || '', red_no: it.red_no || '',
        summon_type: it.summon_type || '', recipient: it.recipient || '', subdistrict: it.subdistrict || '', district: it.district || '',
        price: Number(rep.amount || it.price) || 0, server: rep.server_name || nameOf(it.owner) || '', rcpt_out: rc, rcpt_in: rc,
      };
    });
  }
  /** แบบ 25. บัญชีขอเบิกจ่ายเงิน (หมายเงิน) ของรายงานรอบ */
  async function accExpense(memo, kind) {
    const list = paidItemsFor(memo.period_start, memo.period_end);
    if (!list.length) return Swal.fire({ icon: 'info', title: 'ไม่พบหมายเงินในช่วงวันที่ของรายงานนี้', text: `${L.thaiDateText(memo.period_start) || '-'} ถึง ${L.thaiDateText(memo.period_end) || '-'}` });
    const rows = accRowsOf(list);
    // v2.11.0: บังคับระบุ "วันที่จ่ายหมาย" ของบัญชีเบิก — ค่าตั้งต้นต้องก่อนวันที่ส่งหมายเสมอ
    const pd = await askPayDate(list, memo);
    if (!pd) return;
    if (pd !== 'per-item') rows.forEach((x) => { x.entry_date = pd; });
    const meta = { court: 'ศาลจังหวัดอุดรธานี', period_start: memo.period_start, period_end: memo.period_end, pay_date: pd };
    const name = `บัญชีขอเบิกจ่ายเงิน-หมายเงิน-${String(memo.round_label || memo.id).replace(/[\\/:*?"<>|]/g, '-')}`;
    if (kind === 'xlsx') { const { wb } = E.accExpenseWorkbook(meta, rows); downloadBlob(await wb.toBlob(), name + '.xlsx'); return; }
    await openPdf(E.accExpensePrintHtml(meta, rows, baseUrl()), name, { paginate: E.accPaginate }); // v2.17.5: แบ่งหน้าตามความสูงจริง · เลขหน้าอยู่ในเอกสารแล้ว
  }

  /** วันที่ส่งหมายเร็วที่สุดของรายการ (รายงาน → วันที่บนภาพ) */
  function earliestServe(list) {
    return list.map((it) => (it.report && it.report.serve_date) || photoServeIso(null, it)).filter(Boolean).sort()[0] || '';
  }
  const isoAdd = (iso, n) => { const d = L.parseIso(iso); d.setDate(d.getDate() + n); return L.dIso(d); };
  /** ถามวันที่จ่ายหมาย (บัญชีเบิก) — ค่าตั้งต้น: วันแรกของรอบ หรือวันก่อนวันที่ส่งหมายเร็วที่สุด (ที่น้อยกว่า) */
  async function askPayDate(list, memo) {
    const first = earliestServe(list);
    const start = (memo && memo.period_start) || list.map((it) => it.period_start).filter(Boolean).sort()[0] || '';
    let def = start || (first ? isoAdd(first, -1) : L.todayIso()); // eslint-disable-line prefer-const
    if (first && def >= first) def = isoAdd(first, -1);
    // v2.11.3: ระบุวันที่จ่ายหมายรายรายการไว้ครบแล้ว → ใช้ของแต่ละรายการได้
    const known = list.filter((it) => payDateOf(it));
    const allKnown = list.length > 0 && known.length === list.length;
    const lateN = list.filter((it) => { const p = payDateOf(it); const sd = (it.report && it.report.serve_date) || photoServeIso(null, it); return p && sd && p > sd; }).length;
    const days = [...new Set(known.map(payDateOf))].sort();
    if (days.length === 1) def = days[0];
    const r = await Swal.fire({
      title: 'วันที่จ่ายหมาย (บัญชีเบิก)', icon: 'question',
      html: `<div style="text-align:left">${allKnown ? `<label style="display:block;margin-bottom:8px"><input type="checkbox" id="sr_payper" ${lateN ? '' : 'checked'}> ใช้วันที่จ่ายหมายที่ระบุไว้ของแต่ละรายการ (${days.length === 1 ? esc(L.thaiDateText(days[0])) : `${days.length} วัน: ${esc(L.thaiDateShort(days[0]))} – ${esc(L.thaiDateShort(days[days.length - 1]))}`})${lateN ? ` <span class="sr-chip warn">${lateN} รายการหลังวันที่ส่ง</span>` : ''}</label>` : known.length ? `<div class="sr-muted" style="margin-bottom:6px">ระบุวันที่จ่ายหมายไว้ ${known.length}/${list.length} รายการ — ระบุให้ครบได้ที่ขั้นที่ 1 ของหน้ารายงานหมาย</div>` : ''}
        ระบุวันที่จ่ายหมายที่จะพิมพ์ในบัญชีขอเบิกจ่ายเงิน (แบบ 25.)
        <input type="date" id="sr_paydate" class="swal2-input" style="width:auto;display:block;margin:10px 0" value="${esc(def)}" ${first ? `max="${esc(isoAdd(first, -1))}"` : ''}>
        <div class="sr-muted">${first ? `วันที่ส่งหมายเร็วที่สุดในบัญชีนี้: <b>${esc(L.thaiDateText(first))}</b> — วันที่จ่ายหมายต้องก่อนวันนี้` : 'ยังไม่มีวันที่ส่งหมาย'}</div></div>`,
      showCancelButton: true, confirmButtonText: 'สร้างบัญชีเบิก', cancelButtonText: 'ยกเลิก',
      preConfirm: () => {
        const per = document.getElementById('sr_payper');
        if (per && per.checked) return 'per-item';
        const v = document.getElementById('sr_paydate').value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { Swal.showValidationMessage('กรุณาระบุวันที่จ่ายหมาย'); return false; }
        if (first && v >= first) { Swal.showValidationMessage(`วันที่จ่ายหมายต้องก่อนวันที่ส่งหมาย (${L.thaiDateShort(first)})`); return false; }
        return v;
      },
    });
    return r.isConfirmed ? r.value : '';
  }

  /** ฟอร์มรายงานรอบ (บันทึกข้อความ) */
  function openMemoForm(type, existing) {
    const m = (existing && existing.memo) || {};
    let items = ((existing && existing.items) || []).map((x) => Object.assign({}, x));
    const officer = defaultSigner('officer'); const director = defaultSigner('director'); const payer = defaultPayer(type);
    const prof = profile();
    const val = (k, d) => (m[k] != null && m[k] !== '' ? m[k] : d);
    const wrap = document.createElement('div'); wrap.className = 'sr-modal sr-wrap';
    const opts = (kind, name) => signers(kind).map((s) => `<option value="${s.id}" ${s.full_name === name ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('');
    wrap.innerHTML = `<div class="sr-dialog"><div class="sr-dialog-head"><i class="fa-solid fa-file-invoice"></i><h2>${m.id ? 'แก้ไข' : 'สร้าง'}รายงาน${type === 'paid' ? 'หมายเงิน' : 'หมายฟรี'} (บันทึกข้อความขออนุมัติเบิก${type === 'free' ? ' + ใบสำคัญรับเงิน' : ''})</h2><button class="x" data-close>&times;</button></div>
      <div class="sr-dialog-body">
        <div class="sr-section"><h4>ข้อมูลบันทึกข้อความ</h4><div class="sr-grid sr-g4">
          <div class="sr-field"><label>ชื่อรอบ</label><input class="sr-input" id="mf_round_label" value="${esc(val('round_label', ''))}" placeholder="เช่น รอบ 19 พ.ศ. 2569"></div>
          <div class="sr-field"><label>เลขที่ (ที่ ...)</label><input class="sr-input" id="mf_doc_no" value="${esc(val('doc_no', ''))}"></div>
          <div class="sr-field"><label>วันที่</label><input class="sr-input" type="date" id="mf_doc_date" value="${esc(val('doc_date', L.todayIso()))}"></div>
          <div class="sr-field"><label>วันที่รับเงิน (ใบสำคัญ)</label><input class="sr-input" type="date" id="mf_receipt_date" value="${esc(val('receipt_date', type === 'paid' ? '' : L.receiptFriday(val('period_start', (R.batches[0] || {}).period_start || ''), val('period_end', (R.batches[0] || {}).period_end || ''))))}" title="หมายฟรี: ตั้งต้นวันศุกร์ของสัปดาห์รายงานหมาย (สัปดาห์ถัดจากสิ้นรอบ)"></div>
          <div class="sr-field"><label>ตั้งแต่วันที่</label><input class="sr-input" type="date" id="mf_period_start" value="${esc(val('period_start', (R.batches[0] || {}).period_start || ''))}"></div>
          <div class="sr-field"><label>ถึงวันที่</label><input class="sr-input" type="date" id="mf_period_end" value="${esc(val('period_end', (R.batches[0] || {}).period_end || ''))}"></div>
          ${type === 'paid' ? `<div class="sr-field"><label>จำนวนเรื่อง</label><input class="sr-input" type="number" id="mf_item_count" value="${esc(val('item_count', ''))}"></div>
          <div class="sr-field"><label>จำนวนเงิน (บาท)</label><input class="sr-input" type="number" id="mf_total_amount" value="${esc(val('total_amount', ''))}"></div>
          <div class="sr-field sr-span4"><button class="sr-btn" type="button" id="mf_pull_paid"><i class="fa-solid fa-calculator"></i> คำนวณจากบัญชีจ่ายหมาย (หมายเงินในช่วงวันที่)</button> <span class="sr-muted" id="mf_paid_info"></span></div>` : ''}
          <div class="sr-field"><label>ผู้รายงาน / ผู้รับเงิน</label><input class="sr-input" id="mf_reporter_name" value="${esc(val('reporter_name', prof.name || myName()))}"></div>
          <div class="sr-field"><label>ตำแหน่ง</label><input class="sr-input" id="mf_reporter_position" value="${esc(val('reporter_position', prof.position || ''))}"></div>
          <div class="sr-field sr-span2"><label>ที่อยู่ผู้รับเงิน</label><input class="sr-input" id="mf_reporter_address" value="${esc(val('reporter_address', settings().reporter_address || ''))}"></div>
          <div class="sr-field"><label>เจ้าหน้าที่เสนอ (เรียน ผอ.)</label><select class="sr-select" id="mf_officer">${opts('officer', val('officer_name', officer && officer.full_name))}</select></div>
          <div class="sr-field"><label>ผู้อำนวยการ (ผู้อนุมัติ)</label><select class="sr-select" id="mf_director">${opts('director', val('director_name', director && director.full_name))}</select></div>
          <div class="sr-field"><label>ผู้จ่ายเงิน (ใบสำคัญ)</label><select class="sr-select" id="mf_payer">${opts('payer', val('payer_name', payer && payer.full_name))}</select></div>
          <div class="sr-field"><label>หมายเหตุ</label><input class="sr-input" id="mf_note" value="${esc(val('note', ''))}"></div>
        </div></div>
        ${type === 'free' ? `<div class="sr-section"><h4>รายการส่งหมาย (ใบสำคัญรับเงินหมายฟรี)</h4>
          <div class="sr-toolbar"><button class="sr-btn primary" type="button" id="mf_pull_free"><i class="fa-solid fa-rotate"></i> ดึงหมายฟรีที่เลือก "เบิก" (ในช่วงวันที่)</button>
            <button class="sr-btn" type="button" id="mf_add_row"><i class="fa-solid fa-plus"></i> เพิ่มแถว</button><span class="grow"></span><span class="sr-muted" id="mf_total"></span></div>
          <div class="sr-note" style="margin-top:8px">กติกา (ตาม summon-report): บ้านเลขที่ หมู่ ตำบล อำเภอ เดียวกัน = เบิกได้หมายเดียว (แถวสีแดง ห้ามบันทึก) · หมู่เดียวกันแต่คนละบ้าน = เบิก 50%</div>
          <div class="sr-scroll" style="margin-top:8px;max-height:360px"><table class="sr-table" id="mf_items"></table></div></div>` : ''}
      </div>
      <div class="sr-dialog-foot"><span class="grow"></span><button class="sr-btn" data-close>ยกเลิก</button><button class="sr-btn primary" id="mf_save"><i class="fa-solid fa-floppy-disk"></i> บันทึกรายงาน</button></div></div>`;
    document.body.appendChild(wrap); document.body.style.overflow = 'hidden';
    const close = () => { wrap.remove(); document.body.style.overflow = ''; };
    const g = (k) => wrap.querySelector('#mf_' + k);
    // v2.11.7: หมายฟรี — วันที่ใบสำคัญตามวันศุกร์สัปดาห์ที่ 3 ของรอบ (เปลี่ยนตาม "ตั้งแต่วันที่" จนกว่าผู้ใช้แก้เอง)
    if (type !== 'paid' && g('receipt_date') && g('period_start')) {
      let rdTouched = Boolean(m.receipt_date);
      g('receipt_date').addEventListener('input', () => { rdTouched = true; });
      const rdRecalc = () => { if (!rdTouched) g('receipt_date').value = L.receiptFriday(g('period_start').value, g('period_end') ? g('period_end').value : ''); hol(); };
      g('period_start').addEventListener('change', rdRecalc); if (g('period_end')) g('period_end').addEventListener('change', rdRecalc);
      const hn = document.createElement('div'); hn.className = 'sr-muted'; g('receipt_date').parentNode.appendChild(hn);
      const hol = () => { const h = L.holidayName(g('receipt_date').value); hn.innerHTML = h ? `<span style="color:#b45309">ตรงกับ${esc(h)}</span> <button type="button" class="sr-btn sm">วันทำการก่อนหน้า</button>` : ''; const bt = hn.querySelector('button'); if (bt) bt.onclick = () => { g('receipt_date').value = L.shiftWorkday(g('receipt_date').value, -1); rdTouched = true; hol(); }; };
      g('receipt_date').addEventListener('change', hol); hol();
    }
    let dup = [];
    const ITEM_COLS = [['case_no', 'หมายเลขคดี', 110], ['issue_date', 'วันที่จ่าย', 125, 'date'], ['serve_date', 'วันที่ส่ง', 125, 'date'], ['summon_type', 'หมายอะไร', 140], ['recipient_role', 'ส่งให้ใคร', 90],
      ['house_no', 'บ้านเลขที่', 70], ['moo', 'หมู่', 45], ['subdistrict', 'ตำบล', 100], ['district', 'อำเภอ', 110], ['base_rate', 'ราคาหมาย', 80, 'number']];
    function renderItems() {
      const t = g('items'); if (!t) return;
      const ev = L.evaluateFreeSummonItems(items);
      items = ev.items; dup = ev.duplicate_indices;
      const missing = (x) => ['case_no', 'serve_date', 'summon_type', 'house_no', 'subdistrict', 'district'].filter((k) => !String(x[k] == null ? '' : x[k]).trim()).length + (Number(x.base_rate) > 0 ? 0 : 1);
      t.innerHTML = `<thead><tr><th>#</th>${ITEM_COLS.map((c) => `<th>${c[1]}</th>`).join('')}<th class="num">ราคาเบิก</th><th class="ctr">แก้ไข</th><th></th></tr></thead><tbody>${items.map((it, i) => `<tr style="${ev.items[i].calc_rule === 'duplicate' ? 'background:#fef2f2' : ev.items[i].calc_rule === 'half' ? 'background:#fffbeb' : ''}">
        <td>${i + 1}${missing(it) ? ' <span class="sr-chip warn" title="ข้อมูลยังไม่ครบ">!</span>' : ''}</td>${ITEM_COLS.map((c) => `<td><input class="sr-input" style="width:${c[2]}px" data-i="${i}" data-k="${c[0]}" type="${c[3] || 'text'}" value="${esc(it[c[0]] == null ? '' : it[c[0]])}"></td>`).join('')}
        <td class="num">${L.money2(it.claim_rate)}${it.calc_rule === 'half' ? '<div class="sr-muted">50%</div>' : it.calc_rule === 'duplicate' ? '<div class="sr-chip red">ซ้ำ</div>' : ''}</td>
        <td class="ctr" style="white-space:nowrap"><button class="sr-btn sm" data-iedit="${i}" type="button" title="แก้ไขรายการนี้"><i class="fa-solid fa-pen"></i></button>${it.issued_id ? `<button class="sr-btn sm" data-irep="${it.issued_id}" type="button" title="เปิดแบบรายงานหมายของรายการนี้"><i class="fa-solid fa-file-pen"></i></button>` : ''}</td>
        <td><button class="sr-btn sm danger" data-del="${i}" type="button"><i class="fa-solid fa-xmark"></i></button></td></tr>`).join('')}</tbody>`;
      g('total').textContent = `${items.length} รายการ · รวมเบิก ${L.money2(ev.total_amount)} บาท (${L.bahtText(ev.total_amount)})`;
    }
    wrap.addEventListener('change', (e) => {
      const el = e.target; if (el.dataset.i == null) return;
      const i = Number(el.dataset.i); items[i][el.dataset.k] = el.type === 'number' ? Number(el.value) || 0 : el.value;
      if (['subdistrict', 'district', 'moo'].includes(el.dataset.k) && !items[i].base_rate_manual) items[i].base_rate = freeRateFor(items[i]) || items[i].base_rate;
      if (el.dataset.k === 'base_rate') items[i].base_rate_manual = true;
      renderItems();
    });
    wrap.addEventListener('click', async (e) => {
      if (e.target.closest('[data-close]')) return close();
      const del = e.target.closest('[data-del]'); if (del) { items.splice(Number(del.dataset.del), 1); return renderItems(); }
      if (e.target.closest('#mf_add_row')) { items.push({ case_prefix: 'คดีดำ', province: 'จ.อุดรธานี', base_rate: 0 }); return renderItems(); }
      const rep = e.target.closest('[data-irep]');
      if (rep) { openReportForm(Number(rep.dataset.irep)); return; }
      const ied = e.target.closest('[data-iedit]');
      if (ied) { if (await editMemoItem(Number(ied.dataset.iedit))) renderItems(); return; }
      if (e.target.closest('#mf_pull_free')) { pullFree(true); return; }
      if (e.target.closest('#mf_pull_paid')) {
        const from = g('period_start').value; const to = g('period_end').value;
        const list = paidItemsFor(from, to);
        g('item_count').value = list.length; g('total_amount').value = list.reduce((a, it) => a + (Number((it.report && it.report.amount) || it.price) || 0), 0);
        const rounds = Array.from(new Set(list.map((it) => it.period_start ? `${thDay(L.parseIso(it.period_start))} – ${thDay(L.parseIso(it.period_end || it.period_start))}` : 'ไม่มีรอบ')));
        const noRc = list.filter((it) => !rcptOf(it)).length;
        g('paid_info').textContent = `พบหมายเงิน ${list.length} รายการ · รอบจ่ายหมาย ${rounds.join(', ')}${noRc ? ` · ยังไม่มีเลขใบเสร็จ ${noRc} รายการ` : ''}`;
        return;
      }
      if (e.target.closest('#mf_save')) {
        if (type === 'free' && dup.length) return Swal.fire({ icon: 'error', title: 'พบรายการที่อยู่ซ้ำ', text: 'บ้านเลขที่ หมู่ ตำบล อำเภอ เดียวกัน เบิกได้เพียงหมายเดียว — ลบแถวสีแดงก่อนบันทึก' });
        const pick = (kind, id) => signers(kind).find((s) => String(s.id) === String(id)) || {};
        const off = pick('officer', g('officer').value); const dir = pick('director', g('director').value); const pay = pick('payer', g('payer').value);
        const data = {
          id: m.id || 0, report_type: type,
          round_label: g('round_label').value, doc_no: g('doc_no').value, doc_date: g('doc_date').value, receipt_date: g('receipt_date').value,
          period_start: g('period_start').value, period_end: g('period_end').value,
          reporter_name: g('reporter_name').value, reporter_position: g('reporter_position').value, reporter_address: g('reporter_address').value,
          officer_name: off.full_name || '', officer_position: off.position || '', director_name: dir.full_name || '', director_acting: dir.acting ? (dir.acting_title || 'รักษาราชการแทน') : '',
          payer_name: pay.full_name || '', payer_position: pay.position || '', note: g('note').value,
        };
        if (type === 'paid') { data.item_count = g('item_count').value; data.total_amount = g('total_amount').value; data.amount_text = L.bahtText(Number(data.total_amount) || 0); }
        else { data.items = items; data.amount_text = L.bahtText(L.evaluateFreeSummonItems(items).total_amount); }
        try { const r = await api('sr_memo_save', data); close(); toast('success', r.message); R.memosAt = 0; if (R.sub !== 'flow') { R.sub = 'memos'; R.memoTab = type === 'paid' ? 'paid' : 'free'; } renderSub(); } catch (er) {
          if (er.data && er.data.duplicate_indices) { dup = er.data.duplicate_indices; renderItems(); }
          fail(er);
        }
      }
    });
    /** ดึงหมายฟรีที่เลือกเบิกในช่วงวันที่ (เพิ่มเฉพาะที่ยังไม่มีในตาราง) */
    function pullFree(notify) {
      const list = claimableFree(g('period_start').value, g('period_end').value);
      const have = new Set(items.map((x) => x.issued_id).filter(Boolean));
      const add = list.filter((it) => !have.has(it.id));
      add.forEach((it) => items.push(freeMemoItemOf(it)));
      renderItems();
      if (notify) toast(add.length ? 'success' : 'info', add.length ? `เพิ่ม ${add.length} รายการ` : (list.length ? 'มีครบทุกรายการแล้ว' : 'ไม่พบหมายฟรีที่เลือก "เบิก" ในช่วงวันที่นี้'));
      return add.length;
    }
    /** แก้ไขรายการในใบสำคัญ (ข้อมูลครบทุกช่อง + การเบิก) */
    async function editMemoItem(i) {
      const x = items[i]; if (!x) return false;
      const src = x.issued_id ? R.issued.find((y) => y.id === x.issued_id) : null;
      const F = [['case_no', 'หมายเลขคดี'], ['issue_date', 'วันที่จ่ายหมาย', 'date'], ['serve_date', 'วันที่ส่งหมาย', 'date'], ['summon_type', 'หมายอะไร'], ['recipient', 'ชื่อผู้รับ'], ['recipient_role', 'ส่งให้ใคร (ฐานะ)'],
        ['house_no', 'บ้านเลขที่'], ['moo', 'หมู่ที่'], ['subdistrict', 'ตำบล'], ['district', 'อำเภอ'], ['base_rate', 'ราคาหมาย (บาท)', 'number']];
      const mode = x.claim_mode || 'full';
      const out = await Swal.fire({
        title: `แก้ไขรายการที่ ${i + 1}`, width: 760, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก',
        html: `<div class="sr-grid sr-g2" style="text-align:left">${F.map(([k, l, t]) => `<div class="sr-field"><label>${l}</label><input class="sr-input" id="mi_${k}" type="${t || 'text'}" value="${esc(x[k] == null ? '' : x[k])}"></div>`).join('')}
          <div class="sr-field sr-span2"><label>การเบิก</label><div class="sr-radio">${[['full', 'เบิกเต็ม'], ['half', 'เบิกครึ่ง'], ['none', 'ไม่เบิก (เอาออกจากใบสำคัญ)']].map(([v, l]) => `<label><input type="radio" name="mi_claim" value="${v}" ${mode === v ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
          ${src ? '<div class="sr-muted sr-span2">การเบิกจะปรับที่หน้ารายงานหมายด้วย (ตามกฎบ้าน/หมู่บ้านเดียวกัน)</div>' : ''}</div>`,
        preConfirm: () => {
          const v = Object.fromEntries(F.map(([k, , t]) => { const el = document.getElementById('mi_' + k); return [k, t === 'number' ? Number(el.value) || 0 : el.value.trim()]; }));
          v.claim_mode = (document.querySelector('input[name="mi_claim"]:checked') || {}).value || 'full';
          return v;
        },
      });
      if (!out.isConfirmed) return false;
      const v = out.value;
      if (Number(v.base_rate) !== Number(x.base_rate)) x.base_rate_manual = true;
      Object.assign(x, v);
      if (src && v.claim_mode !== (claimChoice(src).mode || 'full')) {
        try { await setFreeClaim(src, v.claim_mode); } catch (er) { fail(er); }
      }
      if (v.claim_mode === 'none') { items.splice(i, 1); }
      // ปรับผลการเบิก (เต็ม/ครึ่ง) ของทุกแถวตามกฎล่าสุด
      items.forEach((y) => { const s0 = y.issued_id && R.issued.find((z) => z.id === y.issued_id); if (s0) { const p = claimPlan(claimScope(s0)).get(s0.id) || {}; y.claim_mode = claimChoice(s0).mode || y.claim_mode; y.claim_eff = p.eff || y.claim_eff; } });
      return true;
    }
    ['period_start', 'period_end'].forEach((k) => { const el = g(k); if (el) el.addEventListener('change', () => { if (type === 'free') pullFree(false); }); });
    // สร้างใบสำคัญหมายฟรีใหม่ → แสดงรายการหมายฟรีที่เลือก "เบิก" ให้ทันที
    if (type === 'free' && !m.id && !items.length) {
      const n = pullFree(false);
      const info = g('total');
      if (info && n) info.insertAdjacentHTML('beforebegin', `<span class="sr-chip ok" style="margin-right:8px">ดึงหมายฟรีที่เลือกเบิกมาให้ ${n} รายการ</span>`);
    }
    renderItems();
  }

  // ---------------- 3) อัตราค่านำหมาย ----------------
  function renderRates(body) {
    const s = settings(); const admin = isAdmin();
    const heads = R.rateType === 'paid' ? [s.paid_header] : [s.free_header_1, s.free_header_2, s.free_header_3];
    body.innerHTML = `<div class="sr-card"><div class="sr-toolbar">
        <div class="sr-radio"><label><input type="radio" name="sr_rt" value="free" ${R.rateType === 'free' ? 'checked' : ''}> อัตราหมายฟรี (หมายศาล)</label><label><input type="radio" name="sr_rt" value="paid" ${R.rateType === 'paid' ? 'checked' : ''}> อัตราหมายเงิน</label></div>
        <input class="sr-input" id="srRateQ" placeholder="ค้นหาอำเภอ/ตำบล" value="${esc(R.rateQ)}" style="width:220px">
        <span class="grow"></span>
        ${admin ? '<button class="sr-btn" id="srRateAdd"><i class="fa-solid fa-plus"></i> เพิ่มอัตรา</button><button class="sr-btn" id="srRateImport"><i class="fa-solid fa-file-import"></i> นำเข้า Excel/PDF</button><button class="sr-btn" id="srRateMeta"><i class="fa-solid fa-heading"></i> หัวประกาศ/หมายเหตุ</button>' : ''}
        <button class="sr-btn" id="srRateXlsx"><i class="fa-solid fa-file-excel"></i> ส่งออก Excel</button>
        <button class="sr-btn" id="srRatePdf"><i class="fa-solid fa-file-pdf"></i> PDF</button></div>
      <div style="margin-top:12px">${heads.filter(Boolean).map((h) => `<div style="text-align:center;font-weight:600;color:var(--c-primary)">${esc(h)}</div>`).join('')}</div>
      <div class="sr-scroll" style="margin-top:10px"><table class="sr-table"><thead><tr><th>อำเภอ</th><th>ตำบล</th><th>หมายเหตุ/ข้อยกเว้น</th><th class="num">ค่าหมาย (บาท)</th>${admin ? '<th class="ctr">จัดการ</th>' : ''}</tr></thead><tbody id="srRateRows"></tbody></table></div>
      <p class="sr-muted" style="white-space:pre-line;margin-top:10px">${esc(R.rateType === 'paid' ? s.paid_notes : s.free_notes)}</p></div>`;
    const fill = () => {
      const q = R.rateQ.trim();
      const list = (R.boot.rates || []).filter((r) => r.rate_type === R.rateType && (!q || (r.district + r.subdistrict + r.exception_note).includes(q)));
      let last = '';
      $('#srRateRows').innerHTML = list.map((r) => {
        const d = L.cleanDistrict(r.district); const grp = d !== last ? (last = d, true) : false;
        return `<tr><td>${grp ? `<b>อำเภอ${esc(d)}</b>` : ''}</td><td>ตำบล${esc(r.subdistrict)}</td><td>${esc(r.exception_note)}</td><td class="num">${L.money2(r.rate_amount)}</td>
          ${admin ? `<td class="ctr"><button class="sr-btn sm" data-redit="${r.id}"><i class="fa-solid fa-pen"></i></button><button class="sr-btn sm danger" data-rdel="${r.id}"><i class="fa-solid fa-trash"></i></button></td>` : ''}</tr>`;
      }).join('') || '<tr><td colspan="5"><div class="sr-empty">ไม่พบรายการ</div></td></tr>';
    };
    fill();
    body.querySelectorAll('input[name="sr_rt"]').forEach((r) => { r.onchange = () => { R.rateType = r.value; renderRates(body); }; });
    $('#srRateQ').oninput = (e) => { R.rateQ = e.target.value; fill(); };
    $('#srRateXlsx').onclick = async () => downloadBlob(await E.ratesWorkbook(R.boot.rates, settings(), 'all').toBlob(), 'อัตราค่านำหมาย_ศาลจังหวัดอุดรธานี.xlsx');
    $('#srRatePdf').onclick = () => openPdf(E.ratesPrintHtml(R.boot.rates, settings(), R.rateType, baseUrl()), 'อัตราค่านำหมาย');
    if (!admin) return;
    const reload = async () => { await ensureBoot(true); renderRates(body); };
    const editRate = async (r) => {
      r = r || { rate_type: R.rateType };
      const out = await Swal.fire({
        title: r.id ? 'แก้ไขอัตรา' : 'เพิ่มอัตรา', showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก',
        html: `<div class="sr-grid sr-g2" style="text-align:left">
          <div class="sr-field"><label>ประเภท</label><select class="sr-select" id="re_t"><option value="free" ${r.rate_type === 'free' ? 'selected' : ''}>หมายฟรี</option><option value="paid" ${r.rate_type === 'paid' ? 'selected' : ''}>หมายเงิน</option></select></div>
          <div class="sr-field"><label>ค่าหมาย (บาท)</label><input class="sr-input" id="re_a" type="number" value="${esc(r.rate_amount || '')}"></div>
          <div class="sr-field"><label>อำเภอ</label><input class="sr-input" id="re_d" value="${esc(r.district || '')}"></div>
          <div class="sr-field"><label>ตำบล</label><input class="sr-input" id="re_s" value="${esc(r.subdistrict || '')}"></div>
          <div class="sr-field sr-span2"><label>หมายเหตุ/ข้อยกเว้น (เช่น ยกเว้นหมู่ 18)</label><input class="sr-input" id="re_n" value="${esc(r.exception_note || '')}"></div></div>`,
        preConfirm: () => ({ id: r.id || 0, rate_type: $('#re_t').value, rate_amount: $('#re_a').value, district: $('#re_d').value, subdistrict: $('#re_s').value, exception_note: $('#re_n').value }),
      });
      if (out.isConfirmed) { try { await api('sr_rate_save', out.value); await reload(); toast('success', 'บันทึกแล้ว'); } catch (e) { fail(e); } }
    };
    $('#srRateAdd').onclick = () => editRate(null);
    $('#srRateRows').onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.redit) editRate(R.boot.rates.find((x) => String(x.id) === b.dataset.redit));
      if (b.dataset.rdel) {
        const ok = await Swal.fire({ icon: 'warning', title: 'ลบอัตรานี้?', showCancelButton: true, confirmButtonText: 'ลบ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#b91c1c' });
        if (ok.isConfirmed) { try { await api('sr_rate_delete', { id: b.dataset.rdel }); await reload(); } catch (er) { fail(er); } }
      }
    };
    $('#srRateMeta').onclick = async () => {
      const keys = [['paid_header', 'หัวประกาศ หมายเงิน'], ['paid_notes', 'หมายเหตุ หมายเงิน'], ['free_header_1', 'หัวประกาศ หมายฟรี บรรทัด 1'], ['free_header_2', 'บรรทัด 2'], ['free_header_3', 'บรรทัด 3'], ['free_notes', 'หมายเหตุ หมายฟรี']];
      const out = await Swal.fire({
        title: 'หัวประกาศและหมายเหตุ', width: 800, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก',
        html: `<div style="text-align:left">${keys.map(([k, l]) => `<div class="sr-field" style="margin-bottom:8px"><label>${l}</label><textarea class="sr-textarea" style="width:100%" rows="${/notes/.test(k) ? 4 : 2}" id="mt_${k}">${esc(settings()[k] || '')}</textarea></div>`).join('')}</div>`,
        preConfirm: () => Object.fromEntries(keys.map(([k]) => [k, $('#mt_' + k).value])),
      });
      if (out.isConfirmed) { try { await api('sr_settings_save', { values: out.value }); await reload(); } catch (e) { fail(e); } }
    };
    $('#srRateImport').onclick = async () => {
      const [file] = await pickFiles('.xlsx,.xls,.pdf', false);
      if (!file) return;
      busy('กำลังอ่านไฟล์อัตรา...');
      try {
        let parsed;
        if (/\.pdf$/i.test(file.name)) {
          if (!window.pdfjsLib) throw new Error('ไม่พบไลบรารี PDF.js');
          const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
          const lines = [];
          for (let p = 1; p <= pdf.numPages; p++) {
            const tc = await (await pdf.getPage(p)).getTextContent();
            const byY = new Map();
            tc.items.forEach((t) => { const y = Math.round(t.transform[5]); byY.set(y, (byY.get(y) || []).concat({ x: t.transform[4], s: t.str })); });
            Array.from(byY.keys()).sort((a, b) => b - a).forEach((y) => lines.push(byY.get(y).sort((a, b) => a.x - b.x).map((t) => t.s).join(' ')));
          }
          const list = L.parseRatePdfLines(lines);
          parsed = { paid: [], free: [], meta: {} };
          done();
          const t = await Swal.fire({ title: `พบ ${list.length} รายการ — เป็นอัตราประเภทใด?`, input: 'radio', inputOptions: { free: 'หมายฟรี', paid: 'หมายเงิน' }, inputValue: R.rateType, showCancelButton: true, confirmButtonText: 'ต่อไป', cancelButtonText: 'ยกเลิก' });
          if (!t.isConfirmed) return;
          parsed[t.value] = list;
        } else {
          parsed = L.parseRatesWorkbook(await readWorkbook(file));
          done();
        }
        const ok = await Swal.fire({ icon: 'question', title: 'ยืนยันการนำเข้าอัตรา', html: `หมายเงิน ${parsed.paid.length} รายการ · หมายฟรี ${parsed.free.length} รายการ<br><span class="sr-muted">ประเภทที่มีข้อมูลในไฟล์จะถูกแทนที่ทั้งชุด</span>`, showCancelButton: true, confirmButtonText: 'นำเข้า', cancelButtonText: 'ยกเลิก' });
        if (!ok.isConfirmed) return;
        const r = await api('sr_rates_import', Object.assign({ mode: 'replace' }, parsed));
        await reload(); toast('success', r.message);
      } catch (e) { done(); fail(e); }
    };
  }

  // ---------------- 4) ผู้ลงนามและตั้งค่า ----------------
  const KIND_LABEL = { inspector: 'ผู้ตรวจ (แบบรายงานผลหมาย)', payer: 'ผู้จ่ายเงิน', director: 'ผู้อำนวยการ (ผู้อนุมัติ — บันทึกข้อความ)', officer: 'เจ้าหน้าที่เสนอ (เรียน ผอ. — บันทึกข้อความ)' };
  async function signerDialog(sg) {
    const kind = sg.kind; const admin = isAdmin();
    const out = await Swal.fire({
      title: (sg.id ? 'แก้ไข' : 'เพิ่ม') + KIND_LABEL[kind], width: 640, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก',
      html: `<div class="sr-grid sr-g2" style="text-align:left">
        <div class="sr-field sr-span2"><label>ชื่อ-สกุล (รวมคำนำหน้า)</label><input class="sr-input" id="sg_n" value="${esc(sg.full_name || '')}" placeholder="เช่น นายณัฐพงศ์  กุบแก้ว"></div>
        <div class="sr-field sr-span2"><label>ตำแหน่ง</label><input class="sr-input" id="sg_p" value="${esc(sg.position || '')}"></div>
        <div class="sr-field"><label><input type="checkbox" id="sg_a" ${sg.acting ? 'checked' : ''}> ${kind === 'director' ? 'รักษาราชการแทน' : 'ปฏิบัติราชการแทน'}</label></div>
        <div class="sr-field"><label>ข้อความต่อท้าย (เช่น ผู้อำนวยการสำนักอำนวยการประจำศาล...)</label><input class="sr-input" id="sg_t" value="${esc(sg.acting_title || (kind === 'inspector' ? settings().director_title || '' : ''))}"></div>
        ${admin ? `<div class="sr-field sr-span2"><label><input type="checkbox" id="sg_d" ${sg.is_default ? 'checked' : ''}> ตั้งเป็นค่าเริ่มต้นของทุกคน</label></div>` : ''}</div>`,
      preConfirm: () => {
        const v = { id: sg.id || 0, kind, full_name: $('#sg_n').value.trim(), position: $('#sg_p').value.trim(), acting: $('#sg_a').checked, acting_title: $('#sg_t').value.trim(), is_default: admin ? $('#sg_d').checked : !!sg.is_default };
        if (!v.full_name) { Swal.showValidationMessage('กรุณากรอกชื่อ-สกุล'); return false; }
        return v;
      },
    });
    if (!out.isConfirmed) return null;
    try { const r = await api('sr_signer_save', out.value); toast('success', r.message); return r.id; } catch (e) { fail(e); return null; }
  }
  function renderSettings(body) {
    const admin = isAdmin(); const s = settings(); const prof = profile();
    const block = (kind) => `<div class="sr-card"><div class="sr-toolbar"><h3 style="margin:0">${KIND_LABEL[kind]}</h3><span class="grow"></span>
        ${(kind === 'inspector' || kind === 'payer' || admin) ? `<button class="sr-btn sm primary" data-sadd="${kind}"><i class="fa-solid fa-plus"></i> เพิ่ม</button>` : ''}</div>
      <table class="sr-table" style="margin-top:8px"><thead><tr><th>ชื่อ-สกุล</th><th>ตำแหน่ง</th><th>ข้อความต่อท้าย</th><th></th><th class="ctr">จัดการ</th></tr></thead><tbody>
      ${signers(kind).map((sg) => `<tr><td>${esc(sg.full_name)}</td><td>${esc(sg.position)}</td><td>${sg.acting ? esc(kind === 'director' ? (sg.acting_title || 'รักษาราชการแทน') : 'ปฏิบัติราชการแทน ' + (sg.acting_title || '')) : '-'}</td><td>${sg.is_default ? '<span class="sr-chip ok">ค่าเริ่มต้น</span>' : ''}</td>
        <td class="ctr">${(admin || sg.created_by === myUser()) ? `<button class="sr-btn sm" data-sedit="${sg.id}"><i class="fa-solid fa-pen"></i></button><button class="sr-btn sm danger" data-sdel="${sg.id}"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="sr-muted">ยังไม่มีรายชื่อ</td></tr>'}
      </tbody></table></div>`;
    body.innerHTML = `
      <div class="sr-card"><h3>ข้อมูลของฉัน (ผู้ส่งหมาย / ผู้รายงานในแบบรายงาน)</h3>
        <div class="sr-muted" style="margin-bottom:8px">บันทึกลงบัญชีผู้ใช้ @${esc(myUser())} — ใช้ทุกเครื่อง และใช้จับคู่ชื่อผู้ส่งในตารางโซนจ่ายหมาย</div>
        <div class="sr-grid sr-g4">
        <div class="sr-field"><label>คำนำหน้า</label><input class="sr-input" id="pf_title" list="pf_titles" value="${esc(meInfo().title)}"><datalist id="pf_titles"><option value="นาย"><option value="นาง"><option value="นางสาว"><option value="ว่าที่ร้อยตรี"></datalist></div>
        <div class="sr-field"><label>ชื่อ <span class="req">*</span></label><input class="sr-input" id="pf_first" value="${esc(meInfo().first || '')}"></div>
        <div class="sr-field"><label>นามสกุล <span class="req">*</span></label><input class="sr-input" id="pf_last" value="${esc(meInfo().last || '')}"></div>
        <div class="sr-field"><label>ตำแหน่ง</label><input class="sr-input" id="pf_position" value="${esc(meInfo().position || prof.position || '')}" placeholder="เช่น เจ้าพนักงานศาลยุติธรรมปฏิบัติงาน"></div>
        <div class="sr-field"><button class="sr-btn primary" id="pf_save"><i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลของฉัน</button></div></div></div>
      ${['inspector', 'payer', 'director', 'officer'].map(block).join('')}
      <div class="sr-card"><div class="sr-toolbar"><h3 style="margin:0">คำสั่งศาลแต่งตั้งเจ้าพนักงาน (ใช้ในบันทึกข้อความ)</h3><span class="grow"></span>${admin ? '<button class="sr-btn sm primary" id="srOrderAdd"><i class="fa-solid fa-plus"></i> เพิ่มคำสั่งฉบับใหม่</button>' : ''}</div>
        <table class="sr-table" style="margin-top:8px"><thead><tr><th>คำสั่ง</th><th>หมายเหตุ</th><th></th></tr></thead><tbody>${(R.boot.orders || []).map((o, i) => `<tr><td>${esc(o.order_text)} ${i === 0 ? '<span class="sr-chip ok">ฉบับล่าสุด</span>' : ''}</td><td class="sr-muted">${esc(o.note)}</td><td class="ctr">${admin ? `<button class="sr-btn sm danger" data-odel="${o.id}"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <div class="sr-card"><h3>การตั้งค่าเอกสาร</h3><div class="sr-grid sr-g3">
        <div class="sr-field"><label>ตัวเลขในไฟล์ Word</label><select class="sr-select" id="st_doc_digits" ${admin ? '' : 'disabled'}><option value="thai" ${s.doc_digits !== 'arabic' ? 'selected' : ''}>เลขไทย (๑๒๓) ตามแบบฟอร์มศาล</option><option value="arabic" ${s.doc_digits === 'arabic' ? 'selected' : ''}>เลขอารบิก (123)</option></select></div>
        <div class="sr-field"><label>ที่อยู่ผู้รับเงิน (ใบสำคัญรับเงิน)</label><input class="sr-input" id="st_reporter_address" value="${esc(s.reporter_address || '')}" ${admin ? '' : 'readonly'}></div>
        <div class="sr-field"><label>ตำแหน่ง ผอ. (ข้อความใต้ผู้ตรวจ)</label><input class="sr-input" id="st_director_title" value="${esc(s.director_title || '')}" ${admin ? '' : 'readonly'}></div>
        ${['free', 'paid'].map((t) => `<div class="sr-field"><label>ผู้จ่ายเงินตั้งต้น — ${t === 'paid' ? 'หมายเงิน' : 'หมายฟรี'}</label><select class="sr-select" id="st_payer_${t}" ${admin ? '' : 'disabled'}>${signers('payer').map((p) => `<option value="${esc(p.full_name)}" ${nameKey(p.full_name) === nameKey(defaultPayer(t) && defaultPayer(t).full_name) ? 'selected' : ''}>${esc(p.full_name)}${p.position ? ' · ' + esc(p.position) : ' · (ยังไม่ระบุตำแหน่ง)'}</option>`).join('')}</select></div>`).join('')}
        ${admin ? '<div class="sr-field"><button class="sr-btn primary" id="st_save"><i class="fa-solid fa-floppy-disk"></i> บันทึกการตั้งค่า</button></div>' : ''}</div></div>`;
    const reload = async () => { await ensureBoot(true); renderSettings(body); };

    $('#pf_save').onclick = async () => {
      const v = { title: $('#pf_title').value.trim(), firstName: $('#pf_first').value.trim(), lastName: $('#pf_last').value.trim(), position: $('#pf_position').value.trim() };
      if (!v.firstName || !v.lastName) return fail(new Error('กรุณากรอกชื่อและนามสกุล'));
      try {
        busy('กำลังบันทึก...');
        const out = await SLTS.api('save_user', { username: myUser(), ...v });
        const st = appState();
        if (st && st.currentUser && out.user) { Object.assign(st.currentUser, out.user); try { localStorage.setItem('slts_current_user', JSON.stringify(st.currentUser)); } catch (_) {} }
        LS.set(profileKey(), Object.assign(profile(), { position: v.position }));
        await reload(); done(); toast('success', 'บันทึกข้อมูลของฉันแล้ว');
      } catch (er) { done(); fail(er); }
    };
    body.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.sadd) { if (await signerDialog({ kind: b.dataset.sadd })) await reload(); }
        else if (b.dataset.sedit) { const sg = R.boot.signers.find((x) => String(x.id) === b.dataset.sedit); if (await signerDialog(sg)) await reload(); }
        else if (b.dataset.sdel) {
          const ok = await Swal.fire({ icon: 'warning', title: 'ลบรายชื่อนี้?', showCancelButton: true, confirmButtonText: 'ลบ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#b91c1c' });
          if (ok.isConfirmed) { await api('sr_signer_delete', { id: b.dataset.sdel }); await reload(); }
        } else if (b.dataset.odel) {
          const ok = await Swal.fire({ icon: 'warning', title: 'ลบคำสั่งนี้?', showCancelButton: true, confirmButtonText: 'ลบ', cancelButtonText: 'ยกเลิก' });
          if (ok.isConfirmed) { await api('sr_order_delete', { id: b.dataset.odel }); await reload(); }
        } else if (b.id === 'srOrderAdd') {
          const out = await Swal.fire({
            title: 'เพิ่มคำสั่งศาลฉบับใหม่', width: 700, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก',
            html: `<div style="text-align:left"><div class="sr-field"><label>ข้อความคำสั่ง (ใช้ในย่อหน้า "ตาม...")</label><textarea class="sr-textarea" style="width:100%" rows="2" id="od_t" placeholder="คำสั่งศาลจังหวัดอุดรธานี ที่ .../2569 ลงวันที่ ..."></textarea></div>
              <div class="sr-grid sr-g2" style="margin-top:8px"><div class="sr-field"><label>เลขที่คำสั่ง</label><input class="sr-input" id="od_n"></div><div class="sr-field"><label>ลงวันที่</label><input class="sr-input" id="od_d"></div></div>
              <div class="sr-field" style="margin-top:8px"><label>หมายเหตุ</label><input class="sr-input" style="width:100%" id="od_note"></div></div>`,
            preConfirm: () => ({ order_text: $('#od_t').value, order_no: $('#od_n').value, order_date: $('#od_d').value, note: $('#od_note').value }),
          });
          if (out.isConfirmed) { await api('sr_order_save', out.value); await reload(); }
        } else if (b.id === 'st_save') {
          await api('sr_settings_save', { values: { doc_digits: $('#st_doc_digits').value, reporter_address: $('#st_reporter_address').value, director_title: $('#st_director_title').value, payer_free_name: ($('#st_payer_free') || {}).value || '', payer_paid_name: ($('#st_payer_paid') || {}).value || '' } });
          await reload(); toast('success', 'บันทึกการตั้งค่าแล้ว');
        }
      } catch (er) { fail(er); }
    };
  }

  // ------------------------------------------------------------------
  // แท็บ "รายการส่งหมายรอบนี้": ภาพที่อัปโหลดจากมือถือในรอบนี้ + ปุ่มรายงานหมาย
  // ------------------------------------------------------------------
  const UP = { range: LS.get('sr_upload_range', 'round'), from: '', to: '' };
  function roundStart() {
    if (UP.range === 'today') { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
    if (UP.range === '3d' || UP.range === '7d') { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() - (UP.range === '3d' ? 2 : 6) * 864e5; }
    if (UP.range === 'custom') return UP.from ? new Date(UP.from + 'T00:00:00').getTime() : 0;
    // รอบนี้: เริ่มรอบเส้นทางปัจจุบัน (ถ้ามี) ไม่เช่นนั้นตั้งแต่เริ่มวันนี้
    let t = 0;
    try { if (typeof window.getRouteStartTime === 'function') t = window.getRouteStartTime(); else if (typeof getRouteStartTime === 'function') t = getRouteStartTime(); } catch (_) {}
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return t > 0 ? Math.min(t - 15 * 60000, today.getTime()) : today.getTime();
  }
  function roundUploads() {
    const me = myUser(); const from = roundStart();
    const to = UP.range === 'custom' && UP.to ? new Date(UP.to + 'T23:59:59').getTime() : Infinity;
    const seen = new Set();
    return allPhotos()
      .filter((p) => (!me || p.uploader === me) && p.time >= from && p.time <= to)
      .filter((p) => (seen.has(p.id) ? false : seen.add(p.id)))
      .sort((a, b) => b.time - a.time);
  }
  function ensureUploadsCard() {
    const pane = document.getElementById('tabContentRouteBatch');
    if (!pane || document.getElementById('srUploadsCard')) return;
    const card = document.createElement('div');
    card.id = 'srUploadsCard';
    card.className = 'bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6 sr-wrap';
    card.innerHTML = `<div class="sr-toolbar" style="border-bottom:1px solid var(--c-line);padding-bottom:12px">
        <div><div class="sr-kicker">ภาพจากมือถือ (ถ่ายภาพ / อัปโหลด)</div><h3 style="margin:2px 0 0;color:var(--c-primary);font-size:17px;font-weight:700">ภาพส่งหมายที่อัปโหลดเข้าระบบในรอบนี้ <span class="sr-chip" id="srUpCount">0</span></h3>
          <div class="sr-muted">ดาวน์โหลดภาพได้ทันที และกด "รายงานหมาย" เพื่อกรอกแบบรายงานผลหมาย (อ้างอิงบัญชีจ่ายหมายที่นำเข้า)</div></div>
        <span class="grow"></span>
        <select class="sr-select" id="srUpRange"><option value="round">รอบนี้ (ตั้งแต่เริ่มรอบเส้นทาง/วันนี้)</option><option value="today">วันนี้</option><option value="3d">3 วันล่าสุด</option><option value="7d">7 วันล่าสุด</option><option value="custom">กำหนดช่วงวันที่</option></select>
        <input type="date" class="sr-input" id="srUpFrom" style="display:none"><input type="date" class="sr-input" id="srUpTo" style="display:none">
        <button class="sr-btn" id="srUpRefresh"><i class="fa-solid fa-rotate-right"></i> รีเฟรช</button>
        <button class="sr-btn primary" id="srUpZip"><i class="fa-solid fa-file-zipper"></i> ดาวน์โหลดภาพทั้งหมด (.zip)</button>
        <button class="sr-btn" id="srUpImport"><i class="fa-solid fa-file-excel"></i> นำเข้าบัญชีจ่ายหมาย</button></div>
      <div class="sr-scroll" style="margin-top:12px;max-height:520px"><table class="sr-table"><thead><tr><th>#</th><th>เลขคดี</th><th>สถานที่ส่งหมาย</th><th>วันที่/เวลา</th><th>ภาพ</th><th>บัญชีจ่ายหมาย</th><th class="ctr">ดาวน์โหลด</th><th class="ctr">รายงาน</th></tr></thead><tbody id="srUpRows"></tbody></table></div>`;
    const batchCard = pane.querySelector('#routeBatchTableBody') ? pane.querySelector('#routeBatchTableBody').closest('.bg-white') : null;
    if (batchCard && batchCard.parentNode === pane) batchCard.after(card); else pane.appendChild(card);
    const sel = card.querySelector('#srUpRange'); sel.value = UP.range;
    const syncDates = () => { const c = UP.range === 'custom'; card.querySelector('#srUpFrom').style.display = c ? '' : 'none'; card.querySelector('#srUpTo').style.display = c ? '' : 'none'; };
    syncDates();
    sel.onchange = () => { UP.range = sel.value; LS.set('sr_upload_range', UP.range); syncDates(); refreshUploadsCard(); };
    card.querySelector('#srUpFrom').onchange = (e) => { UP.from = e.target.value; refreshUploadsCard(); };
    card.querySelector('#srUpTo').onchange = (e) => { UP.to = e.target.value; refreshUploadsCard(); };
    card.querySelector('#srUpRefresh').onclick = async () => { try { if (typeof window.loadGoogleSheetData === 'function') await window.loadGoogleSheetData(true); } catch (_) {} if (R.boot) await loadIssued().catch(() => {}); refreshUploadsCard(); };
    card.querySelector('#srUpZip').onclick = zipUploads;
    card.querySelector('#srUpImport').onclick = async () => { await ensureBoot().catch(fail); await importExcelFlow(); refreshUploadsCard(); };
    card.querySelector('#srUpRows').onclick = (e) => {
      const b = e.target.closest('[data-up-dl],[data-up-rep],[data-view]'); if (!b) return;
      if (b.dataset.view) return viewPhoto(b.dataset.view);
      const p = roundUploads().find((x) => x.id === (b.dataset.upDl || b.dataset.upRep));
      if (!p) return;
      if (b.dataset.upDl) return downloadPhoto(p);
      reportFromPhoto(p);
    };
  }
  function refreshUploadsCard() {
    if (!isPc() || !currentUser()) { const c = document.getElementById('srUploadsCard'); if (c) c.style.display = 'none'; return; }
    ensureUploadsCard();
    const card = document.getElementById('srUploadsCard'); if (!card) return;
    card.style.display = '';
    const list = roundUploads();
    card.querySelector('#srUpCount').textContent = `${list.length} ภาพ`;
    card.querySelector('#srUpZip').disabled = !list.length;
    const rowsHtml = list.map((p, i) => {
      const m = R.loadedIssued ? issuedForPhoto(p) : [];
      const st = !R.loadedIssued ? '<span class="sr-muted">—</span>' : m.length
        ? m.map((it) => `<div><span class="sr-chip ${it.report_status !== 'none' ? 'ok' : ''}">${esc(it.kind === 'T' ? it.t_no : it.black_no)}</span> <span class="sr-muted">${esc(String(it.recipient).slice(0, 28))}</span>${it.report_status !== 'none' ? ' <span class="sr-muted">(รายงานแล้ว)</span>' : ''}</div>`).join('')
        : '<span class="sr-chip warn">ไม่พบในบัญชีจ่ายหมาย</span>';
      return `<tr><td>${i + 1}</td><td><b>${esc(p.caseNo)}</b></td><td>${esc(p.loc)}</td><td style="white-space:nowrap">${esc(p.at)}</td>
        <td><img class="sr-thumb" src="${esc(p.thumb)}" data-view="${esc(p.id)}" referrerpolicy="no-referrer" loading="lazy" alt=""></td><td>${st}</td>
        <td class="ctr"><button class="sr-btn sm" data-up-dl="${esc(p.id)}"><i class="fa-solid fa-download"></i> ดาวน์โหลด</button></td>
        <td class="ctr"><button class="sr-btn sm primary" data-up-rep="${esc(p.id)}"><i class="fa-solid fa-file-pen"></i> รายงานหมาย</button></td></tr>`;
    }).join('') || `<tr><td colspan="8"><div class="sr-empty">ยังไม่มีภาพที่อัปโหลดจากมือถือในช่วงเวลานี้</div></td></tr>`;
    // เขียน DOM ใหม่เฉพาะเมื่อข้อมูลเปลี่ยน (รีเฟรชทุก 15 วินาที ไม่ให้ภาพโหลดซ้ำ/กระพริบ)
    const rowsEl = card.querySelector('#srUpRows');
    if (rowsEl.__html !== rowsHtml) { rowsEl.innerHTML = rowsHtml; rowsEl.__html = rowsHtml; }
  }
  const photoFileName = (p, i) => `${i != null ? String(i + 1).padStart(2, '0') + '_' : ''}${(p.caseNo || 'summons').replace(/[\\/:*?"<>|]/g, '-')}_${(p.at || '').replace(/[^0-9]/g, '').slice(0, 14)}.jpg`;
  async function downloadPhoto(p) {
    if (p && p.noPhoto) return toast('info', 'รายการนี้ไม่มีภาพถ่าย (เซ็นรับหมาย)');
    try {
      busy('กำลังดาวน์โหลดภาพ...');
      const img = await photoBytes(p.id);
      done(); downloadBlob(new Blob([img.bytes], { type: img.ext === 'png' ? 'image/png' : 'image/jpeg' }), photoFileName(p));
    } catch (e) {
      done();
      if (typeof window.downloadSingleImageFile === 'function') window.downloadSingleImageFile(p.url, photoFileName(p)); else fail(e);
    }
  }
  async function zipUploads() { return zipPhotos(roundUploads(), `ภาพส่งหมาย_${L.todayIso()}`); }
  async function zipPhotos(list, baseName) {
    if (!list.length) return;
    busy(`กำลังรวมภาพ ${list.length} ภาพ...`);
    try {
      const zip = new window.JSZip(); let n = 0;
      for (let i = 0; i < list.length; i++) {
        if (list[i].noPhoto) continue;
        try { const img = await photoBytes(list[i].id); zip.file(photoFileName(list[i], i), img.bytes); n++; } catch (er) { console.warn('[report] photo skip', er); }
        Swal.update({ title: `กำลังรวมภาพ (${i + 1}/${list.length})...` }); Swal.showLoading();
      }
      const out = await zip.generateAsync({ type: 'blob' });
      done(); downloadBlob(out, `${String(baseName).replace(/[\\/:*?"<>|]+/g, '-')}.zip`);
      if (n < list.length) toast('warning', `ดาวน์โหลดได้ ${n}/${list.length} ภาพ`);
    } catch (e) { done(); fail(e); }
  }
  /** ปุ่ม "รายงานหมาย" จากภาพ: หาหมายในบัญชีจ่ายหมาย (ต้องนำเข้า Excel ก่อน) แล้วเปิดแบบฟอร์ม */
  async function reportFromPhoto(p) {
    try { await ensureBoot(); if (!R.loadedIssued) await loadIssued(); } catch (e) { return fail(e); }
    if (!R.issued.length) {
      const ok = await Swal.fire({ icon: 'info', title: 'ต้องนำเข้าบัญชีจ่ายหมายก่อน', html: 'การรายงานหมายต้องใช้ข้อมูลจากไฟล์ Excel <b>"บัญชีจ่ายหมาย พนักงานศาลนี้ส่ง"</b> เป็นแบบ (เลขคดี โจทก์ จำเลย ราคาหมาย ฯลฯ)', showCancelButton: true, confirmButtonText: 'นำเข้าไฟล์ Excel', cancelButtonText: 'ยกเลิก' });
      if (ok.isConfirmed) { await importExcelFlow(); refreshUploadsCard(); }
      return;
    }
    const pids = p.id ? [p.id] : [];
    const list = issuedForPhoto(p);
    if (list.length === 1) return openReportForm(list[0].id, { photoIds: pids });
    if (!list.length) {
      const ok = await Swal.fire({ icon: 'warning', title: 'ไม่พบหมายนี้ในบัญชีจ่ายหมาย', html: `เลขคดี <b>${esc(p.caseNo)}</b> ไม่อยู่ในบัญชีจ่ายหมายที่นำเข้า<br>นำเข้าไฟล์ Excel รอบล่าสุด หรือเลือกหมายเอง`, showDenyButton: true, showCancelButton: true, confirmButtonText: 'นำเข้าไฟล์ Excel', denyButtonText: 'เลือกจากรายการ', cancelButtonText: 'ยกเลิก' });
      if (ok.isConfirmed) { await importExcelFlow(); refreshUploadsCard(); return; }
      if (!ok.isDenied) return;
    }
    const pool = list.length ? list : R.issued;
    const r = await Swal.fire({
      title: list.length ? 'เลือกผู้รับหมาย (คดีนี้มีหลายรายการ)' : 'เลือกหมายจากบัญชีจ่ายหมาย', width: 760, showConfirmButton: false, showCancelButton: true, cancelButtonText: 'ยกเลิก',
      html: `${list.length ? '' : '<input class="sr-input" id="pk_q" placeholder="ค้นหา" style="width:100%;margin-bottom:8px">'}<div class="sr-picker" id="pk_list"></div>`,
      didOpen: () => {
        const render = (q) => { $('#pk_list').innerHTML = pool.filter((it) => !q || [it.t_no, it.black_no, it.recipient, it.subdistrict].join(' ').includes(q)).slice(0, 200).map((it) => `<div class="row" data-pk="${it.id}"><b>${esc(it.kind === 'T' ? it.t_no : it.black_no)}</b> ${esc(it.summon_type)} — ${esc(it.recipient)}<div class="sr-muted">${esc(it.address_raw)} ต.${esc(it.subdistrict)} อ.${esc(it.district)}</div></div>`).join('') || '<div class="row">ไม่พบ</div>'; };
        render('');
        const q = $('#pk_q'); if (q) q.oninput = () => render(q.value.trim());
        $('#pk_list').onclick = (e) => { const row = e.target.closest('[data-pk]'); if (row) { Swal.close(); openReportForm(Number(row.dataset.pk), { photoIds: pids }); } };
      },
    });
    return r;
  }
  /** เพิ่มปุ่ม "รายงานหมาย" ในตารางลำดับเส้นทางเดิม */
  function hookRouteBatch() {
    const orig = window.renderRouteBatchTab;
    if (typeof orig !== 'function' || orig.__srHooked) return;
    const wrapped = function () {
      const out = orig.apply(this, arguments);
      try {
        const s = appState(); const stops = (s && s.routeBatchStops) || [];
        $$('#routeBatchTableBody > tr').forEach((tr, i) => {
          const stop = stops[i]; if (!stop || tr.querySelector('[data-sr-stop]')) return;
          const cell = tr.lastElementChild && tr.lastElementChild.querySelector('div') ? tr.lastElementChild.querySelector('div') : tr.lastElementChild;
          if (!cell) return;
          const b = document.createElement('button');
          b.type = 'button'; b.dataset.srStop = String(i);
          b.className = 'px-2 py-1 bg-white hover:bg-slate-50 font-bold rounded-lg text-[11px] transition inline-flex items-center gap-1 border cursor-pointer';
          b.style.cssText = 'color:var(--c-primary);border-color:#c7d2e2';
          b.innerHTML = '<i class="fa-solid fa-file-pen text-[10px]"></i> รายงานหมาย';
          b.onclick = () => {
            const photo = typeof window.getNewlyUploadedPhotoForStop === 'function' ? window.getNewlyUploadedPhotoForStop(stop) : null;
            let id = ''; const url = (photo && photo.url) || '';
            const m = url.match(/id=([a-zA-Z0-9_-]+)/) || url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]f=(db-[^&]+)/); if (m) id = decodeURIComponent(m[1]);
            const p = id ? (allPhotos().find((x) => x && x.id === id) || { id, caseNo: stop.caseNumber, loc: stop.locationText || '' })
              : { id: '', caseNo: stop.caseNumber, loc: stop.locationText || '' };
            reportFromPhoto(p);
          };
          cell.appendChild(b);
        });
      } catch (e) { console.warn('[report] route batch hook', e); }
      refreshUploadsCard();
      return out;
    };
    wrapped.__srHooked = true;
    window.renderRouteBatchTab = wrapped;
  }

  // ------------------------------------------------------------------
  // เริ่มทำงาน
  // ------------------------------------------------------------------
  function init() {
    hookNavigation();
    hookRouteBatch();
    syncTabVisibility();
    const ref = document.getElementById('tabBtnRouteBatch');
    if (ref && window.MutationObserver) new MutationObserver(syncTabVisibility).observe(ref, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', syncTabVisibility);
    setInterval(syncTabVisibility, 4000);
    // เมื่อข้อมูลประวัติอัปเดต ให้รีเฟรชรายการภาพรอบนี้ (ถ้าแท็บเปิดอยู่)
    setInterval(() => {
      const pane = document.getElementById('tabContentRouteBatch');
      if (pane && !pane.classList.contains('hidden')) refreshUploadsCard();
    }, 15000);
  }
  // ------------------------------------------------------------------
  // v2.9.6: ภาพที่ถ่าย/อัปโหลดจากแอปมือถือ → อัปเดตในหน้ารายงานหมายอัตโนมัติ
  // ตรวจ "เวอร์ชันข้อมูล" (คำขอเล็กมาก) ทุก 15 วิ เฉพาะตอนเปิดหน้ารายงานอยู่ + ทันทีเมื่อกลับมาที่หน้าต่าง
  // ข้อมูลเปลี่ยนจริงจึงโหลดใหม่และวาดเฉพาะส่วนที่แสดงอยู่
  // ------------------------------------------------------------------
  const LIVE = { busy: false, pending: false, last: 0, zoneStamp: '', zoneAt: 0 };
  /** ตรวจว่ามีการเลื่อนโซน/แก้ตารางผู้ส่ง (จากเครื่องอื่น) — ทุก 60 วินาทีขณะเปิดหน้ารายงานหมาย */
  async function zoneCheck() {
    if (Date.now() - LIVE.zoneAt < 60000 || !reportVisible() || document.hidden || !navigator.onLine) return;
    LIVE.zoneAt = Date.now();
    try {
      const r = await api('sr_zone_current', {});
      const stamp = (r && r.current && r.current.stamp) || 'none';
      if (LIVE.zoneStamp && stamp !== LIVE.zoneStamp) {
        await ensureBoot(true); afterZoneChange(); LIVE.zoneStamp = stamp;
        if (userBusy()) LIVE.pending = true; else redrawReportView();
        toast('info', 'ตารางผู้ส่ง/โซนจ่ายหมายมีการเปลี่ยนแปลง — แสดงรอบและโซนปัจจุบันแล้ว');
        return;
      }
      LIVE.zoneStamp = stamp;
    } catch (_) { /* ตรวจรอบหน้า */ }
  }
  // ตารางประวัติส่งหมาย (PC) — ภาพจากมือถือขึ้นในตารางเองเช่นกัน (loadGoogleSheetData วาดตารางใหม่ให้)
  const tableVisible = () => { const p = document.getElementById('tabContentTable'); return Boolean(p && !p.classList.contains('hidden') && isPc()); };
  const reportVisible = () => { const p = document.getElementById('tabContentReport'); return Boolean(p && !p.classList.contains('hidden') && p.dataset.ready); };
  const photoIdSet = () => new Set(sheetRows().map((r) => String(r._id || '') + '|' + String(r['Drive File ID'] || '')));
  function userBusy() {
    if (window.Swal && Swal.isVisible && Swal.isVisible()) return true; // กำลังกรอกแบบรายงาน/หน้าต่างอื่น
    const a = document.activeElement;
    return Boolean(a && a.closest && a.closest('#tabContentReport') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }
  function redrawReportView() {
    if (!reportVisible()) return;
    if (userBusy()) { LIVE.pending = true; return; }
    LIVE.pending = false;
    const sc = document.scrollingElement || document.documentElement; const y = sc.scrollTop;
    const keep = () => { try { sc.scrollTop = y; } catch (_) {} };
    if (R.sub === 'flow') Promise.resolve(renderFlow()).then(keep).catch(() => {});
    else if (R.sub === 'issued' && $('#srRows')) { fillIssuedRows(); keep(); }
    refreshStats();
  }
  async function liveCheck(force) {
    if (LIVE.busy || !currentUser() || typeof window.loadGoogleSheetData !== 'function') return;
    if (!force && ((!reportVisible() && !tableVisible()) || document.hidden || !navigator.onLine)) return;
    LIVE.busy = true;
    try {
      const before = photoIdSet();
      const res = await window.loadGoogleSheetData(true, true);
      LIVE.last = Date.now();
      if (res && res.changed === false) { if (LIVE.pending) redrawReportView(); return; }
      const after = photoIdSet();
      let added = 0; let removed = 0;
      after.forEach((k) => { if (!before.has(k)) added++; });
      before.forEach((k) => { if (!after.has(k)) removed++; });
      if (!added && !removed && !LIVE.pending) return;
      if ((R.sub === 'flow' || R.sub === 'issued') && !userBusy()) await loadIssued().catch(() => {});
      redrawReportView();
      refreshUploadsCard();
      if (added && before.size && (reportVisible() || tableVisible())) toast('info', `มีภาพส่งหมายใหม่จากแอปมือถือ ${added} รายการ — อัปเดตรายการแล้ว`);
    } catch (_) { /* ตรวจรอบหน้า */ } finally { LIVE.busy = false; }
  }
  function startLiveSync() {
    const sw = window.switchTab;
    if (typeof sw === 'function' && !sw.__srLive) {
      const w = function (t) { const r = sw.apply(this, arguments); if (t === 'table') setTimeout(() => liveCheck(false), 400); return r; };
      w.__srLive = true; Object.keys(sw).forEach((k) => { w[k] = sw[k]; }); window.switchTab = w;
    }
    setInterval(() => { if (LIVE.pending && !userBusy()) redrawReportView(); liveCheck(false); zoneCheck(); }, 15000);
    const kick = () => { if ((reportVisible() || tableVisible()) && Date.now() - LIVE.last > 3000) liveCheck(false); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
    window.addEventListener('focus', kick);
    window.addEventListener('online', kick);
  }
  SLTS.reportLive = { check: liveCheck };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { init(); startLiveSync(); }); else { init(); startLiveSync(); }
  // ให้ทดสอบ/เรียกจากที่อื่นได้
  window.SltsReportUI = { open: () => window.switchTab('report'), openSub: (sub) => { R.sub = sub; window.switchTab('report'); }, openFlow: () => { R.sub = 'flow'; window.switchTab('report'); }, openData: () => { if (R.sub === 'flow' || SUB_BTN[R.sub]) R.sub = 'issued'; window.switchTab('report'); }, FL, openReportForm, refreshUploadsCard, openPdf, htmlToPdfBlob, accRowsOf, R, photosForIssued, paidItemsFor, importExcel: importExcelFlow };
})();
