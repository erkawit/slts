/**
 * lib/sanitize.js — v2.19: กัน Stored XSS ที่ต้นทาง
 *
 * หน้าเว็บนำข้อมูล (เลขคดี / ชื่อผู้รับ / ที่อยู่ ฯลฯ) ไปแสดงด้วย innerHTML หลายร้อยจุด
 * จึงตัดอักขระ < และ > ออกจากข้อความทุกช่องที่ส่งเข้ามา (ข้อมูลศาลไม่ใช้อักขระสองตัวนี้)
 *  - ยกเว้น: รหัสผ่าน / token / ข้อมูลภาพหรือไฟล์ (base64, data:...) / ลายเซ็นดิจิทัล
 *  - ข้อมูลที่บันทึกไว้ก่อนหน้า: ล้างครั้งเดียวต่อ instance (cleanseStored)
 */
const SKIP_KEYS = /^(password|currentPassword|newPassword|oldPassword|confirmPassword|token|_token|idToken|credential|secret|imageBase64|fileBase64|signature|signatureData|dataUrl|image|photo)$/i;
const SKIP_SUFFIX = /(Base64|DataUrl|Password)$/;

function stripTags(v, key = '', depth = 0) {
  if (depth > 12 || v == null) return v;
  if (typeof v === 'string') {
    if (SKIP_KEYS.test(key) || SKIP_SUFFIX.test(key) || v.startsWith('data:')) return v;
    return v.indexOf('<') < 0 && v.indexOf('>') < 0 ? v : v.replace(/[<>]/g, '');
  }
  if (Array.isArray(v)) return v.map((x) => stripTags(x, key, depth + 1));
  if (typeof v === 'object') {
    for (const k of Object.keys(v)) v[k] = stripTags(v[k], k, depth + 1);
  }
  return v;
}

/** ตารางที่ข้อมูลไปแสดงบนหน้าเว็บ: ล้าง < > จากคอลัมน์ข้อความที่บันทึกไว้แล้ว */
const TABLES = ['summons', 'sr_issued', 'app_users', 'sr_memos', 'sr_memo_items', 'sr_signers', 'sr_zone_presets'];
let cleansed = null;
function cleanseStored(db) {
  if (cleansed) return cleansed;
  cleansed = (async () => {
    const { rows } = await db.query(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = ANY($1) AND data_type IN ('text', 'character varying', 'jsonb')
          AND column_name NOT IN ('password_hash', 'data')`, [TABLES]);
    for (const c of rows) {
      const col = `"${c.column_name.replace(/"/g, '')}"`; const tbl = `"${c.table_name.replace(/"/g, '')}"`;
      if (c.data_type === 'jsonb') {
        await db.query(`UPDATE ${tbl} SET ${col} = regexp_replace(${col}::text, '\\\\u003[ce]|[<>]', '', 'gi')::jsonb WHERE ${col}::text ~ '[<>]|\\\\u003[cCeE]'`).catch(() => {});
      } else {
        await db.query(`UPDATE ${tbl} SET ${col} = regexp_replace(${col}, '[<>]', '', 'g') WHERE ${col} ~ '[<>]'`).catch(() => {});
      }
    }
  })().catch((e) => { cleansed = null; console.warn('[sanitize] cleanse failed', e.message); });
  return cleansed;
}

module.exports = { stripTags, cleanseStored };
