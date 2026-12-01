/**
 * watermark.js - ระบบสร้างภาพถ่ายและประทับลายน้ำ (Canvas Watermark Engine)
 * รองรับสัดส่วน 3:4 (แนวตั้ง) และ 4:3 (แนวนอน) ตามการหมุนกล้องจริง
 * สร้าง Text File (.txt) บันทึกข้อมูลลายน้ำ และประทับลายน้ำลงบนภาพ
 */

class WatermarkEngine {
  /* v2.10.15: ตั้งค่าลายน้ำ (เมนู 3 ขีด → ตั้งค่าลายน้ำ) — เก็บในเครื่อง */
  static get SETTINGS_KEY() { return 'slts_wm_settings'; }
  static get DEFAULTS() { return { font: 'sarabun', text: 1.15, map: 1.25, compass: 1.3 }; }
  static get FONTS() {
    return {
      sarabun: { label: 'Sarabun (ค่าเริ่มต้น)', css: "'Sarabun', 'Prompt', sans-serif" },
      kanit: { label: 'Kanit (หนา อ่านง่าย)', css: "'Kanit', 'Sarabun', sans-serif", gf: 'Kanit:wght@400;600;700' },
      prompt: { label: 'Prompt', css: "'Prompt', 'Sarabun', sans-serif", gf: 'Prompt:wght@400;600;700' },
      noto: { label: 'Noto Serif Thai (มีหัว)', css: "'Noto Serif Thai', 'Sarabun', serif" },
      system: { label: 'แบบอักษรของเครื่อง', css: "system-ui, -apple-system, 'Sarabun', sans-serif" },
    };
  }
  static getSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(this.SETTINGS_KEY) || '{}') || {}; } catch (_) { s = {}; }
    const d = this.DEFAULTS;
    const num = (v, def, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
    return {
      font: this.FONTS[s.font] ? s.font : d.font,
      text: num(s.text, d.text, 0.8, 1.8),
      map: num(s.map, d.map, 0.8, 1.8),
      compass: num(s.compass, d.compass, 0.8, 2),
    };
  }
  static saveSettings(next) {
    const s = Object.assign(this.getSettings(), next || {});
    try { localStorage.setItem(this.SETTINGS_KEY, JSON.stringify(s)); } catch (_) {}
    this.ensureFont(s.font);
    if (typeof window.sltsApplyWatermarkSettings === 'function') window.sltsApplyWatermarkSettings(s);
    return s;
  }
  static resetSettings() {
    try { localStorage.removeItem(this.SETTINGS_KEY); } catch (_) {}
    const s = this.getSettings();
    if (typeof window.sltsApplyWatermarkSettings === 'function') window.sltsApplyWatermarkSettings(s);
    return s;
  }
  static fontCss(key) { const f = this.FONTS[key || this.getSettings().font] || this.FONTS.sarabun; return f.css; }
  /** โหลดฟอนต์ (Google Fonts) ที่เลือก — รอไม่เกิน 1.5 วินาที ออฟไลน์ใช้ฟอนต์สำรอง */
  static async ensureFont(key) {
    const f = this.FONTS[key] || this.FONTS.sarabun;
    try {
      if (f.gf && !document.querySelector(`link[data-wm-font="${key}"]`)) {
        const l = document.createElement('link');
        l.rel = 'stylesheet'; l.dataset.wmFont = key;
        l.href = `https://fonts.googleapis.com/css2?family=${f.gf}&display=swap`;
        document.head.appendChild(l);
      }
      if (document.fonts && document.fonts.load) {
        const fam = f.css.split(',')[0].trim();
        if (/^'/.test(fam)) {
          await Promise.race([
            Promise.all([document.fonts.load(`700 24px ${fam}`, 'กขค'), document.fonts.load(`600 24px ${fam}`, 'กขค')]),
            new Promise((r) => setTimeout(r, 1500)),
          ]);
        }
      }
    } catch (_) {}
  }

  /**
   * ตรวจสอบแนวการถ่ายภาพ (Portrait / Landscape)
   */
  static getOrientation(sourceImage) {
    if (sourceImage instanceof HTMLImageElement || (sourceImage.naturalWidth && !sourceImage.videoWidth)) {
      const w = sourceImage.naturalWidth || sourceImage.width;
      const h = sourceImage.naturalHeight || sourceImage.height;
      return h >= w ? 'portrait' : 'landscape';
    }

    if (screen.orientation && screen.orientation.type) {
      return screen.orientation.type.includes('portrait') ? 'portrait' : 'landscape';
    }
    if (typeof window.orientation !== 'undefined') {
      return (Math.abs(window.orientation) === 90 || Math.abs(window.orientation) === 270) ? 'landscape' : 'portrait';
    }
    return window.innerHeight >= window.innerWidth ? 'portrait' : 'landscape';
  }

  /**
   * แปลงวันที่ปัจจุบันเป็นรูปแบบภาษาไทย พ.ศ. เช่น "25 ส.ค. 2569 11:36:36"
   */
  static formatThaiDateTime(date = new Date()) {
    const thaiMonths = [
      'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
      'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
    ];

    const day = date.getDate();
    const month = thaiMonths[date.getMonth()];
    const year = date.getFullYear() + 543;

    const pad = (n) => String(n).padStart(2, '0');
    const hours = pad(date.getHours());
    const minutes = pad(date.getMinutes());
    const seconds = pad(date.getSeconds());

    return `${day} ${month} ${year} ${hours}:${minutes}:${seconds}`;
  }

  /**
   * ปรับแต่งและตัดทอนข้อความที่ตั้งสำหรับลายน้ำและ Live Badge
   * - หากข้อความยาวปกติ (เช่น "บ้านเลขที่ 158 ม.5 ต.สามพร้าว อ.เมืองอุดรธานี จ.อุดรธานี" - 57 ตัวอักษร): แสดงตามปกติ
   * - หากข้อความยาวเกินไป (เช่น "ที่ทำการปกครองส่วนท้องถิ่นหมู่ที่ 15 ต. สามพร้าว อ.เมืองอุดรธานี จ.อุดรธานี" - 73 ตัวอักษร):
   *   ตัดการแสดงผลชื่อจังหวัดออกไปเลย แล้วใส่ จุดสามจุดต่อท้ายแทน (...)
   */
  static formatLocationText(locText, isLandscape = false) {
    if (!locText) return '';
    locText = String(locText).trim();

    // เกณฑ์ความยาวที่ถือว่ายาวเกินไป (ความยาวมาตรฐานปกติอยู่ที่ประมาณ 55-58 ตัวอักษร)
    const threshold = 58;

    if (locText.length > threshold) {
      // ตัดชื่อจังหวัดออกไป เช่น " จ.อุดรธานี" หรือ " จังหวัดอุดรธานี"
      let withoutProvince = locText.replace(/\s*(?:จ\.|จังหวัด)\s*[\u0E00-\u0E7Fa-zA-Z0-9_.-]+/g, '').trim();
      if (!withoutProvince.endsWith('...')) {
        withoutProvince = withoutProvince.replace(/\.+$/, '') + '...';
      }
      return withoutProvince;
    }

    return locText;
  }

  /**
   * สร้างเนื้อหา Text File (.txt) ตามที่แสดงผลในมุมขวาล่างของภาพ
   */
  static generateTextFileContent(data) {
    const dateStr = data.dateTime || this.formatThaiDateTime(new Date());

    const latFormatted = data.lat ? `${Math.abs(data.lat).toFixed(4)}°${data.lat >= 0 ? 'N' : 'S'}` : '17.4144°N';
    const lngFormatted = data.lng ? `${Math.abs(data.lng).toFixed(4)}°${data.lng >= 0 ? 'E' : 'W'}` : '102.7882°E';
    const headingDeg = (data.heading !== undefined && data.heading !== null) ? data.heading : (window.compassManager ? window.compassManager.getHeading() : 0);
    const dirText = window.compassManager ? window.compassManager.getDirectionText(headingDeg) : 'N';
    const coordStr = `${latFormatted} ${lngFormatted} ${headingDeg}° ${dirText}`;

    const locationStr = this.formatLocationText(data.locationText || 'อำเภอเมืองอุดรธานี');
    const caseStr = `เลขคดี: ${data.caseNumber || '-'}`;

    return `${dateStr}\r\n${coordStr}\r\n${locationStr}\r\n${caseStr}`;
  }

  /**
   * วาดภาพแบบ Object-fit: Cover ลงบน Canvas สัดส่วน 3:4 หรือ 4:3 พร้อมรองรับการหมุนตามองศาจริง
   */
  static drawCoverImage(ctx, img, targetW, targetH, rotationDeg = 0) {
    ctx.save();
    if (rotationDeg !== 0) {
      ctx.translate(targetW / 2, targetH / 2);
      ctx.rotate((rotationDeg * Math.PI) / 180);

      const isRotated90 = Math.abs(rotationDeg) === 90 || Math.abs(rotationDeg) === 270;
      const effectiveTargetW = isRotated90 ? targetH : targetW;
      const effectiveTargetH = isRotated90 ? targetW : targetH;

      const srcW = img.videoWidth || img.naturalWidth || img.width;
      const srcH = img.videoHeight || img.naturalHeight || img.height;
      const srcRatio = srcW / srcH;
      const targetRatio = effectiveTargetW / effectiveTargetH;

      let renderW, renderH;
      if (srcRatio > targetRatio) {
        renderH = effectiveTargetH;
        renderW = effectiveTargetH * srcRatio;
      } else {
        renderW = effectiveTargetW;
        renderH = effectiveTargetW / srcRatio;
      }
      ctx.drawImage(img, -renderW / 2, -renderH / 2, renderW, renderH);
    } else {
      const srcW = img.videoWidth || img.naturalWidth || img.width;
      const srcH = img.videoHeight || img.naturalHeight || img.height;
      const srcRatio = srcW / srcH;
      const targetRatio = targetW / targetH;

      let renderW, renderH, offsetX, offsetY;
      if (srcRatio > targetRatio) {
        renderH = targetH;
        renderW = targetH * srcRatio;
        offsetX = (targetW - renderW) / 2;
        offsetY = 0;
      } else {
        renderW = targetW;
        renderH = targetW / srcRatio;
        offsetX = 0;
        offsetY = (targetH - renderH) / 2;
      }
      ctx.drawImage(img, offsetX, offsetY, renderW, renderH);
    }
    ctx.restore();
  }

  /**
   * ฟังก์ชันประทับลายน้ำลงบน Canvas ตามการหมุนกล้องจริง
   * @param {HTMLImageElement|HTMLVideoElement|ImageBitmap} sourceImage ภาพหรือวิดีโอจากกล้อง
   * @param {Object} data ข้อมูลพิกัด เลขคดี ที่ตั้ง
   * @param {string} [forcedOrientation] กำหนด 'portrait' หรือ 'landscape' โดยตรง
   * @param {number} [rotationDeg] องศาการหมุนภาพ (0, 90, -90)
   * @returns {Promise<{canvas: HTMLCanvasElement, dataUrl: string, blob: Blob, textContent: string, orientation: string}>}
   */
  static async renderWatermark(sourceImage, data, forcedOrientation = null, rotationDeg = 0) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    // 1. ตรวจสอบแนวการถ่ายภาพ (Portrait / Landscape)
    const orientation = forcedOrientation || this.getOrientation(sourceImage);
    const isPortrait = orientation === 'portrait';

    // 2. กำหนดขนาด Canvas ตามสัดส่วนมาตรฐาน
    let width, height;
    if (isPortrait) {
      width = 1080;
      height = 1440; // 3:4 แนวตั้ง
    } else {
      width = 1440;
      height = 1080; // 4:3 แนวนอน
    }

    canvas.width = width;
    canvas.height = height;

    // 3. วาดภาพต้นฉบับเต็มผืนผ้าใบแบบ Cover
    this.drawCoverImage(ctx, sourceImage, width, height, rotationDeg);

    // 4. คำนวณ Scale Factor เพื่อให้ Element ขยายสมส่วน
    const scale = isPortrait ? (width / 1000) : (height / 1000);

    const wm = this.getSettings();
    await this.ensureFont(wm.font);

    // 5. [มุมซ้ายบน (Top-Left)]: เข็มทิศ (Compass Overlay) ตามตัวอย่างภาพที่ 1 และข้อ 4
    const compassRadius = 55 * scale * wm.compass;
    const compassX = (28 * scale) + compassRadius;
    const compassY = (28 * scale) + compassRadius;
    if (window.compassManager) {
      window.compassManager.drawCompass(ctx, compassX, compassY, compassRadius);
    }

    // 6. [มุมซ้ายล่าง (Bottom-Left)]: ภาพแผนที่พิกัดปัจจุบัน (Map View Card) ตามตัวอย่างภาพที่ 1 และข้อ 4
    // v2.10.15: ชิดมุมซ้ายล่างของภาพ ไม่มีขอบมน/เส้นขอบขาว
    const mapWidth = Math.round(220 * scale * wm.map);
    const mapHeight = Math.round(160 * scale * wm.map);
    const mapX = 0;
    const mapY = height - mapHeight;
    if (window.mapSnapshotManager && data.lat && data.lng) {
      await window.mapSnapshotManager.drawMapOverlay(ctx, mapX, mapY, mapWidth, mapHeight, data.lat, data.lng, { flat: true });
    }

    // 7. [มุมขวาล่าง (Bottom-Right)]: กล่องข้อมูลสีดำสนิทพร้อมไอคอน ชิดขวาล่าง ตามตัวอย่างภาพที่ 1 และข้อ 4
    await this.drawInfoBadge(ctx, width, height, scale, data, { mapWidth: (data.lat && data.lng) ? mapWidth : 0, wm });

    // แปลงผลลัพธ์เป็น Data URL และ Blob (คุณภาพ 0.88 คมชัดสูงและประมวลผลเร็ว)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    const textContent = this.generateTextFileContent(data);

    return { canvas, dataUrl, blob, textContent, orientation };
  }

  /**
   * วาดกล่องข้อความมุมขวาล่าง (สีดำสนิท + ขอบขาวมน + ไอคอนและข้อความชิดซ้ายในกล่อง พร้อมระบบตัดคำอัตโนมัติป้องกันทับแผนที่)
   */
  static async drawInfoBadge(ctx, canvasWidth, canvasHeight, scale, data, layout) {
    layout = layout || {};
    const wm = layout.wm || this.getSettings();
    const FF = this.fontCss(wm.font);
    const padding = 18 * scale;
    let fontSize = Math.round(23 * scale * wm.text);
    let fontTitleSize = Math.round(25 * scale * wm.text);
    let lineHeight = fontSize * 1.5;

    ctx.save();

    // 1. วันที่และเวลาปัจจุบัน (พ.ศ.)
    const dateStr = data.dateTime || this.formatThaiDateTime(new Date());

    // 2. พิกัดในรูปแบบ: 17.4144°N 102.7881°E 30° NE
    const latFormatted = data.lat ? `${Math.abs(data.lat).toFixed(4)}°${data.lat >= 0 ? 'N' : 'S'}` : '17.4144°N';
    const lngFormatted = data.lng ? `${Math.abs(data.lng).toFixed(4)}°${data.lng >= 0 ? 'E' : 'W'}` : '102.7882°E';
    const headingDeg = (data.heading !== undefined && data.heading !== null) ? data.heading : (window.compassManager ? window.compassManager.getHeading() : 0);
    const dirText = window.compassManager ? window.compassManager.getDirectionText(headingDeg) : 'N';
    const coordWithHeadingStr = `${latFormatted} ${lngFormatted} ${headingDeg}° ${dirText}`;

    // 3. ที่ตั้ง (อำเภอ / ตำบล หรือที่ตั้งละเอียด)
    const isLandscape = canvasWidth > canvasHeight;
    const locationStr = this.formatLocationText(data.locationText || 'อำเภอเมืองอุดรธานี', isLandscape);

    // 4. เลขคดี (เช่น ต2188/2569)
    let rawCase = data.caseNumber ? String(data.caseNumber).trim() : '-';
    let caseStr = rawCase;
    if (!caseStr.startsWith('เลขคดี:')) {
      caseStr = `เลขคดี: ${caseStr}`;
    }

    // คำนวณระยะขอบเพื่อป้องกันไม่ให้กล่องข้อมูลขวาล่างซ้อนทับแผนที่ซ้ายล่างเด็ดขาด
    // Map overlay อยู่ที่ mapX = 28 * scale กว้าง 220 * scale -> ขอบขวาแผนที่ = 248 * scale
    // v2.10.15: แผนที่ชิดมุมซ้ายล่าง (x = 0) → กล่องข้อมูลชิดมุมขวาล่าง กว้างได้ถึงขอบแผนที่
    const mapW = layout.mapWidth !== undefined ? layout.mapWidth : Math.round(220 * scale * wm.map);
    const mapRightEdge = mapW + (16 * scale);
    const maxAllowedBoxWidth = canvasWidth - mapRightEdge;
    const maxContentWidth = maxAllowedBoxWidth - (padding * 2.2);

    // ฟังก์ชันตัดแบ่งข้อความที่ตั้งยาวเป็น 2 บรรทัดอัตโนมัติ
    const formatLocationLines = (locText, currentFont, maxW) => {
      ctx.font = currentFont;
      const fullText = `🏠  ${locText}`;
      if (ctx.measureText(fullText).width <= maxW) {
        return [fullText];
      }

      // พยายามตัดคำ ณ ตำแหน่งคำบ่งชี้ที่อยู่ภาษาไทย เช่น ตำบล, อำเภอ, จังหวัด, ซอย, ถนน
      const delimiters = [' ตำบล', ' ต.', ' แขวง', ' อำเภอ', ' อ.', ' เขต', ' จังหวัด', ' จ.', ' ถนน', ' ถ.', ' ซอย', ' ซ.', ' หมู่', ' ม.', ' '];
      let bestSplitIdx = -1;
      let bestDiff = Infinity;
      const mid = locText.length / 2;

      for (const delim of delimiters) {
        let pos = 0;
        while (true) {
          const idx = locText.indexOf(delim, pos);
          if (idx === -1) break;
          const splitPoint = delim.startsWith(' ') ? idx + 1 : idx;
          if (splitPoint > 6 && splitPoint < locText.length - 6) {
            const diff = Math.abs(splitPoint - mid);
            if (diff < bestDiff) {
              bestDiff = diff;
              bestSplitIdx = splitPoint;
            }
          }
          pos = idx + 1;
        }
      }

      if (bestSplitIdx !== -1) {
        const p1 = locText.substring(0, bestSplitIdx).trim();
        const p2 = locText.substring(bestSplitIdx).trim();
        const line1 = `🏠  ${p1}`;
        const line2 = `     ${p2}`;
        if (ctx.measureText(line1).width <= maxW && ctx.measureText(line2).width <= maxW) {
          return [line1, line2];
        }
      }

      // หากยังยาวเกิน ให้ตัดตามความกว้างตัวอักษร
      let p1 = '';
      let p2 = '';
      for (let i = 0; i < locText.length; i++) {
        const testP1 = `🏠  ${locText.substring(0, i + 1)}`;
        if (ctx.measureText(testP1).width <= maxW) {
          p1 = locText.substring(0, i + 1);
        } else {
          p2 = locText.substring(i);
          break;
        }
      }
      return [ `🏠  ${p1.trim()}`, `     ${p2.trim()}` ];
    };

    let locFont = `600 ${fontSize}px ${FF}`;
    let locLines = formatLocationLines(locationStr, locFont, maxContentWidth);

    // ตรวจสอบว่าหลังจากแบ่งบรรทัดแล้ว ขนาดตัวอักษรยังกว้างเกินหรือไม่ หากเกินให้ลดขนาดลงเล็กน้อย
    let maxTestW = 0;
    locLines.forEach(l => {
      const w = ctx.measureText(l).width;
      if (w > maxTestW) maxTestW = w;
    });

    if (maxTestW > maxContentWidth) {
      fontSize = Math.round(fontSize * 0.88);
      fontTitleSize = Math.round(fontTitleSize * 0.88);
      lineHeight = fontSize * 1.45;
      locFont = `600 ${fontSize}px ${FF}`;
      locLines = formatLocationLines(locationStr, locFont, maxContentWidth);
    }

    const lines = [
      { text: `📅  ${dateStr}`, font: `bold ${fontSize}px ${FF}`, color: '#ffffff' },
      { text: `📍  ${coordWithHeadingStr}`, font: `bold ${fontSize}px ${FF}`, color: '#ffffff' },
      ...locLines.map(l => ({ text: l, font: locFont, color: '#ffffff' })),
      { text: `⚖️  ${caseStr}`, font: `bold ${fontTitleSize}px ${FF}`, color: '#ffffff' }
    ];
    // v2.10.5: ผู้รับหมาย (คดีเดียวมีหลายผู้รับ — ระบุว่าภาพนี้เป็นของผู้รับคนไหน)
    if (data.recipient) {
      const rf = `600 ${fontSize}px ${FF}`;
      ctx.font = rf;
      let rt = String(data.recipient).replace(/\s+/g, ' ').trim();
      const fit = (t) => ctx.measureText(`👤  ${t}`).width <= maxContentWidth;
      if (!fit(rt)) { while (rt.length > 4 && !fit(rt + '…')) rt = rt.slice(0, -1); rt += '…'; }
      lines.push({ text: `👤  ${rt}`, font: rf, color: '#fde68a' });
    }

    // คำนวณความกว้างสูงสุดของข้อความ
    let maxTextWidth = 0;
    lines.forEach(line => {
      ctx.font = line.font;
      const w = ctx.measureText(line.text).width;
      if (w > maxTextWidth) maxTextWidth = w;
    });

    // กำหนด boxWidth ไม่ให้เกิน maxAllowedBoxWidth โดยเด็ดขาด
    const boxWidth = Math.min(maxTextWidth + (padding * 2.2), maxAllowedBoxWidth);
    const boxHeight = (lines.length * lineHeight) + (padding * 1.4);
    // วางที่มุมขวาล่าง (Bottom-Right)
    const boxX = Math.max(canvasWidth - boxWidth, mapRightEdge);
    const boxY = canvasHeight - boxHeight;

    // v2.10.15: พื้นหลังดำสนิท สี่เหลี่ยมชิดมุมขวาล่างของภาพ (ไม่มีขอบมน/เส้นขอบขาว)
    ctx.fillStyle = '#000000';
    ctx.fillRect(boxX, boxY, canvasWidth - boxX, boxHeight);

    // วาดข้อความสีขาว จัดชิดซ้าย (Left-Aligned) ตามตัวอย่าง Image 2
    const textLeftX = boxX + padding;
    let currentY = boxY + padding + (fontSize * 0.85);

    lines.forEach(line => {
      ctx.font = line.font;
      ctx.fillStyle = line.color;
      ctx.textAlign = 'left';
      ctx.fillText(line.text, textLeftX, currentY);
      currentY += lineHeight;
    });

    ctx.restore();
  }

  /** v2.10.15: ภาพตัวอย่างลายน้ำในหน้าตั้งค่า (แนวนอน 4:3) */
  static async renderPreview(canvas, wm, data) {
    wm = Object.assign(this.getSettings(), wm || {});
    const width = 1440, height = 1080, scale = height / 1000;
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, width, height);
    g.addColorStop(0, '#7dd3fc'); g.addColorStop(0.55, '#a3b18a'); g.addColorStop(1, '#57534e');
    ctx.fillStyle = g; ctx.fillRect(0, 0, width, height);
    await this.ensureFont(wm.font);
    const r = 55 * scale * wm.compass;
    if (window.compassManager) window.compassManager.drawCompass(ctx, 28 * scale + r, 28 * scale + r, r);
    const mw = Math.round(220 * scale * wm.map), mh = Math.round(160 * scale * wm.map);
    const lat = (data && data.lat) || 17.4144, lng = (data && data.lng) || 102.7882;
    if (window.mapSnapshotManager) {
      try { await window.mapSnapshotManager.drawMapOverlay(ctx, 0, height - mh, mw, mh, lat, lng, { flat: true }); } catch (_) {}
    }
    await this.drawInfoBadge(ctx, width, height, scale, Object.assign({
      lat, lng, heading: 30, locationText: 'บ้านเลขที่ 158 ม.5 ต.สามพร้าว อ.เมืองอุดรธานี จ.อุดรธานี',
      caseNumber: 'พ2199/2569', recipient: 'จำเลยที่ 1 นายตัวอย่าง ทดสอบ',
    }, data || {}), { mapWidth: mw, wm });
  }

  /**
   * สั่งดาวน์โหลดไฟล์รูปภาพลงเครื่อง
   */
  static triggerDownload(dataUrl, filename) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /**
   * สั่งดาวน์โหลด Text File (.txt) ลงเครื่อง
   */
  static triggerTextDownload(textContent, filename) {
    const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
}

window.WatermarkEngine = WatermarkEngine;
window.formatWatermarkLocationText = WatermarkEngine.formatLocationText;
