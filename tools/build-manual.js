#!/usr/bin/env node
/**
 * tools/build-manual.js — แปลงคู่มือ manual/src/*.md → manual/manual.json สำหรับหน้า "คู่มือการใช้งาน" (wiki) ในระบบ
 * แหล่งเดียวกับไฟล์ Word / PDF: แก้คู่มือที่ manual/src แล้วรัน  node tools/build-manual.js
 * รูปแบบที่รองรับ: ## หัวข้อ, ### หัวข้อย่อย, ย่อหน้า, รายการ 1. / -, ตาราง |, **ตัวหนา**,
 * [[IMG:ไฟล์|คำบรรยาย]] และ [[IMGS:ไฟล์1,ไฟล์2|คำบรรยาย]] (ไฟล์อยู่ใน manual/img), ย่อหน้าคำแนะนำ (คำแนะนำ:/เคล็ดลับ: ...)
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'manual', 'src');
const OUT = path.join(ROOT, 'manual', 'manual.json');

const CHAPTERS = [
  { no: 1, title: 'ภาพรวมระบบและการเลือกคู่มือ', icon: 'fa-compass' },
  { no: 2, title: 'คู่มือแอดมินกลาง (Admin)', icon: 'fa-user-shield' },
  { no: 3, title: 'คู่มือแอดมินของศาล (Local Advisor)', icon: 'fa-user-gear' },
  { no: 4, title: 'คู่มือผู้ใช้งาน (เว็บบนคอมพิวเตอร์)', icon: 'fa-desktop' },
  { no: 5, title: 'คู่มือการใช้งานผ่านเว็บบนโทรศัพท์มือถือ', icon: 'fa-globe' },
  { no: 6, title: 'คู่มือการใช้งานแอปบนโทรศัพท์ Android', icon: 'fa-mobile-screen' },
];
// ตัวกรอง "แสดงเฉพาะ" — เลขบทที่แต่ละกลุ่มผู้อ่านต้องอ่าน
const VIEWS = [
  { id: 'all', label: 'ทุกบท', chapters: [1, 2, 3, 4, 5, 6] },
  { id: 'admin', label: 'แอดมินกลาง', chapters: [1, 2, 4] },
  { id: 'court', label: 'แอดมินของศาล', chapters: [1, 3, 4] },
  { id: 'user', label: 'ผู้ใช้งาน (เว็บคอมพิวเตอร์)', chapters: [1, 4] },
  { id: 'mweb', label: 'เว็บบนมือถือ', chapters: [1, 5] },
  { id: 'android', label: 'แอป Android', chapters: [1, 6] },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (t) => esc(String(t).replace(/\\([_*\-.|#\[\]()])/g, '$1')).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');

let fig = 0;
function figure(files, cap) {
  fig += 1;
  const many = files.length > 1;
  const imgs = files.map((f) => {
    if (!/^[A-Za-z0-9_.-]+\.(jpg|png)$/.test(f) || !fs.existsSync(path.join(ROOT, 'manual', 'img', f))) throw new Error('missing image ' + f);
    return `<img src="manual/img/${f}" alt="${esc(cap)}" loading="lazy">`;
  }).join('');
  return `<figure class="mw-fig${many ? ' mw-fig-row' : ''}${/^m_/.test(files[0]) ? ' mw-fig-phone' : ''}"><div class="mw-fig-imgs">${imgs}</div><figcaption><b>ภาพที่ ${fig}</b> ${esc(cap)}</figcaption></figure>`;
}

function chapter(meta) {
  const lines = fs.readFileSync(path.join(SRC, `${meta.no}.md`), 'utf8').split('\n');
  const sections = [];
  let cur = null; let n = 0;
  const intro = [];
  const push = (h) => (cur ? cur.html : intro).push(h);
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim() || l.startsWith('# ')) { i++; continue; }
    if (l.startsWith('## ')) { n += 1; cur = { id: `ch${meta.no}-${n}`, title: l.slice(3).trim().replace(/\\/g, ''), html: [] }; sections.push(cur); i++; continue; }
    if (l.startsWith('### ')) { push(`<h4>${inline(l.slice(4))}</h4>`); i++; continue; }
    if (l.startsWith('[[IMG')) {
      const m = /^\[\[IMGS?:([^|]+)\|(.+)\]\]$/.exec(l.trim());
      push(figure(m[1].split(','), m[2])); i++; continue;
    }
    if (l.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^\|\s*-{3}/.test(lines[i])) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()));
        i++;
      }
      const [head, ...body] = rows;
      push(`<div class="mw-table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\d+\. /.test(l)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) { items.push(`<li>${inline(lines[i].replace(/^\d+\. /, ''))}</li>`); i++; }
      push(`<ol>${items.join('')}</ol>`); continue;
    }
    if (/^- /.test(l)) {
      const items = [];
      while (i < lines.length && /^- /.test(lines[i])) { items.push(`<li>${inline(lines[i].slice(2))}</li>`); i++; }
      push(`<ul>${items.join('')}</ul>`); continue;
    }
    if (/^(คำแนะนำ|เคล็ดลับ|ข้อจำกัด|เมื่อแก้ไม่ได้|เรื่องที่ต้องส่ง|แนะนำให้|คู่มือนี้เปิดอ่านได้)/.test(l)) { push(`<div class="mw-tip"><i class="fa-solid fa-lightbulb"></i><p>${inline(l)}</p></div>`); i++; continue; }
    push(`<p>${inline(l)}</p>`); i++;
  }
  return {
    id: `ch${meta.no}`, no: meta.no, title: meta.title, icon: meta.icon,
    intro: intro.join(''),
    sections: sections.map((s) => ({ id: s.id, title: s.title, html: s.html.join('') })),
  };
}

const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version;
const data = {
  version,
  files: { pdf: 'manual/files/SLTS-manual.pdf', docx: 'manual/files/SLTS-manual.docx' },
  views: VIEWS,
  chapters: CHAPTERS.map(chapter),
};
fs.writeFileSync(OUT, JSON.stringify(data));
console.log('manual.json', data.chapters.length, 'chapters,', data.chapters.reduce((a, c) => a + c.sections.length, 0), 'sections,', fig, 'figures,', fs.statSync(OUT).size, 'bytes');
