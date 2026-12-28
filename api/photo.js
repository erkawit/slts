/**
 * api/photo.js — แสดงไฟล์ภาพ (v2.19: ต้องเข้าสู่ระบบ + ถอดรหัสที่เซิร์ฟเวอร์)
 *
 *   GET /api/photo?f=db-<id>-<token>      ภาพใน Neon (เข้ารหัส AES-256-GCM)
 *   GET /api/photo?f=gd-<driveId>-<sig>   ภาพใน Google Drive (เข้ารหัส, ไฟล์ส่วนตัว) — อ่านผ่าน Apps Script
 *   GET /api/photo?f=<driveId>            ภาพเดิมใน Google Drive (ก่อนเข้ารหัส) — อ่านผ่าน Apps Script เช่นกัน
 *
 * สิทธิ์ดูภาพ (อย่างใดอย่างหนึ่ง): คุกกี้ slts_ph (เว็บ) · พารามิเตอร์ k=<บัตรผ่าน> (แอป) · Authorization: Bearer <token>
 * ไม่มีสิทธิ์ → เปิดในเบราว์เซอร์ตรง ๆ จะพาไปหน้า /photo-view.html (ให้เข้าสู่ระบบก่อน) · คำขอจาก <img> ได้ 401
 */
const photos = require('../lib/photos');
const pc = require('../lib/photo-crypto');
const drive = require('../lib/drive');
const auth = require('../lib/auth');
const db = require('../lib/db');

// ผลตรวจผู้ใช้ (ยังใช้งานอยู่ / token_version) แคช 60 วินาที — ไม่ต้องถามฐานข้อมูลทุกภาพ
const userCache = new Map();
async function userOk(u, v) {
  const key = `${u}|${v}`;
  const c = userCache.get(key);
  if (c && Date.now() - c.at < 60_000) return c.ok;
  let ok = false;
  try {
    const { rows } = await db.query('SELECT token_version FROM app_users WHERE username = $1 AND disabled = FALSE', [u]);
    ok = Boolean(rows[0]) && Number(rows[0].token_version) === Number(v);
  } catch (_) { ok = false; }
  userCache.set(key, { ok, at: Date.now() });
  if (userCache.size > 500) userCache.delete(userCache.keys().next().value);
  return ok;
}
function cookieOf(req, name) {
  const m = String((req.headers && req.headers.cookie) || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}
async function authorized(req, q) {
  const t = pc.readTicket(q.k) || pc.readTicket(cookieOf(req, 'slts_ph'));
  if (t) return userOk(t.u, t.v);
  const h = String((req.headers && req.headers.authorization) || '');
  const claims = h.startsWith('Bearer ') ? auth.readToken(h.slice(7)) : null;
  return claims ? userOk(claims.u, claims.v) : false;
}
const RAW_DRIVE_RE = /^[A-Za-z0-9_-]{20,120}$/;

function send(res, status, text) {
  res.statusCode = status; res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(text);
}

module.exports = async function photo(req, res) {
  try {
    const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    const f = String(q.f || '');
    res.setHeader('Access-Control-Allow-Origin', '*'); // แอป (คนละโดเมน) ใช้ k= — ไม่ส่งคุกกี้ข้ามโดเมน
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Vary', 'Cookie, Authorization');
    if (!f) return send(res, 400, 'missing f');

    if (!(await authorized(req, q))) {
      const accept = String((req.headers && req.headers.accept) || '');
      const mode = String((req.headers && req.headers['sec-fetch-dest']) || '');
      if (mode === 'document' || (!mode && /text\/html/.test(accept))) {
        res.statusCode = 302; res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Location', `/photo-view.html?f=${encodeURIComponent(f)}`);
        return res.end();
      }
      return send(res, 401, 'login required');
    }

    let buf = null; let etag = ''; let fileName = 'photo.jpg'; let immutable = true;
    if (photos.isDbFileId(f)) {
      const head = await photos.getPhoto(f, { withData: false });
      if (!head) return send(res, 404, 'not found');
      etag = head.etag; immutable = head.kind === 'token'; fileName = head.file_name || fileName;
      if (String(req.headers['if-none-match'] || '') === etag) {
        res.statusCode = 304; res.setHeader('ETag', etag); res.setHeader('Cache-Control', immutable ? 'private, max-age=31536000, immutable' : 'private, no-cache'); return res.end();
      }
      const row = await photos.getPhoto(f);
      if (!row) return send(res, 404, 'not found');
      buf = row.data;
    } else {
      const driveId = pc.parseDriveFileId(f) || (RAW_DRIVE_RE.test(f) ? f : '');
      if (!driveId) return send(res, 404, 'not found');
      etag = `"d-${driveId.slice(-24)}"`;
      if (String(req.headers['if-none-match'] || '') === etag) {
        res.statusCode = 304; res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, max-age=31536000, immutable'); return res.end();
      }
      if (!drive.bridgeConfigured()) return send(res, 404, 'not found');
      buf = await drive.readDriveImage(driveId);
      if (!buf) {
        // Apps Script ยังไม่ได้อัปเดต (ไม่มี drive_get) — ภาพเดิมที่ยังแชร์อยู่: ส่งต่อไป Google ชั่วคราว
        if (pc.parseDriveFileId(f)) return send(res, 503, 'drive bridge outdated');
        res.statusCode = 302; res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Location', `https://lh3.googleusercontent.com/d/${driveId}=w1600`);
        return res.end();
      }
    }
    const mime = pc.sniffMime(buf);
    if (mime === 'application/octet-stream') return send(res, 415, 'not an image');
    res.statusCode = 200;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', immutable ? 'private, max-age=31536000, immutable' : 'private, no-cache');
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', buf.length);
    if (q.download) res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName.replace(/\.slts\.enc$/, '.jpg'))}`);
    res.end(buf);
  } catch (e) {
    console.error('[api/photo]', e && e.message);
    send(res, 500, 'error');
  }
};
module.exports._internal = { authorized, cookieOf };
