/**
 * v2.13.0: ซูมกล้อง (แถบสเกล − / ตัวเลื่อน / +) · ไฟแฟลช (ปิด / เปิด / อัตโนมัติ) · เพิ่มแสงอัตโนมัติเมื่อแสงน้อย
 *
 * หลักความเสถียร (ห้ามกระทบการถ่ายภาพ):
 * - ทุกการเรียกฮาร์ดแวร์ห่อ try/catch + มีเวลาจำกัด ล้มเหลว = ทำงานต่อแบบเดิม (ไม่หยุดกล้อง ไม่เปิดกล้องใหม่)
 * - ซูมฮาร์ดแวร์เมื่อกล้องรองรับ (track zoom) ไม่รองรับ → ซูมดิจิทัล (ขยายภาพพรีวิว + ตัดภาพตอนบันทึก)
 * - ส่งคำสั่ง applyConstraints ทีละคำสั่ง (คำสั่งล่าสุดเท่านั้น) ไม่ค้างคิว
 * - ตรวจความสว่างจากภาพย่อ 32×24 ทุก 1 วินาที เฉพาะตอนเปิดใช้โหมดอัตโนมัติ และหน้ากล้องเปิดอยู่
 * - สตรีมกล้องใหม่ (สลับกล้อง/กลับหน้ากล้อง) → ตรวจความสามารถใหม่ ปรับซูม/ไฟให้อัตโนมัติ
 */
(function () {
  'use strict';
  const SLTS = (window.SLTS = window.SLTS || {});
  const LS = { flash: 'slts_cam_flash_mode', low: 'slts_cam_lowlight' };
  const lsGet = (k, d) => { try { return localStorage.getItem(k) || d; } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };

  const S = {
    track: null, caps: {}, hwZoom: false, zMin: 1, zMax: 3, zStep: 0.1,
    zoom: 1, torchOk: false, torchOn: false, expOk: false,
    flash: lsGet(LS.flash, 'off'), // off | on | auto
    low: lsGet(LS.low, 'off') === 'on',
    luma: -1, dark: false, gain: 1, expApplied: false,
    busy: false, queued: null, timer: null, ui: null,
  };
  const video = () => document.getElementById('videoPreview');
  const camOpen = () => { const m = document.getElementById('cameraModal'); return Boolean(m && !m.classList.contains('hidden')); };
  const APP = () => (typeof state !== 'undefined' ? state : window.state) || null; // state ของ app.js (ไม่ได้อยู่บน window)
  const stream = () => (APP() && APP().cameraStream) || null;
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  /** ส่งคำสั่งกล้องทีละคำสั่ง — มีคำสั่งใหม่ระหว่างรอ เก็บไว้เฉพาะคำสั่งล่าสุด */
  function applyAdv(obj) {
    const tr = S.track;
    if (!tr || tr.readyState !== 'live' || typeof tr.applyConstraints !== 'function') return Promise.resolve(false);
    if (S.busy) { S.queued = Object.assign(S.queued || {}, obj); return Promise.resolve(true); }
    S.busy = true;
    return timeout(tr.applyConstraints({ advanced: [obj] }), 1500).then(() => true).catch((e) => { console.warn('[CamZoom] applyConstraints', e && e.message); return false; })
      .finally(() => { S.busy = false; if (S.queued) { const q = S.queued; S.queued = null; applyAdv(q); } });
  }

  /** สตรีมใหม่ → อ่านความสามารถของกล้อง */
  function bindTrack() {
    const st = stream();
    const tr = st && st.getVideoTracks ? st.getVideoTracks()[0] : null;
    if (!tr || tr === S.track) return;
    S.track = tr; S.torchOn = false; S.expApplied = false; S.busy = false; S.queued = null;
    let caps = {};
    try { caps = (typeof tr.getCapabilities === 'function' && tr.getCapabilities()) || {}; } catch (_) { caps = {}; }
    S.caps = caps;
    const z = caps.zoom;
    if (z && typeof z.max === 'number' && z.max > (z.min || 1) + 0.05) {
      S.hwZoom = true; S.zMin = z.min || 1; S.zMax = Math.min(z.max, (z.min || 1) * 10); S.zStep = z.step > 0 ? Math.max(z.step, 0.05) : 0.1;
    } else { S.hwZoom = false; S.zMin = 1; S.zMax = 3; S.zStep = 0.1; } // ซูมดิจิทัลสูงสุด 3× (มากกว่านี้ภาพแตก)
    S.torchOk = Boolean(caps.torch === true || (Array.isArray(caps.torch) && caps.torch.includes(true)));
    S.expOk = Boolean(caps.exposureCompensation && typeof caps.exposureCompensation.max === 'number' && caps.exposureCompensation.max > 0);
    // คงระดับซูมเดิม (ภายในช่วงของกล้องใหม่)
    S.zoom = Math.min(S.zMax, Math.max(S.zMin, S.zoom || S.zMin));
    applyZoom(S.zoom, true);
    if (S.flash === 'on') setTorch(true);
    S.gain = 1; applyPreviewGain();
    render();
    loop();
  }

  function applyZoom(z, force) {
    z = Math.round(Math.min(S.zMax, Math.max(S.zMin, Number(z) || S.zMin)) * 100) / 100;
    if (!force && Math.abs(z - S.zoom) < 0.001) return;
    S.zoom = z;
    const v = video();
    if (S.hwZoom) {
      if (v) v.style.scale = '';
      applyAdv({ zoom: z });
    } else if (v) {
      v.style.scale = z > 1.001 ? String(z) : ''; // ซูมดิจิทัล: ขยายพรีวิว (ตัดภาพตอนบันทึกให้ตรงกัน)
    }
    renderZoom();
  }

  function setTorch(on) {
    if (!S.torchOk) return Promise.resolve(false);
    if (Boolean(on) === S.torchOn) return Promise.resolve(true);
    S.torchOn = Boolean(on);
    return applyAdv({ torch: Boolean(on) }).then((ok) => { if (!ok) S.torchOn = false; render(); return ok; });
  }

  /** ความสว่างเฉลี่ย (0-255) จากภาพย่อ */
  let probe = null;
  function measure() {
    const v = video();
    if (!v || !v.videoWidth || v.paused || v.readyState < 2) return -1;
    try {
      if (!probe) { probe = document.createElement('canvas'); probe.width = 32; probe.height = 24; }
      const c = probe.getContext('2d', { willReadFrequently: true });
      c.drawImage(v, 0, 0, 32, 24);
      const d = c.getImageData(0, 0, 32, 24).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      return sum / (d.length / 4);
    } catch (_) { return -1; }
  }

  /** โหมดเพิ่มแสง: ใช้ชดเชยแสงของกล้องถ้ารองรับ ไม่รองรับ → เพิ่มความสว่างพรีวิว + ภาพที่บันทึก */
  function applyPreviewGain() {
    const v = video(); if (!v) return;
    const g = (!S.expOk && S.low && S.gain > 1.05) ? S.gain : 1;
    v.style.filter = g > 1.05 ? `brightness(${g.toFixed(2)})` : '';
  }
  function lowLightTick(l) {
    if (!S.low) {
      if (S.expApplied) { S.expApplied = false; applyAdv({ exposureCompensation: 0 }); }
      if (S.gain !== 1) { S.gain = 1; applyPreviewGain(); }
      S.dark = false; return;
    }
    if (l < 0) return;
    if (S.expOk) {
      // ชดเชยแสงกล้อง: ค่าที่วัดได้รวมผลชดเชยแล้ว → เปิดเมื่อมืด ปิดเมื่อสว่างมากเท่านั้น (กันสลับไปมา)
      if (!S.expApplied && l < 60) { S.expApplied = true; S.dark = true; applyAdv({ exposureCompensation: Math.min(S.caps.exposureCompensation.max, Math.max(1, S.caps.exposureCompensation.max * 0.6)) }); }
      else if (S.expApplied && l > 175) { S.expApplied = false; S.dark = false; applyAdv({ exposureCompensation: 0 }); }
    } else {
      // วัดจากภาพก่อนปรับ (ไม่วนกลับ) — ค่อยๆ ปรับ ไม่กระพริบ
      const target = l < 70 ? Math.min(1.8, Math.max(1.15, 105 / Math.max(l, 20))) : (l > 90 ? 1 : S.gain);
      const next = S.gain + (target - S.gain) * 0.5;
      S.dark = target > 1.05;
      if (Math.abs(next - S.gain) > 0.04 || (target === 1 && S.gain !== 1)) { S.gain = target === 1 && Math.abs(next - 1) < 0.06 ? 1 : next; applyPreviewGain(); }
    }
    renderLow();
  }

  function loop() {
    const need = camOpen() && (S.low || S.flash === 'auto');
    if (!need) { if (S.timer) { clearInterval(S.timer); S.timer = null; } if (!S.low) lowLightTick(-1); return; }
    if (S.timer) return;
    S.timer = setInterval(() => {
      if (!camOpen()) { clearInterval(S.timer); S.timer = null; return; }
      if (document.hidden || (APP() && APP().isCameraStreamPaused)) return;
      bindTrack();
      if (!S.torchOn) S.luma = measure(); // ไฟเปิดอยู่ = ค่าที่วัดไม่ใช่แสงจริง
      lowLightTick(S.luma);
    }, 1000);
  }

  // ---------- การถ่ายภาพ ----------
  /** ก่อนถ่าย: แฟลชอัตโนมัติเมื่อมืด (เปิดไฟ รอแสงนิ่ง) — สูงสุด ~0.8 วิ ล้มเหลว = ถ่ายต่อปกติ */
  async function beforeCapture() {
    S.capTorch = false;
    try {
      bindTrack();
      if (S.flash !== 'auto' || !S.torchOk || S.torchOn) return;
      const l = measure(); if (l >= 0) S.luma = l;
      if (S.luma >= 0 && S.luma < 55) {
        if (await setTorch(true)) { S.capTorch = true; await new Promise((r) => setTimeout(r, 700)); }
      }
    } catch (_) {}
  }
  function afterCapture() {
    try { if (S.capTorch) { S.capTorch = false; setTorch(false); } } catch (_) {}
  }
  /** ซูมกล้อง/ไฟเปิดอยู่ → ใช้เฟรมพรีวิว (ได้ภาพตรงกับที่เห็น) */
  function skipHiRes() { return (S.hwZoom && S.zoom > S.zMin + 0.01) || S.torchOn; }
  /** ซูมดิจิทัล/เพิ่มความสว่าง → ตัด/ปรับภาพต้นฉบับก่อนใส่ลายน้ำ (คืน null = ใช้ภาพเดิม) */
  function prepareSource(src) {
    try {
      const dz = !S.hwZoom && S.zoom > 1.001 ? S.zoom : 1;
      const g = (!S.expOk && S.low && S.gain > 1.05) ? S.gain : 1;
      if (dz === 1 && g === 1) return null;
      const w = src.videoWidth || src.naturalWidth || src.width; const h = src.videoHeight || src.naturalHeight || src.height;
      if (!w || !h) return null;
      const sw = Math.max(16, Math.round(w / dz)); const sh = Math.max(16, Math.round(h / dz));
      const c = document.createElement('canvas'); c.width = sw; c.height = sh;
      const ctx = c.getContext('2d');
      if (g !== 1) ctx.filter = `brightness(${g.toFixed(2)})`;
      ctx.drawImage(src, Math.round((w - sw) / 2), Math.round((h - sh) / 2), sw, sh, 0, 0, sw, sh);
      return c;
    } catch (e) { console.warn('[CamZoom] prepareSource', e); return null; }
  }

  // ---------- UI ----------
  const FLASH = { off: ['fa-bolt-lightning', 'ปิด', 'แฟลช: ปิด'], on: ['fa-bolt', 'เปิด', 'แฟลช: เปิดไฟค้าง'], auto: ['fa-bolt', 'A', 'แฟลช: อัตโนมัติเมื่อแสงน้อย'] };
  const fmt = (z) => (S.hwZoom ? z / (S.zMin || 1) : z).toFixed(1) + '×';
  function build() {
    if (S.ui || !document.getElementById('cameraModal')) return;
    const bar = document.createElement('div');
    bar.id = 'sltsZoomBar'; bar.className = 'slts-zoombar';
    bar.innerHTML = `
      <button type="button" class="zb-flash" data-a="flash" aria-label="แฟลช"><i class="fa-solid fa-bolt"></i><b></b></button>
      <button type="button" class="zb-step" data-a="minus" aria-label="ซูมออก">−</button>
      <div class="zb-track"><input type="range" class="zb-range" min="0" max="1000" step="1" value="0" aria-label="ระดับซูม"><span class="zb-val">1.0×</span></div>
      <button type="button" class="zb-step" data-a="plus" aria-label="ซูมเข้า">+</button>
      <button type="button" class="zb-low" data-a="low" aria-label="เพิ่มแสงอัตโนมัติ"><i class="fa-solid fa-sun"></i><b>Auto</b></button>`;
    const ctr = document.getElementById('cameraControlsContainer');
    if (ctr && ctr.parentNode) ctr.parentNode.insertBefore(bar, ctr); else document.getElementById('cameraModal').appendChild(bar);
    const range = bar.querySelector('.zb-range');
    // ตัวเลื่อนแบบลอการิทึม (ช่วงซูมต่ำละเอียดกว่า)
    const toZ = (p) => S.zMin * Math.pow(S.zMax / S.zMin, p / 1000);
    const toP = (z) => Math.round(1000 * Math.log(z / S.zMin) / Math.log(S.zMax / S.zMin));
    S.toP = toP;
    let raf = 0;
    range.addEventListener('input', () => { const z = toZ(Number(range.value)); cancelAnimationFrame(raf); raf = requestAnimationFrame(() => applyZoom(z)); }, { passive: true });
    const stepZ = (dir) => {
      const steps = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((x) => x * (S.hwZoom ? S.zMin : 1)).filter((x) => x >= S.zMin - 1e-6 && x <= S.zMax + 1e-6);
      if (!steps.includes(S.zMax)) steps.push(S.zMax);
      let z = S.zoom;
      if (dir > 0) z = steps.find((x) => x > S.zoom + 0.05) || S.zMax; else z = [...steps].reverse().find((x) => x < S.zoom - 0.05) || S.zMin;
      applyZoom(z);
    };
    let hold = null;
    const startHold = (dir) => { stopHold(); hold = setTimeout(function rep() { applyZoom(S.zoom * (dir > 0 ? 1.06 : 1 / 1.06)); hold = setTimeout(rep, 90); }, 420); };
    const stopHold = () => { if (hold) clearTimeout(hold); hold = null; };
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-a]'); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      const a = b.dataset.a;
      if (a === 'minus') stepZ(-1);
      else if (a === 'plus') stepZ(1);
      else if (a === 'flash') cycleFlash();
      else if (a === 'low') { S.low = !S.low; lsSet(LS.low, S.low ? 'on' : 'off'); toast(S.low ? 'เพิ่มแสงอัตโนมัติเมื่อแสงน้อย: เปิด' : 'เพิ่มแสงอัตโนมัติ: ปิด'); loop(); lowLightTick(S.low ? measure() : -1); renderLow(); }
    });
    bar.querySelectorAll('.zb-step').forEach((b) => {
      const dir = b.dataset.a === 'plus' ? 1 : -1;
      b.addEventListener('pointerdown', () => startHold(dir), { passive: true });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => b.addEventListener(ev, stopHold, { passive: true }));
    });
    // แตะสองครั้งที่ตัวเลข → กลับ 1×
    bar.querySelector('.zb-val').addEventListener('dblclick', () => applyZoom(S.zMin));
    S.ui = bar;
    render();
  }
  function cycleFlash() {
    if (!S.torchOk) { toast(S.track ? 'กล้องนี้ไม่รองรับไฟแฟลช' : 'กล้องยังไม่พร้อม'); return; }
    S.flash = S.flash === 'off' ? 'on' : S.flash === 'on' ? 'auto' : 'off';
    lsSet(LS.flash, S.flash);
    setTorch(S.flash === 'on');
    toast(FLASH[S.flash][2]);
    loop(); render();
  }
  function toast(t) { try { Swal.fire({ toast: true, position: 'top', timer: 1400, showConfirmButton: false, title: t }); } catch (_) {} }
  function renderZoom() {
    const b = S.ui; if (!b) return;
    const r = b.querySelector('.zb-range'); if (r && S.toP && document.activeElement !== r) r.value = String(S.toP(S.zoom));
    const v = b.querySelector('.zb-val'); if (v) v.textContent = fmt(S.zoom);
    b.classList.toggle('zoomed', S.zoom > S.zMin + 0.01);
  }
  function renderLow() {
    const b = S.ui && S.ui.querySelector('.zb-low'); if (!b) return;
    b.classList.toggle('on', S.low); b.classList.toggle('active', S.low && S.dark);
    b.title = S.low ? (S.dark ? 'แสงน้อย — กำลังเพิ่มแสง' : 'เพิ่มแสงอัตโนมัติ: เปิด') : 'เพิ่มแสงอัตโนมัติ: ปิด';
  }
  function render() {
    const b = S.ui; if (!b) return;
    const f = b.querySelector('.zb-flash'); const m = FLASH[S.flash] || FLASH.off;
    f.querySelector('i').className = 'fa-solid ' + m[0]; f.querySelector('b').textContent = m[1];
    f.classList.toggle('on', S.flash !== 'off'); f.classList.toggle('lit', S.torchOn); f.classList.toggle('na', !S.torchOk);
    f.title = S.torchOk ? m[2] : 'กล้องนี้ไม่รองรับไฟแฟลช';
    renderZoom(); renderLow();
  }

  function init() {
    build();
    const v = video();
    if (v && !v.dataset.czBound) {
      v.dataset.czBound = '1';
      // สตรีมใหม่เริ่มเล่น (เปิดกล้อง/สลับกล้อง/กลับหน้ากล้อง) → ตรวจความสามารถใหม่
      ['playing', 'loadedmetadata'].forEach((ev) => v.addEventListener(ev, () => setTimeout(() => { try { bindTrack(); loop(); } catch (_) {} }, 150)));
    }
    // หน้ากล้องเปิด/ปิด → เริ่ม/หยุดตัววัดแสง
    const m = document.getElementById('cameraModal');
    if (m && !m.dataset.czObs) {
      m.dataset.czObs = '1';
      new MutationObserver(() => { try { if (camOpen()) bindTrack(); loop(); } catch (_) {} }).observe(m, { attributes: true, attributeFilter: ['class'] });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  SLTS.camzoom = { beforeCapture, afterCapture, skipHiRes, prepareSource, setZoom: applyZoom, state: S, _bind: bindTrack, _tick: lowLightTick };
})();
