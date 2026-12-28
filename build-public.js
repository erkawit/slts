/**
 * build-public.js — คัดลอกไฟล์หน้าเว็บไปโฟลเดอร์ public/ (ใช้ทั้ง Vercel และ Capacitor)
 * และฝังเลขเวอร์ชันจาก version.json ลงใน sw.js / index.html (cache-busting อัตโนมัติ)
 *
 * เว็บ:  /       = หน้าแนะนำผลิตภัณฑ์ (site/index.html)
 *        /app    = โปรแกรม (index.html → public/app.html)
 *        /guide  = คู่มือสาธารณะ (site/guide.html + manual/manual.json)
 * แอป Android/iOS (ตั้ง SLTS_API_BASE หรือใส่ --native): index.html = โปรแกรม เปิดแอปแล้วเข้าโปรแกรมทันที ไม่มีหน้าแนะนำ
 */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const publicDir = path.join(root, 'public');
const { version, apk } = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
const isNative = Boolean(process.env.SLTS_API_BASE) || process.argv.includes('--native');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.rmSync(publicDir, { recursive: true, force: true });
fs.mkdirSync(publicDir, { recursive: true });

for (const file of ['manifest.json', 'version.json', 'favicon.ico', 'photo-view.html']) {
  fs.copyFileSync(path.join(root, file), path.join(publicDir, file));
}
for (const folder of ['css', 'js', 'img', 'fonts', 'templates', 'manual']) copyDir(path.join(root, folder), path.join(publicDir, folder));

// แทนที่ __APP_VERSION__ เพื่อให้มือถือได้ไฟล์ใหม่ทุกครั้งที่อัปเดตเวอร์ชัน
const stamp = (file, out = file, fill = {}) => {
  let src = fs.readFileSync(path.join(root, file), 'utf8').replace(/__APP_VERSION__/g, version);
  for (const [mark, html] of Object.entries(fill)) {
    if (!src.includes(`<!--${mark}-->`)) throw new Error(`ไม่พบ <!--${mark}--> ใน ${file}`);
    src = src.split(`<!--${mark}-->`).join(html);
  }
  fs.writeFileSync(path.join(publicDir, out), src);
};
stamp('index.html', isNative ? 'index.html' : 'app.html');
stamp('sw.js');
if (!isNative) buildSite();

function buildSite() {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // ใส่ขนาดภาพ (จากหัวไฟล์ JPEG) ให้หน้าไม่ขยับตอนภาพโหลด ลิงก์ตรงไปหัวข้อจึงเลื่อนไปถูกที่
  const jpegSize = (file) => {
    const b = fs.readFileSync(file);
    for (let i = 2; i < b.length; i += 2 + b.readUInt16BE(i + 2)) {
      if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return `width="${b.readUInt16BE(i + 7)}" height="${b.readUInt16BE(i + 5)}"`;
    }
    throw new Error(`อ่านขนาดภาพไม่ได้: ${file}`);
  };
  const sized = (html) => html.replace(/<img src="(manual\/img\/[^"]+\.jpg)"/g, (m, src) => `${m} ${jpegSize(path.join(root, src))}`);
  const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
  const manual = JSON.parse(fs.readFileSync(path.join(root, 'manual', 'manual.json'), 'utf8'));
  const sizes = {
    PDFSIZE: mb(fs.statSync(path.join(root, manual.files.pdf)).size),
    DOCXSIZE: mb(fs.statSync(path.join(root, manual.files.docx)).size),
  };
  // apk.reinstallBefore: แอปรุ่นก่อนหน้านี้ใช้กุญแจลงนามคนละชุด ติดตั้งทับไม่ได้
  const verNum = (v) => String(v).split('.').reduce((n, p) => n * 1000 + (parseInt(p, 10) || 0), 0);
  const needsReinstall = apk && apk.reinstallBefore && verNum(apk.version) >= verNum(apk.reinstallBefore); // เงื่อนไขเดียวกับ js/slts-apk-download.js
  const apkLink = apk && apk.url
    ? `<a href="${esc(apk.url)}">ดาวน์โหลดแอป v${esc(apk.version)}</a><small>${apk.size ? `${mb(apk.size)} · ` : ''}Android ${esc(apk.minAndroid || '7.0')} ขึ้นไป${
      needsReinstall ? `<br>ถ้าใช้แอปรุ่นก่อน v${esc(apk.reinstallBefore)} ให้ส่งภาพที่ "รอส่ง" จนครบ แล้วถอนแอปเดิมก่อนติดตั้ง` : ''}</small>`
    : '<a href="/guide?view=android">อ่านคู่มือแอป</a>';

  fs.mkdirSync(path.join(publicDir, 'site'), { recursive: true });
  for (const f of ['site.css', 'site.js', 'guide.js']) fs.copyFileSync(path.join(root, 'site', f), path.join(publicDir, 'site', f));
  copyDir(path.join(root, 'site', 'fonts'), path.join(publicDir, 'site', 'fonts'));
  stamp('site/index.html', 'index.html', { APK: apkLink, ...sizes });
  stamp('site/guide.html', 'guide.html', {
    ...sizes,
    VIEWS: manual.views.map((v) => `<option value="${esc(v.id)}" data-ch="${v.chapters.join(',')}">${esc(v.label)}</option>`).join(''),
    TOC: manual.chapters.map((c) => `<a class="c" href="#${c.id}">${c.no}. ${esc(c.title)}</a>${
      c.sections.map((s) => `<a href="#${s.id}">${esc(s.title)}</a>`).join('')}`).join(''),
    CONTENT: manual.chapters.map((c) => `<article class="chap" id="${c.id}" data-no="${c.no}"><h2>${c.no}. ${esc(c.title)}</h2>${
      c.intro ? `<div class="cintro">${sized(c.intro)}</div>` : ''}${
      c.sections.map((s) => `<section class="sec" id="${s.id}"><h3>${esc(s.title)}</h3>${sized(s.html)}</section>`).join('')}</article>`).join('\n'),
  });
}

// แอป Android/iOS (Capacitor): ไฟล์หน้าเว็บอยู่ในเครื่อง จึงต้องฝังโดเมนเซิร์ฟเวอร์ให้เรียก API ได้
// ใช้: SLTS_API_BASE=https://slts-ochre.vercel.app node build-public.js
if (process.env.SLTS_API_BASE) {
  const base = process.env.SLTS_API_BASE.replace(/\/+$/, '');
  const pub = (process.env.SLTS_PUBLIC_WEB_URL || base).replace(/\/+$/, '');
  const cfgPath = path.join(publicDir, 'js', 'config.js');
  let cfg = fs.readFileSync(cfgPath, 'utf8');
  cfg = cfg.replace(/API_BASE:\s*''/, `API_BASE: '${base}'`).replace(/PUBLIC_WEB_URL:\s*''/, `PUBLIC_WEB_URL: '${pub}'`);
  if (!cfg.includes(`API_BASE: '${base}'`)) throw new Error('ไม่พบ API_BASE ใน js/config.js');
  fs.writeFileSync(cfgPath, cfg);
  console.log(`Native build: API_BASE = ${base}`);
}

console.log(`Successfully synced web assets into public/ (v${version})`);
