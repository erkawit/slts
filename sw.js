/**
 * sw.js - Service Worker for Offline-First PWA Support
 * ระบบจัดเก็บข้อมูลพิกัดส่งหมาย - ศาลจังหวัดอุดรธานี
 *
 * v2.0:
 *  - ชื่อแคชผูกกับเลขเวอร์ชัน (build-public.js แทนค่า __APP_VERSION__) → อัปเดตแล้วล้างแคชเก่าเอง
 *  - ไม่แคช /api/* (ข้อมูลส่วนบุคคล + ต้องสดเสมอ)
 *  - แคชไลบรารีจาก CDN (Tailwind, SweetAlert2, Leaflet, FontAwesome ...) แบบ opaque ได้
 *    (เดิมไม่แคช → เปิดแอปตอนไม่มีเน็ตแล้วหน้าจอพัง)
 */

const APP_VERSION = '__APP_VERSION__';
const CACHE_NAME = 'slts-court-cache-' + APP_VERSION;
const CDN_CACHE = 'slts-cdn-cache-v1';

const STATIC_ASSETS = [
  './',
  'app',
  'guide',
  'site/site.css',
  'site/site.js',
  'site/guide.js',
  'site/fonts/Anuphan-Regular.woff2',
  'site/fonts/Anuphan-SemiBold.woff2',
  'site/fonts/Anuphan-Bold.woff2',
  'manifest.json',
  'version.json',
  'css/style.css',
  'css/simple-view.css',
  'css/official.css',
  'css/pc-theme.css',
  'css/manual.css',
  'css/app-v27.css',
  'js/config.js',
  'js/slts-core.js',
  'js/slts-geo.js',
  'js/slts-features.js',
  'js/slts-issued-route.js',
  'js/slts-manual-pin.js',
  'js/slts-camzoom.js',
  'js/slts-field-report.js',
  'js/slts-web-parity.js',
  'js/slts-route-screen.js',
  'js/slts-photo-audit.js',
  'js/slts-fullscreen.js',
  'js/slts-dialog.js',
  'js/slts-permissions.js',
  'js/slts-lifecycle.js',
  'js/slts-ios.js',
  'js/report-logic.js',
  'js/report-receipt.js',
  'js/report-docx.js',
  'js/report-xlsx.js',
  'js/report-exports.js',
  'js/slts-report.js',
  'js/slts-mobile-import.js',
  'js/pc-sidebar.js',
  'js/slts-apk-download.js',
  'js/slts-app-update.js',
  'js/slts-manual.js',
  'manual/manual.json',
  'js/app.js',
  'js/data.js',
  'js/watermark.js',
  'js/compass.js',
  'js/map.js',
  'js/vendor/qrcode.js',
  'js/vendor/jsQR.js',
  'img/logo.png',
  'img/favicon-32.png',
  'img/icon-192.png',
  'favicon.ico'
];

const CDN_HOSTS = [
  'cdn.tailwindcss.com', 'code.jquery.com', 'cdn.datatables.net', 'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net', 'unpkg.com', 'cdn.sheetjs.com'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS).catch((err) => {
      console.warn('[Service Worker] Pre-cache warning:', err);
    }))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(
      names.map((name) => {
        if (name !== CACHE_NAME && name !== CDN_CACHE && name !== 'slts-offline-backup' && name !== 'slts-photos') {
          return caches.delete(name);
        }
        return null;
      })
    )).then(() => self.clients.claim())
  );
});

const PHOTO_CACHE = 'slts-photos';
const PHOTO_CACHE_MAX = 400; // จำนวนภาพสูงสุดในเครื่อง (เก่าสุดถูกลบก่อน)
async function trimPhotoCache(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - PHOTO_CACHE_MAX; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // v2.19: ภาพส่งหมาย (/api/photo) — แคชในเครื่องตามรหัสภาพ (ไม่รวมบัตรผ่าน k=) เปิดซ้ำได้ทันที/ดูออฟไลน์ได้
  //        ล้างทิ้งเมื่อออกจากระบบ (หน้าเว็บสั่ง caches.delete('slts-photos'))
  if (url.origin === self.location.origin && url.pathname === '/api/photo' && url.searchParams.get('f') && !url.searchParams.get('download')) {
    const key = new Request(self.location.origin + '/api/photo?f=' + encodeURIComponent(url.searchParams.get('f')));
    event.respondWith(caches.open(PHOTO_CACHE).then(async (cache) => {
      const hit = await cache.match(key);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.status === 200 && /^image\//.test(res.headers.get('content-type') || '')) cache.put(key, res.clone()).then(() => trimPhotoCache(cache)).catch(() => {});
      return res;
    }));
    return;
  }

  // ไม่ยุ่งกับ API ของระบบ, Apps Script และไฟล์ภาพจาก Google
  if (url.pathname.startsWith('/api/') || url.hostname.includes('script.google.com') ||
      url.hostname.includes('googleusercontent.com') || url.hostname.includes('tile') ||
      url.hostname.includes('openstreetmap') || url.hostname.includes('arcgisonline')) {
    return;
  }

  // ไลบรารีจาก CDN: ใช้แคชก่อน (stale-while-revalidate) รองรับ opaque response
  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(
      caches.open(CDN_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const network = fetch(req).then((res) => {
          if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
          return res;
        }).catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // ไฟล์ของแอป: Network-First แล้วใช้แคชเมื่อออฟไลน์
  event.respondWith(
    fetch(req).then((res) => {
      if (res && res.status === 200) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      if (req.mode === 'navigate') return caches.match('app');
      return undefined;
    }))
  );
});

// Background Sync: แจ้งหน้าเว็บให้เริ่มส่งคิวเมื่อกลับมาออนไลน์
self.addEventListener('sync', (event) => {
  if (event.tag === 'slts-sync-queue') {
    event.waitUntil(notifyClientsToProcessQueue());
  }
});

async function notifyClientsToProcessQueue() {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach((client) => client.postMessage({ type: 'TRIGGER_BACKGROUND_QUEUE' }));
  } catch (err) {
    console.warn('[Service Worker] Background sync notification error:', err);
  }
}
