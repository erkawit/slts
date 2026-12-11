/**
 * v2.12.0: ระบุพิกัดส่งหมายเอง (ไม่ต้องแนบภาพ) — ใช้ได้ทั้งแผนที่เว็บและมือถือ
 * - วางพิกัด "17.41, 102.78" หรือลิงก์ Google Maps
 * - แตะ/ลากหมุดบนแผนที่ย่อ
 * - ใช้ตำแหน่งปัจจุบัน (GPS)
 * บันทึกที่รายการจ่ายหมาย (sr_issued.pin_lat/pin_lng) → ทุกเครื่องเห็นหมุดเดียวกัน และใช้คำนวณเส้นทาง
 */
(function () {
  'use strict';
  const S = () => (typeof state !== 'undefined' ? state : window.state);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const okTH = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && lat > 5 && lat < 21 && lng > 97 && lng < 106;

  /** แปลงข้อความ → พิกัด: "17.41,102.78", "17.41 102.78", ลิงก์ Google Maps (@lat,lng / q=lat,lng / !3dlat!4dlng) */
  function parseCoord(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i, /(-?\d{1,2}\.\d+)\s*[,\s]\s*(-?\d{2,3}\.\d+)/];
    for (const re of pats) {
      const m = t.match(re);
      if (m) {
        let a = parseFloat(m[1]); let b = parseFloat(m[2]);
        if (okTH(b, a) && !okTH(a, b)) [a, b] = [b, a]; // สลับ lng,lat
        if (okTH(a, b)) return { lat: a, lng: b };
      }
    }
    // เลขทศนิยม 2 ตัวแรกในข้อความ (สลับลำดับได้)
    const nums = (t.match(/-?\d+\.\d+/g) || []).map(parseFloat);
    if (nums.length >= 2) { if (okTH(nums[0], nums[1])) return { lat: nums[0], lng: nums[1] }; if (okTH(nums[1], nums[0])) return { lat: nums[1], lng: nums[0] }; }
    return null;
  }

  function persist() {
    const st = S();
    try { if (typeof saveCurrentRouteStopsHistory === 'function') saveCurrentRouteStopsHistory(st.currentRouteStops); } catch (_) {}
  }

  async function refreshViews() {
    const mobile = typeof sltsMobileLogic === 'function' && sltsMobileLogic();
    try {
      if (mobile) {
        await window.sltsEnsureMobileIssuedRoute({ fresh: true });
        window.sltsRefreshMobileRouteView();
      } else {
        await window.sltsSyncIssuedIntoMap({ fresh: true });
      }
    } catch (_) {}
  }

  /** ปรับจุดในตารางทันที (ไม่รอซิงค์) */
  function applyLocal(issuedId, lat, lng) {
    const st = S();
    (st.currentRouteStops || []).forEach((s) => {
      if (!s || s.issuedId !== issuedId) return;
      if (lat == null) { s.manualPin = false; s.__pinSig = '__cleared'; return; }
      Object.assign(s, { lat, lng, hasCoords: true, unpinned: false, isMatched: true, matchType: 'exact', matchNote: 'พิกัดที่ระบุเอง', manualPin: true, approx: false, approxLevel: '', imageUrl: '', userPinned: false, __pinSig: `${lat},${lng}` });
    });
    persist();
  }

  window.sltsOpenManualPin = async function (index) {
    const st = S();
    const stop = (st.currentRouteStops || [])[index];
    if (!stop) return;
    if (!(stop.source === 'issued' && stop.issuedId)) {
      return Swal.fire({ icon: 'info', title: 'ระบุพิกัดได้เฉพาะรายการจ่ายหมาย', text: 'จุดนี้ไม่ได้มาจากบัญชีจ่ายหมาย' });
    }
    const IR = window.SLTS && SLTS.issuedRoute;
    if (!IR || !IR.setPin) return;
    const has = Number(stop.lat) > 0 && Number(stop.lng) > 0;
    const start = st.routeStartLocation || { lat: 17.4138, lng: 102.7872 };
    const center = has ? [Number(stop.lat), Number(stop.lng)] : [Number(start.lat) || 17.4138, Number(start.lng) || 102.7872];
    const initVal = stop.manualPin && has ? `${Number(stop.lat).toFixed(6)}, ${Number(stop.lng).toFixed(6)}` : '';
    const note = stop.manualPin ? 'พิกัดที่ระบุไว้' : stop.matchType === 'approx' ? `หมุดตอนนี้: ${stop.matchNote || 'พิกัดโดยประมาณ'}` : has ? `หมุดตอนนี้: ${stop.matchNote || 'จากประวัติ'}` : 'ยังไม่มีหมุด';
    const loc = typeof getStopDisplayLocationText === 'function' ? getStopDisplayLocationText(stop) : (stop.locationText || '');
    let map = null; let marker = null;

    const res = await Swal.fire({
      title: 'ระบุพิกัดส่งหมาย',
      customClass: { popup: 'slts-mpin-popup' },
      html: `<div class="slts-mpinbox">
        <div class="mp-head"><b>${esc(stop.caseNumber)}</b>${stop.recipient ? ` · ${esc(stop.recipient)}` : ''}<div>${esc(loc)}</div><small>${esc(note)}</small></div>
        <div id="sltsMpinMap" class="mp-map"></div>
        <div class="mp-hint">แตะบนแผนที่ หรือลากหมุด เพื่อวางตำแหน่ง</div>
        <div class="mp-row">
          <input id="sltsMpinInput" class="swal2-input" placeholder="วางพิกัด เช่น 17.414400, 102.788100 หรือลิงก์ Google Maps" value="${esc(initVal)}">
          <button type="button" id="sltsMpinGps" class="mp-gps" title="ใช้ตำแหน่งปัจจุบัน"><i class="fa-solid fa-location-crosshairs"></i> ตำแหน่งปัจจุบัน</button>
        </div>
        <div id="sltsMpinMsg" class="mp-msg"></div>
      </div>`,
      showCancelButton: true,
      showDenyButton: Boolean(stop.manualPin),
      confirmButtonText: '<i class="fa-solid fa-floppy-disk"></i> บันทึกพิกัด',
      denyButtonText: 'ล้างพิกัดที่ระบุ',
      cancelButtonText: 'ยกเลิก',
      focusConfirm: false,
      didOpen: () => {
        const input = document.getElementById('sltsMpinInput');
        const msg = document.getElementById('sltsMpinMsg');
        const setPoint = (lat, lng, fromInput) => {
          if (!map) return;
          if (!marker) { marker = L.marker([lat, lng], { draggable: true }).addTo(map); marker.on('dragend', () => { const p = marker.getLatLng(); setPoint(p.lat, p.lng); }); } else marker.setLatLng([lat, lng]);
          if (!fromInput) input.value = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
          msg.textContent = '';
        };
        try {
          if (typeof L !== 'undefined') {
            map = L.map('sltsMpinMap', { zoomControl: true, attributionControl: false }).setView(center, has ? 16 : 12);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
            if (has && !stop.manualPin) L.circleMarker(center, { radius: 7, color: '#6b7280', fillColor: '#9ca3af', fillOpacity: 0.7, weight: 2 }).addTo(map).bindTooltip('หมุดเดิม');
            if (stop.manualPin && has) setPoint(center[0], center[1], true);
            map.on('click', (e) => setPoint(e.latlng.lat, e.latlng.lng));
            setTimeout(() => map.invalidateSize(), 120);
          } else document.getElementById('sltsMpinMap').style.display = 'none';
        } catch (_) { document.getElementById('sltsMpinMap').style.display = 'none'; }
        input.addEventListener('input', () => {
          const c = parseCoord(input.value);
          if (c) { setPoint(c.lat, c.lng, true); if (map) map.setView([c.lat, c.lng], Math.max(map.getZoom(), 16)); }
        });
        document.getElementById('sltsMpinGps').addEventListener('click', () => {
          msg.textContent = 'กำลังหาตำแหน่ง…';
          const done = (lat, lng) => { setPoint(lat, lng); if (map) map.setView([lat, lng], 17); };
          const fail = () => { msg.textContent = 'หาตำแหน่งไม่ได้ — ตรวจสอบการอนุญาตตำแหน่ง (GPS)'; };
          const Geo = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.Geolocation;
          if (Geo && Capacitor.isNativePlatform && Capacitor.isNativePlatform()) {
            Geo.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000 }).then((p) => done(p.coords.latitude, p.coords.longitude)).catch(fail);
          } else if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition((p) => done(p.coords.latitude, p.coords.longitude), fail, { enableHighAccuracy: true, timeout: 15000 });
          } else fail();
        });
      },
      willClose: () => { try { if (map) map.remove(); } catch (_) {} },
      preConfirm: () => {
        const c = parseCoord(document.getElementById('sltsMpinInput').value);
        if (!c) { Swal.showValidationMessage('ระบุพิกัดในประเทศไทย เช่น 17.414400, 102.788100 หรือแตะบนแผนที่'); return false; }
        return c;
      },
    });
    if (!res.isConfirmed && !res.isDenied) return;
    if (!navigator.onLine) return Swal.fire({ icon: 'warning', title: 'ต้องเชื่อมต่ออินเทอร์เน็ต', text: 'การบันทึกพิกัดต้องออนไลน์' });
    try {
      Swal.fire({ title: 'กำลังบันทึก…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      if (res.isDenied) { await IR.setPin(stop.issuedId, null, null); applyLocal(stop.issuedId, null); }
      else { await IR.setPin(stop.issuedId, res.value.lat, res.value.lng); applyLocal(stop.issuedId, res.value.lat, res.value.lng); }
      await refreshViews();
      Swal.fire({ toast: true, position: 'top', timer: 3000, showConfirmButton: false, icon: 'success', title: res.isDenied ? 'ล้างพิกัดที่ระบุแล้ว' : 'บันทึกพิกัดส่งหมายแล้ว', text: 'ใช้คำนวณเส้นทางเดินหมายทันที' });
    } catch (e) {
      Swal.fire({ icon: 'error', title: 'บันทึกพิกัดไม่สำเร็จ', text: e.message || String(e) });
    }
  };
  window.sltsParsePinCoord = parseCoord;
})();
