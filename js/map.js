/**
 * map.js - ระบบสร้างภาพแผนที่จำลอง (Map Snapshot Overlay)
 * มุมซ้ายล่างของภาพถ่าย
 */

class MapSnapshotManager {
  constructor() {
    this.cachedMapImage = null;
    this.lastLat = null;
    this.lastLng = null;
  }

  // คำนวณ Tile Coordinates จาก Latitude/Longitude สำหรับ OpenStreetMap
  latLngToTile(lat, lon, zoom) {
    const latRad = (lat * Math.PI) / 180;
    const n = Math.pow(2, zoom);
    const x = Math.floor(((lon + 180) / 360) * n);
    const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
    return { x, y };
  }

  /**
   * v2.7.8: ภาพแผนที่ย่อ (HUD กล้อง + ลายน้ำ)
   * - เดิมใช้ staticmap.openstreetmap.de ซึ่งปิดให้บริการแล้ว → รอ 3 วินาทีทุกครั้ง แล้วแผนที่สำรองพังเพราะพิกัดเป็นข้อความ
   *   ("lat.toFixed is not a function" — ถ่ายภาพไม่สำเร็จ)
   * - ตอนนี้: แปลงพิกัดเป็นตัวเลขเสมอ, ต่อภาพจาก tile.openstreetmap.org (CORS ได้) ภายใน 1.5 วินาที,
   *   โหลดไม่ได้ → วาดแผนที่สำรองทันที และพักการโหลด 5 นาที (ไม่หน่วงการถ่ายภาพ)
   */
  async getMapImage(lat, lng, width = 200, height = 150, zoom = 16) {
    lat = Number(lat); lng = Number(lng);
    const valid = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
    const key = `${width}x${height}@${zoom}`;
    this.cache = this.cache || new Map();
    const c = this.cache.get(key);
    if (c && valid && Math.hypot(c.lat - lat, c.lng - lng) < 0.0001) return c.canvas;

    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    let drawn = false;
    if (valid && Date.now() > (this.tileFailUntil || 0) && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try { drawn = await this.drawTiles(ctx, width, height, lat, lng, zoom); } catch (_) { drawn = false; }
      if (!drawn) this.tileFailUntil = Date.now() + 5 * 60 * 1000;
    }
    if (!drawn) this.drawVectorMapFallback(ctx, width, height, valid ? lat : null, valid ? lng : null);
    this.drawPin(ctx, width / 2, height / 2);
    if (valid) { this.cache.set(key, { lat, lng, canvas }); this.cachedMapImage = canvas; this.lastLat = lat; this.lastLng = lng; }
    return canvas;
  }

  /** ต่อ tile ของ OpenStreetMap ให้จุดพิกัดอยู่กลางภาพ — คืน true เมื่อโหลดครบ */
  async drawTiles(ctx, width, height, lat, lng, zoom, timeoutMs = 1500) {
    const T = 256;
    const n = Math.pow(2, zoom) * T;
    const latRad = (lat * Math.PI) / 180;
    const px = ((lng + 180) / 360) * n;
    const py = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const left = px - width / 2; const top = py - height / 2;
    const max = Math.pow(2, zoom);
    const jobs = [];
    for (let tx = Math.floor(left / T); tx <= Math.floor((left + width) / T); tx++) {
      for (let ty = Math.floor(top / T); ty <= Math.floor((top + height) / T); ty++) {
        const x = ((tx % max) + max) % max;
        if (ty < 0 || ty >= max) continue;
        jobs.push(new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve({ img, dx: tx * T - left, dy: ty * T - top });
          img.onerror = () => resolve(null);
          img.src = `https://tile.openstreetmap.org/${zoom}/${x}/${ty}.png`;
        }));
      }
    }
    const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), timeoutMs));
    const res = await Promise.race([Promise.all(jobs), timeout]);
    if (res === 'timeout' || !Array.isArray(res) || res.some((r) => !r)) return false;
    res.forEach((r) => ctx.drawImage(r.img, Math.round(r.dx), Math.round(r.dy)));
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillRect(width - 74, height - 11, 74, 11);
    ctx.fillStyle = '#333';
    ctx.font = '8px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('© OpenStreetMap', width - 3, height - 3);
    ctx.textAlign = 'left';
    return true;
  }

  drawVectorMapFallback(ctx, width, height, lat, lng) {
    // พื้นหลังแผนที่สีนุ่มนวล
    ctx.fillStyle = '#e8ecef';
    ctx.fillRect(0, 0, width, height);

    // เส้นถนนจำลอง
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, height * 0.4);
    ctx.lineTo(width, height * 0.45);
    ctx.moveTo(width * 0.3, 0);
    ctx.lineTo(width * 0.35, height);
    ctx.moveTo(width * 0.7, 0);
    ctx.lineTo(width * 0.65, height);
    ctx.stroke();

    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, height * 0.65);
    ctx.lineTo(width, height * 0.6);
    ctx.stroke();

    // ข้อความระบุแผนที่
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('MAP VIEW', 8, 14);
    ctx.font = '9px sans-serif';
    const la = Number(lat); const ln = Number(lng);
    if (Number.isFinite(la) && Number.isFinite(ln) && lat !== null) ctx.fillText(`${la.toFixed(4)}, ${ln.toFixed(4)}`, 8, height - 8);
  }

  drawPin(ctx, x, y) {
    // เงาหมุด
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 6, 3, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fill();

    // ตัวหมุดสีแดง
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-6, -10, -10, -14, -10, -20);
    ctx.arc(0, -20, 10, Math.PI, 0, false);
    ctx.bezierCurveTo(10, -14, 6, -10, 0, 0);
    ctx.fillStyle = '#e53e3e';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // วงกลมสีขาวตรงกลางหมุด
    ctx.beginPath();
    ctx.arc(0, -20, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }

  /**
   * วาด Map Overlay ลงบน Canvas ของภาพถ่าย
   */
  async drawMapOverlay(ctx, x, y, width = 160, height = 120, lat, lng, opts) {
    if (!lat || !lng) return;

    ctx.save();
    if (opts && opts.flat) {
      // v2.10.15: ชิดมุมภาพ ไม่มีขอบมน/เส้นขอบขาว
      ctx.beginPath(); ctx.rect(x, y, width, height); ctx.clip();
    } else {
      // กรอบขอบมน
      const radius = 8;
      ctx.beginPath();
      ctx.moveTo(x + radius, y);
      ctx.lineTo(x + width - radius, y);
      ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
      ctx.lineTo(x + width, y + height - radius);
      ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
      ctx.lineTo(x + radius, y + height);
      ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
      ctx.lineTo(x, y + radius);
      ctx.quadraticCurveTo(x, y, x + radius, y);
      ctx.closePath();

      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.stroke();
      ctx.clip();
    }

    const mapCanvas = await this.getMapImage(lat, lng, width, height);
    ctx.drawImage(mapCanvas, x, y, width, height);

    ctx.restore();
  }
}

window.mapSnapshotManager = new MapSnapshotManager();
