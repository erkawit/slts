/**
 * lib/drive.js — ที่เก็บไฟล์รูปภาพ: Neon Postgres (ค่าเริ่มต้น) หรือ Google Drive ผ่าน Apps Script (ทางเลือก)
 *
 * ข้อมูลตาราง (ข้อความ/พิกัด/ผู้ใช้/เส้นทาง) ย้ายไปอยู่ใน Neon ทั้งหมดแล้ว
 * Apps Script เหลือหน้าที่เดียว: รับไฟล์ภาพ → เก็บใน Drive → คืน fileId/fileUrl
 * ต้องตั้งค่า env: GAS_DRIVE_URL และ GAS_BRIDGE_SECRET (ตรงกับ Script Property BRIDGE_SECRET)
 */

const photos = require('./photos');
const pc = require('./photo-crypto');

function bridgeConfigured() {
  return Boolean(process.env.GAS_DRIVE_URL);
}

/**
 * ที่เก็บไฟล์ภาพ:
 *  - 'google-drive' (ค่าหลัก) เมื่อตั้ง GAS_DRIVE_URL + GAS_BRIDGE_SECRET ไว้ → เก็บในโฟลเดอร์ Google Drive เดิมผ่าน Apps Script
 *  - 'neon' (สำรอง) เมื่อยังไม่ได้ตั้งค่า Drive หรือกำหนด PHOTO_STORAGE=neon → เก็บในตาราง photo_files
 */
function storageMode() {
  if (process.env.PHOTO_STORAGE === 'neon') return 'neon';
  return bridgeConfigured() ? 'google-drive' : 'neon';
}

async function callBridge(body, timeoutMs = 55_000) {
  const url = process.env.GAS_DRIVE_URL;
  if (!url) {
    const err = new Error('ยังไม่ได้ตั้งค่า GAS_DRIVE_URL (สะพานอัปโหลดรูปภาพไป Google Drive)');
    err.code = 'NO_DRIVE_BRIDGE';
    throw err;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, secret: process.env.GAS_BRIDGE_SECRET || '' }),
      redirect: 'follow',
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (_) {
      throw new Error('Google Apps Script ตอบกลับไม่ใช่ JSON (ตรวจสอบการ Deploy Web App): ' + text.slice(0, 120));
    }
    if (json.status !== 'success') throw new Error(json.message || 'Drive bridge error');
    return json;
  } finally {
    clearTimeout(t);
  }
}

/**
 * v2.19: Apps Script รุ่นที่รองรับไฟล์เข้ารหัส (drive_get / ไฟล์ส่วนตัว) — ตรวจครั้งเดียวแล้วจำไว้ 10 นาที
 * Apps Script รุ่นเก่า (ยังไม่ได้ Deploy ใหม่) → อัปโหลดแบบเดิม เพื่อไม่ให้มีภาพที่เปิดไม่ได้
 */
let bridgeInfo = { at: 0, v: 0 };
async function bridgeVersion() {
  if (Date.now() - bridgeInfo.at < 600_000) return bridgeInfo.v;
  let v = 0;
  try { const r = await callBridge({ action: 'bridge_info' }, 15_000); v = Number(r.version) || 0; } catch (_) { v = 0; }
  bridgeInfo = { at: Date.now(), v };
  return v;
}

async function uploadImage({ fileName, imageBase64, publicLink = false, origin = '' }) {
  if (storageMode() === 'neon') return photos.savePhoto({ fileName, imageBase64, origin });
  if (process.env.PHOTO_ENCRYPT !== 'off' && (await bridgeVersion()) >= 3) {
    // เข้ารหัสก่อนส่งไป Drive — ไฟล์ใน Drive เป็นข้อมูลเข้ารหัส ตั้งเป็นส่วนตัว เปิดดูได้ผ่าน /api/photo เท่านั้น
    let b64 = String(imageBase64 || '');
    const head = b64.match(/^data:([^;]+);base64,/);
    if (head) b64 = b64.slice(head[0].length);
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) throw new Error('ไฟล์ภาพว่างเปล่า');
    if (buf.length > 4 * 1024 * 1024) throw new Error('ไฟล์ภาพใหญ่เกิน 4 MB');
    if (pc.sniffMime(buf) === 'application/octet-stream') throw new Error('ไฟล์ไม่ใช่ภาพ JPEG/PNG/WebP');
    const name = String(fileName || 'photo.jpg').replace(/\.(jpe?g|png|webp)$/i, '') + '.slts.enc';
    const r = await callBridge({ action: 'drive_upload', fileName: name, imageBase64: pc.encrypt(buf).toString('base64'), mimeType: 'application/octet-stream', publicLink: false });
    const fileId = pc.driveFileId(r.fileId);
    return { fileId, fileUrl: photos.photoUrl(fileId, origin) };
  }
  const r = await callBridge({ action: 'drive_upload', fileName, imageBase64, publicLink });
  return { fileId: r.fileId, fileUrl: r.fileUrl };
}

// ---------- อ่านไฟล์จาก Drive (ผ่าน Apps Script) + แคชในหน่วยความจำของเซิร์ฟเวอร์ ----------
const cache = new Map(); let cacheBytes = 0; const CACHE_MAX = 48 * 1024 * 1024;
function cacheGet(k) { const v = cache.get(k); if (v) { cache.delete(k); cache.set(k, v); } return v; }
function cachePut(k, buf) {
  if (buf.length > 6 * 1024 * 1024) return;
  cache.set(k, buf); cacheBytes += buf.length;
  for (const [key, b] of cache) { if (cacheBytes <= CACHE_MAX) break; cache.delete(key); cacheBytes -= b.length; }
}
/** ไฟล์ภาพจาก Drive (ถอดรหัสแล้ว) — คืน null ถ้า Apps Script ยังไม่รองรับ drive_get */
async function readDriveImage(driveId) {
  const hit = cacheGet(driveId);
  if (hit) return hit;
  let r;
  try { r = await callBridge({ action: 'drive_get', fileId: driveId }, 25_000); } catch (e) {
    if (/ไม่ใช่ JSON|unknown|ไม่รู้จัก/i.test(String(e.message))) return null; // Apps Script รุ่นเก่า
    throw e;
  }
  const buf = pc.decrypt(Buffer.from(String(r.base64 || ''), 'base64'));
  cachePut(driveId, buf);
  return buf;
}

async function trashFile(fileId) {
  if (!fileId) return false;
  const gd = pc.parseDriveFileId(fileId); // v2.19: ไฟล์เข้ารหัสใน Drive (gd-<id>-<sig>)
  if (gd) fileId = gd;
  if (photos.isDbFileId(fileId)) {
    try { return await photos.deletePhoto(fileId); } catch (e) { console.warn('[photos] delete failed', e.message); return false; }
  }
  if (!bridgeConfigured()) return false;
  try {
    await callBridge({ action: 'drive_trash', fileId }, 20_000);
    return true;
  } catch (e) {
    console.warn('[drive] trash failed', e.message);
    return false;
  }
}

async function geocode(q) {
  if (!bridgeConfigured()) return [];
  const r = await callBridge({ action: 'search_place', q }, 20_000);
  return r.results || [];
}

async function lockdown() { return callBridge({ action: 'drive_lockdown', limit: 400 }, 55_000); }

module.exports = { lockdown, bridgeConfigured, storageMode, uploadImage, trashFile, geocode, readDriveImage, bridgeVersion };
