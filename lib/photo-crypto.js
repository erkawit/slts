/**
 * lib/photo-crypto.js — เข้ารหัส/ถอดรหัสไฟล์ภาพ (AES-256-GCM) และบัตรผ่านดูภาพ (photo ticket)
 *
 * ไฟล์ที่เข้ารหัส:  "SLTSENC1" (8) | iv (12) | tag (16) | ciphertext
 *  - ไฟล์ที่ไม่มีหัว SLTSENC1 = ภาพเดิมที่ยังไม่เข้ารหัส → ส่งต่อตามเดิม (อ่านย้อนหลังได้)
 *  - กุญแจ: PHOTO_ENC_KEY (32 ไบต์ เป็น base64 หรือ hex 64 ตัว) — ไม่ตั้ง → ได้มาจาก SESSION_SECRET ด้วย HKDF
 *    (SESSION_SECRET ห้ามเปลี่ยน — ถ้าเปลี่ยน ภาพที่เข้ารหัสด้วยกุญแจสำรองจะเปิดไม่ได้; ตั้ง PHOTO_ENC_KEY แยกจะปลอดภัยกว่า)
 *
 * บัตรผ่านดูภาพ: ph1.<base64url(username|exp)>.<hmac 22 ตัว>
 *  - ออกให้ผู้ที่ล็อกอินแล้วเท่านั้น อายุ 7 วัน — แนบเป็นคุกกี้ HttpOnly (เว็บ) หรือพารามิเตอร์ k= (แอป)
 *  - ไม่มีบัตรผ่าน → /api/photo ไม่ส่งภาพ (ลิงก์ภาพหลุดออกไปก็เปิดดูไม่ได้)
 */
const crypto = require('crypto');

const MAGIC = Buffer.from('SLTSENC1');
const TICKET_TTL_SEC = 7 * 24 * 3600;

function baseSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) return process.env.SESSION_SECRET;
  if (!process.env.DATABASE_URL) throw new Error('SESSION_SECRET is not configured');
  return crypto.createHash('sha256').update('slts-session:' + process.env.DATABASE_URL).digest('hex');
}
const derived = {};
function derive(label) {
  if (!derived[label]) derived[label] = Buffer.from(crypto.hkdfSync('sha256', baseSecret(), 'slts-photo-v1', label, 32));
  return derived[label];
}
function encKey() {
  const raw = String(process.env.PHOTO_ENC_KEY || '').trim();
  if (raw) {
    const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (buf.length === 32) return buf;
    throw new Error('PHOTO_ENC_KEY ต้องเป็นกุญแจ 32 ไบต์ (base64 หรือ hex 64 ตัว)');
  }
  return derive('enc');
}

const isEncrypted = (buf) => Buffer.isBuffer(buf) && buf.length > 36 && buf.subarray(0, 8).equals(MAGIC);

function encrypt(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), ct]);
}
/** ถอดรหัส — ไฟล์ที่ไม่ได้เข้ารหัสคืนค่าเดิม; ไฟล์ถูกแก้ไข/กุญแจผิด → throw */
function decrypt(buf) {
  if (!isEncrypted(buf)) return buf;
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), buf.subarray(8, 20));
  d.setAuthTag(buf.subarray(20, 36));
  return Buffer.concat([d.update(buf.subarray(36)), d.final()]);
}

/** ชนิดไฟล์จากเนื้อไฟล์ (หลังถอดรหัส) */
function sniffMime(buf) {
  if (!buf || buf.length < 12) return 'application/octet-stream';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 6).toString() === 'GIF87a' || buf.subarray(0, 6).toString() === 'GIF89a') return 'image/gif';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  return 'application/octet-stream';
}

// ---------- ลายเซ็นรหัสไฟล์ Drive (gd-<driveId>-<sig>) — กันการขอไฟล์ Drive อื่นผ่านระบบ ----------
function signDriveId(id) {
  return crypto.createHmac('sha256', derive('drive-id')).update(String(id)).digest('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
}
function driveFileId(driveId) { return `gd-${driveId}-${signDriveId(driveId)}`; }
/** คืน driveId ถ้า fileId แบบ gd- ถูกต้อง */
function parseDriveFileId(fileId) {
  const m = String(fileId || '').match(/^gd-([A-Za-z0-9_-]{10,120})-([A-Za-z0-9]{16})$/);
  if (!m) return null;
  const a = Buffer.from(signDriveId(m[1])); const b = Buffer.from(m[2]);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? m[1] : null;
}

// ---------- บัตรผ่านดูภาพ ----------
function ticketSig(payload) {
  return crypto.createHmac('sha256', derive('ticket')).update(payload).digest('base64url').slice(0, 22);
}
function signTicket(username, tokenVersion) {
  const exp = Math.floor(Date.now() / 1000) + TICKET_TTL_SEC;
  const payload = Buffer.from(`${username}|${tokenVersion || 1}|${exp}`).toString('base64url');
  return { ticket: `ph1.${payload}.${ticketSig(payload)}`, exp };
}
/** คืน { u, v, exp } หรือ null */
function readTicket(t) {
  const m = String(t || '').match(/^ph1\.([A-Za-z0-9_-]{4,200})\.([A-Za-z0-9_-]{22})$/);
  if (!m) return null;
  const a = Buffer.from(ticketSig(m[1])); const b = Buffer.from(m[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const [u, v, exp] = Buffer.from(m[1], 'base64url').toString('utf8').split('|');
  if (!u || !(Number(exp) > Date.now() / 1000)) return null;
  return { u, v: Number(v) || 1, exp: Number(exp) };
}

module.exports = { MAGIC, TICKET_TTL_SEC, isEncrypted, encrypt, decrypt, sniffMime, driveFileId, parseDriveFileId, signTicket, readTicket };
