/**
 * scripts/set-apk.js — บันทึกข้อมูล APK ที่ลงนามแล้วลง version.json (เว็บแจ้งดาวน์โหลด + แอปใช้ตรวจ/ติดตั้งอัปเดต)
 *
 *   node scripts/set-apk.js path/to/SLTS-vX.Y.Z.apk
 *
 * รันหลังส่งไฟล์ขึ้น branch apk-release แล้วเท่านั้น มิฉะนั้นผู้ใช้จะได้รับแจ้งแต่ดาวน์โหลดไม่ได้
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const src = process.argv[2];
const m = src && /^SLTS-v(\d+\.\d+\.\d+)\.apk$/.exec(path.basename(src));
if (!m) { console.error('ใช้: node scripts/set-apk.js path/to/SLTS-vX.Y.Z.apk (ไฟล์ที่ลงนามแล้ว)'); process.exit(1); }

const vPath = path.join(__dirname, '..', 'version.json');
const info = JSON.parse(fs.readFileSync(vPath, 'utf8'));
const data = fs.readFileSync(src);
info.apk = Object.assign({}, info.apk, {
  version: m[1],
  date: new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10),
  file: path.basename(src),
  size: data.length,
  sha256: crypto.createHash('sha256').update(data).digest('hex'),
  url: `https://raw.githubusercontent.com/erkawit/slts/apk-release/${path.basename(src)}`,
});
fs.writeFileSync(vPath, JSON.stringify(info, null, 2) + '\n');
console.log(info.apk);
