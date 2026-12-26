/**
 * tests/security.test.js — v2.19: การเข้ารหัสภาพ / บัตรผ่านดูภาพ / ลายเซ็นรหัสไฟล์ Drive
 */
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-secret-0123456789abcdef';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const pc = require('../lib/photo-crypto');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(5000)]);

test('เข้ารหัสแล้วถอดรหัสได้ไฟล์เดิม และไฟล์เข้ารหัสไม่มีเนื้อภาพเดิม', () => {
  const enc = pc.encrypt(JPEG);
  assert.ok(pc.isEncrypted(enc));
  assert.ok(!enc.subarray(0, 64).includes(Buffer.from([0xff, 0xd8, 0xff])), 'ไม่มีหัวไฟล์ JPEG ในไฟล์เข้ารหัส');
  assert.deepStrictEqual(pc.decrypt(enc), JPEG);
  assert.notDeepStrictEqual(pc.encrypt(JPEG), enc, 'iv สุ่มทุกครั้ง');
});

test('ไฟล์เดิมที่ไม่ได้เข้ารหัส อ่านได้ตามเดิม', () => {
  assert.deepStrictEqual(pc.decrypt(JPEG), JPEG);
});

test('ไฟล์เข้ารหัสที่ถูกแก้ไข → ถอดรหัสไม่ผ่าน (GCM auth tag)', () => {
  const enc = pc.encrypt(JPEG);
  enc[enc.length - 10] ^= 0x01;
  assert.throws(() => pc.decrypt(enc));
});

test('PHOTO_ENC_KEY ผิด → เปิดไฟล์ที่เข้ารหัสด้วยกุญแจอื่นไม่ได้', () => {
  const enc = pc.encrypt(JPEG);
  process.env.PHOTO_ENC_KEY = crypto.randomBytes(32).toString('base64');
  try {
    // กุญแจจาก env ใช้แทนกุญแจสำรอง → ถอดรหัสไม่ผ่าน
    assert.throws(() => pc.decrypt(enc));
    const enc2 = pc.encrypt(JPEG);
    assert.deepStrictEqual(pc.decrypt(enc2), JPEG);
  } finally { delete process.env.PHOTO_ENC_KEY; }
});

test('บัตรผ่านดูภาพ: ถูกต้อง / ปลอม / หมดอายุ', () => {
  const t = pc.signTicket('somchai', 3);
  const r = pc.readTicket(t.ticket);
  assert.strictEqual(r.u, 'somchai'); assert.strictEqual(r.v, 3);
  // แก้ชื่อผู้ใช้ในบัตร → ลายเซ็นไม่ตรง
  const [, , sig] = t.ticket.split('.');
  const forged = 'ph1.' + Buffer.from(`admin|3|${t.exp}`).toString('base64url') + '.' + sig;
  assert.strictEqual(pc.readTicket(forged), null);
  // หมดอายุ
  const payload = Buffer.from(`somchai|3|${Math.floor(Date.now() / 1000) - 5}`).toString('base64url');
  const sigOld = crypto.createHmac('sha256', Buffer.from(crypto.hkdfSync('sha256', process.env.SESSION_SECRET, 'slts-photo-v1', 'ticket', 32))).update(payload).digest('base64url').slice(0, 22);
  assert.strictEqual(pc.readTicket(`ph1.${payload}.${sigOld}`), null);
  assert.strictEqual(pc.readTicket('garbage'), null);
  assert.strictEqual(pc.readTicket(''), null);
});

test('รหัสไฟล์ Drive (gd-) ต้องมีลายเซ็นถูกต้อง — ขอไฟล์ Drive อื่นผ่านระบบไม่ได้', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const fid = pc.driveFileId(id);
  assert.strictEqual(pc.parseDriveFileId(fid), id);
  assert.strictEqual(pc.parseDriveFileId(fid.slice(0, -1) + (fid.endsWith('A') ? 'B' : 'A')), null);
  assert.strictEqual(pc.parseDriveFileId(`gd-${id}-AAAAAAAAAAAAAAAA`), null);
});

test('ตรวจชนิดไฟล์จากเนื้อไฟล์', () => {
  assert.strictEqual(pc.sniffMime(JPEG), 'image/jpeg');
  assert.strictEqual(pc.sniffMime(Buffer.from('<svg onload=alert(1)>xxxxxxxx')), 'application/octet-stream');
});

test('/api/photo: ไม่มีบัตรผ่าน → 401 (คำขอภาพ) / 302 ไปหน้า photo-view (เปิดในเบราว์เซอร์)', async () => {
  const handler = require('../api/photo');
  const mk = (headers, query) => {
    const res = { headers: {}, statusCode: 0, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; } };
    return [{ headers, query, url: '/api/photo' }, res];
  };
  let [req, res] = mk({ 'sec-fetch-dest': 'image' }, { f: 'db-5-abcdefghijklmnopqrstuvwx' });
  await handler(req, res);
  assert.strictEqual(res.statusCode, 401);
  [req, res] = mk({ 'sec-fetch-dest': 'document' }, { f: 'db-5-abcdefghijklmnopqrstuvwx' });
  await handler(req, res);
  assert.strictEqual(res.statusCode, 302);
  assert.match(res.headers.location, /^\/photo-view\.html\?f=/);
  // บัตรผ่านปลอม
  [req, res] = mk({ 'sec-fetch-dest': 'image', cookie: 'slts_ph=ph1.AAAA.BBBBBBBBBBBBBBBBBBBBBB' }, { f: 'db-5-abcdefghijklmnopqrstuvwx', k: 'ph1.xx.yy' });
  await handler(req, res);
  assert.strictEqual(res.statusCode, 401);
});
