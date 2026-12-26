/**
 * api/report.js — API ระบบรายงานผลหมาย (ผนวกรวมฟังก์ชันของ summon-report เข้ากับ SLTS)
 *
 *  POST /api/report   body: {"action":"sr_bootstrap", ...}
 *  Header: Authorization: Bearer <token>   (token เดียวกับ /api/slts — ใช้ผู้ใช้ของ SLTS)
 *
 *  ข้อมูลอยู่ใน Neon (ตาราง sr_*) — การสร้างไฟล์ Word/Excel/PDF ทำที่หน้าเว็บ (JSZip + แม่แบบ)
 *  จึงไม่ต้องพึ่ง package หนักบน Vercel
 */
const db = require('../lib/db');
const ReportLogic = require('../js/report-logic');
const auth = require('../lib/auth');
const photos = require('../lib/photos');
const { REPORT_SCHEMA_SQL, DEFAULT_SETTINGS, DEFAULT_SIGNERS, DEFAULT_ORDER } = require('../lib/report-schema');

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const str = (v) => (v === undefined || v === null ? '' : String(v));
const s = (v, max = 2000) => str(v).trim().slice(0, max);
const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const bool = (v) => v === true || v === 'true' || v === 1 || v === '1';

// ------------------------------------------------------------------
// schema + seed (ครั้งแรกที่ instance ทำงาน)
// ------------------------------------------------------------------
let ready = null;
async function ensureReportSchema() {
  if (!ready) {
    ready = (async () => {
      await db.query(REPORT_SCHEMA_SQL);
      const { rows: [c] } = await db.query(`SELECT
        (SELECT COUNT(*)::int FROM sr_rates) AS rates,
        (SELECT COUNT(*)::int FROM sr_signers) AS signers,
        (SELECT COUNT(*)::int FROM sr_court_orders) AS orders`);
      await db.query('INSERT INTO sr_settings (key, value) SELECT * FROM UNNEST($1::text[], $2::text[]) ON CONFLICT (key) DO NOTHING', [Object.keys(DEFAULT_SETTINGS), Object.values(DEFAULT_SETTINGS).map(String)]);
      if (!c.signers) {
        for (const sg of DEFAULT_SIGNERS) {
          await db.query('INSERT INTO sr_signers (kind, full_name, position, acting, acting_title, is_default, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [sg.kind, sg.full_name, sg.position, sg.acting, sg.acting_title, sg.is_default, 'system']);
        }
      }
      // v2.10.1: ผู้จ่ายเงินหมายเงิน — เพิ่มในรายชื่อถ้ายังไม่มี (ฐานข้อมูลเดิมที่ seed ไปแล้ว)
      if (c.signers) {
        for (const sg of DEFAULT_SIGNERS.filter((x) => x.kind === 'payer')) {
          await db.query(`INSERT INTO sr_signers (kind, full_name, position, acting, acting_title, is_default, created_by)
            SELECT $1,$2,$3,$4,$5,false,'system' WHERE NOT EXISTS (SELECT 1 FROM sr_signers WHERE kind = $1 AND regexp_replace(full_name, '\\s+', '', 'g') = regexp_replace($2, '\\s+', '', 'g'))`,
          [sg.kind, sg.full_name, sg.position, sg.acting, sg.acting_title]);
        }
      }
      if (!c.orders) {
        await db.query('INSERT INTO sr_court_orders (order_text, order_no, order_date, note, created_by) VALUES ($1,$2,$3,$4,$5)',
          [DEFAULT_ORDER.order_text, DEFAULT_ORDER.order_no, DEFAULT_ORDER.order_date, DEFAULT_ORDER.note, 'system']);
      }
      // v2.4.3: คีย์ตรวจซ้ำแบบใหม่ (หมาย ต. ใช้เลข ต. อย่างเดียว / เลขคดีถึงปี พ.ศ.) → ปรับรายการเดิม
      const { rows: old } = await db.query("SELECT id, owner, dedupe_key, t_no, black_no, recipient, house_no, moo FROM sr_issued WHERE dedupe_key LIKE '%|%|%|%|%'");
      for (const r of old) {
        const k = dedupeKey(r);
        if (k !== r.dedupe_key) {
          await db.query('UPDATE sr_issued SET dedupe_key = $1 WHERE id = $2 AND NOT EXISTS (SELECT 1 FROM sr_issued WHERE owner = $3 AND dedupe_key = $1)', [k, r.id, r.owner]).catch(() => {});
        }
      }
      if (!c.rates) {
        const seed = require('../lib/report-rates-seed.json');
        await insertRates('paid', seed.paid.map((r, i) => ({ district: r[0], subdistrict: r[1], exception_note: r[2], rate_amount: r[3], sort_order: i + 1 })));
        await insertRates('free', seed.free.map((r, i) => ({ district: r[0], subdistrict: r[1], exception_note: r[2], rate_amount: r[3], sort_order: i + 1 })));
      }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function insertRates(type, list, client) {
  if (!list.length) return;
  const q = client || db;
  await q.query(`INSERT INTO sr_rates (rate_type, district, subdistrict, exception_note, rate_amount, sort_order)
    SELECT $1, * FROM UNNEST($2::text[], $3::text[], $4::text[], $5::numeric[], $6::int[])`, [
    type,
    list.map((r) => s(r.district, 200)), list.map((r) => s(r.subdistrict, 200)), list.map((r) => s(r.exception_note, 300)),
    list.map((r) => num(r.rate_amount)), list.map((r, i) => Number(r.sort_order) || i + 1),
  ]);
}

// ------------------------------------------------------------------
// auth (token เดียวกับ /api/slts)
// ------------------------------------------------------------------
async function currentUser(req, data) {
  const h = req.headers.authorization || req.headers.Authorization || '';
  const token = (h.startsWith('Bearer ') ? h.slice(7) : '') || data._token || '';
  const claims = auth.readToken(token);
  if (!claims) return null;
  const { rows } = await db.query('SELECT * FROM app_users WHERE username = $1 AND disabled = FALSE', [claims.u]);
  const u = rows[0];
  if (!u || u.token_version !== claims.v) return null;
  return u;
}
const isAdmin = (u) => u && u.role === 'admin';
function requireAdmin(u) {
  if (!isAdmin(u)) throw new HttpError(403, 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น', 'FORBIDDEN');
}
/** ผู้ใช้ทั่วไปเห็นเฉพาะรายการของตัวเอง แอดมินเลือกดูของผู้ใช้อื่นได้ */
function ownerFor(u, requested) {
  const r = s(requested).toLowerCase();
  if (r && r !== u.username) {
    if (!isAdmin(u)) throw new HttpError(403, 'ไม่มีสิทธิ์เข้าถึงรายการของผู้ใช้อื่น', 'FORBIDDEN');
    return r;
  }
  return u.username;
}

// ------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------
const ISSUED_FIELDS = ['seq', 'kind', 't_no', 'black_no', 'red_no', 'plaintiff', 'defendant', 'summon_type', 'recipient', 'address_raw',
  'house_no', 'moo', 'soi', 'road', 'subdistrict', 'district', 'price', 'money_type', 'server_name', 'payer_court', 'result_text',
  'receipt_ref', 'entry_date'];

function cleanIssued(it) {
  const o = {};
  for (const f of ISSUED_FIELDS) o[f] = f === 'price' ? num(it[f]) : f === 'seq' ? (parseInt(it[f], 10) || 0) : s(it[f], 600);
  o.kind = o.kind === 'T' ? 'T' : 'LOCAL';
  o.money_type = o.money_type === 'paid' ? 'paid' : (o.price > 0 ? 'paid' : 'free');
  return o;
}
const norm = (v) => str(v).replace(/([\u0E48-\u0E4B])([\u0E31\u0E34-\u0E3A\u0E47])/g, '$2$1').replace(/[๐-๙]/g, (d) => '๐๑๒๓๔๕๖๗๘๙'.indexOf(d)).replace(/\s+/g, '').toUpperCase();
/** หมายเดียวกัน = เลข ต./เลขคดี + ผู้รับ + บ้านเลขที่ (นำเข้าไฟล์ซ้ำจะอัปเดต ไม่สร้างซ้ำ และไม่ลบรายงานที่กรอกแล้ว) */
/** เลขคดีถึงปี พ.ศ. หลัง "/" เท่านั้น — ข้อความหลังปีไม่นำมาพิจารณา (เช่น "ต3086/2569 (ฟ.)" = "ต3086/2569") */
const caseKey = (v) => {
  const t = norm(v);
  const m = t.match(/([ก-ฮA-Z][ก-ฮA-Z.]{0,7}?)\.?(\d{1,7})\/(\d{4}|\d{2})(?!\d)/);
  if (!m) return t;
  return `${m[1].replace(/\./g, '')}${parseInt(m[2], 10)}/${m[3].length === 2 ? '25' + m[3] : m[3]}`;
};
/** หมาย ต. ใช้เลข ต. เป็นเลขหลักเท่านั้น (ไม่ใช้เลขคดีศาลต้นทาง) */
const mainCase = (o) => (o.t_no ? caseKey(o.t_no) : '') || caseKey(o.black_no);
const dedupeKey = (o) => [mainCase(o), norm(o.recipient).replace(/(จำเลย|โจทก์|ผู้ร้อง|ผู้คัดค้าน|ผู้เสียหาย).*$/, ''), norm(o.house_no), norm(o.moo)].join('|');

function issuedRow(r) {
  return {
    id: Number(r.id), owner: r.owner, batch_id: r.batch_id ? Number(r.batch_id) : null, seq: r.seq, ord: r.ord == null ? null : Number(r.ord), kind: r.kind,
    t_no: r.t_no, black_no: r.black_no, red_no: r.red_no, plaintiff: r.plaintiff, defendant: r.defendant,
    summon_type: r.summon_type, recipient: r.recipient, address_raw: r.address_raw, house_no: r.house_no, moo: r.moo,
    soi: r.soi, road: r.road, subdistrict: r.subdistrict, district: r.district, price: Number(r.price), money_type: r.money_type,
    server_name: r.server_name, payer_court: r.payer_court, result_text: r.result_text, receipt_ref: r.receipt_ref,
    entry_date: r.entry_date, period_start: r.period_start, period_end: r.period_end, report: r.report || null,
    report_status: r.report_status, reported_at: r.reported_at, updated_at: r.updated_at,
    free_claim: (r.free_claim && typeof r.free_claim === 'object' ? r.free_claim : (() => { try { return JSON.parse(r.free_claim || '{}'); } catch (_) { return {}; } })()) || {},
    receipt_scan: r.receipt_scan && typeof r.receipt_scan === 'object' ? r.receipt_scan : (r.receipt_scan ? (() => { try { return JSON.parse(r.receipt_scan); } catch (_) { return null; } })() : null),
    pin_lat: r.pin_lat == null ? null : Number(r.pin_lat), pin_lng: r.pin_lng == null ? null : Number(r.pin_lng), pin_by: r.pin_by || '',
    deleted_at: r.deleted_at || null, deleted_by: r.deleted_by || '', delete_reason: r.delete_reason || '',
    prefill: r.prefill && typeof r.prefill === 'object' ? r.prefill : (r.prefill ? (() => { try { return JSON.parse(r.prefill); } catch (_) { return null; } })() : null),
  };
}

async function settingsMap() {
  const { rows } = await db.query("SELECT key, value FROM sr_settings WHERE key NOT LIKE 'rcpt_last:%'");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

// ------------------------------------------------------------------
// actions
// ------------------------------------------------------------------
const actions = {};

/** ข้อมูลตั้งต้นทั้งหมดที่หน้าเว็บต้องใช้ */
actions.sr_bootstrap = async (d, u) => {
  const [settings, rates, signers, orders, { rows: [rl] }, { rows: [zone] }, { rows: presets }, { rows: staff }] = await Promise.all([
    settingsMap(),
    db.query('SELECT id, rate_type, district, subdistrict, exception_note, rate_amount::float AS rate_amount, sort_order FROM sr_rates ORDER BY rate_type, sort_order, id'),
    db.query('SELECT id, kind, full_name, position, acting, acting_title, is_default, created_by FROM sr_signers ORDER BY kind, is_default DESC, id'),
    db.query('SELECT id, order_text, order_no, order_date, note, is_active, created_by, created_at FROM sr_court_orders ORDER BY id DESC'),
    db.query('SELECT value FROM sr_settings WHERE key = $1', ['rcpt_last:' + u.username]),
    db.query('SELECT preset_id, zone_key, anchor, updated_by, updated_at FROM sr_zone_state WHERE username = $1', [u.username]),
    db.query('SELECT id, owner, name, province, muang, zones, roster, source_file, updated_by, updated_at FROM sr_zone_presets ORDER BY id'),
    db.query("SELECT username, name, title, first_name, last_name, position FROM app_users WHERE disabled IS NOT TRUE ORDER BY first_name, name, username"),
  ]);
  let rcptLast = {}; try { rcptLast = JSON.parse((rl && rl.value) || '{}') || {}; } catch (_) { rcptLast = {}; }
  return {
    status: 'success', me: { username: u.username, name: u.name || u.username, role: u.role, title: u.title || '', first_name: u.first_name || '', last_name: u.last_name || '', position: u.position || '', full_name: u.first_name ? `${u.title || ''}${u.first_name} ${u.last_name || ''}`.trim() : (u.name || u.username) }, settings, rates: rates.rows, signers: signers.rows, orders: orders.rows,
    zone: zone || null, zonePresets: presets.map(presetRow), rcptLast, activePresetId: Number(settings.zone_active_preset) || null,
    staff: staff.map((r) => ({ username: r.username, name: r.first_name ? `${r.title || ''}${r.first_name} ${r.last_name || ''}`.trim() : (r.name || r.username), display: r.name || '', first_name: r.first_name || '', last_name: r.last_name || '', position: r.position || '' })),
  };
};

// ---------------- โซนจ่ายหมาย (Pre-set ของศาล ใช้ร่วมกัน) + ผู้ส่งประจำโซน (roster) ----------------
const parseJson = (v, def) => (v && typeof v === 'object' ? v : (() => { try { return JSON.parse(v || ''); } catch (_) { return def; } })());
const presetRow = (r) => ({
  id: Number(r.id), owner: r.owner, name: r.name, province: r.province, muang: r.muang,
  zones: Array.isArray(r.zones) ? r.zones : parseJson(r.zones, []), roster: parseJson(r.roster, {}) || {},
  source_file: r.source_file || '', updated_by: r.updated_by || '', updated_at: r.updated_at,
});
const strList = (v, max) => (Array.isArray(v) ? v : []).map((x) => s(x, 120)).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, max);
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
function cleanZones(zones) {
  if (!Array.isArray(zones)) throw new HttpError(400, 'รูปแบบโซนไม่ถูกต้อง');
  if (zones.length > 120) throw new HttpError(400, 'โซนมากเกินไป');
  const seen = new Map();
  return zones.map((z, i) => {
    z = z || {};
    const subdistricts = strList(z.subdistricts, 300);
    const moo = {};
    subdistricts.forEach((t) => { const c = z.moo && z.moo[t]; if (c === 'with' || c === 'without') moo[t] = c; });
    const others = (Array.isArray(z.others) ? z.others : []).map((o) => ({ district: s(o && o.district, 120), subdistrict: s(o && o.subdistrict, 120) })).filter((o) => o.district && o.subdistrict).slice(0, 200);
    const out = { id: s(z.id, 40) || `z${Date.now().toString(36)}${i}`, name: s(z.name, 200), subdistricts, moo, others, districts: strList(z.districts, 300), keywords: strList(z.keywords, 30) };
    const nm = out.name || `โซนที่ ${i + 1}`;
    if (!out.subdistricts.length && !out.districts.length && !out.others.length && !out.keywords.length) throw new HttpError(400, `${nm}: ยังไม่ได้เลือกพื้นที่`);
    out.subdistricts.map((t) => ['ต.' + t, moo[t] || '']).concat(out.others.map((o) => [`ต.${o.subdistrict} อ.${o.district}`, ''])).concat(out.districts.map((d) => ['อ.' + d, ''])).forEach(([k, cond]) => {
      const prev = seen.get(k);
      if (prev && !(prev.cond && cond && prev.cond !== cond)) throw new HttpError(400, `${k} อยู่ทั้งใน ${prev.nm} และ ${nm}`);
      seen.set(k, { nm, cond });
    });
    return out;
  });
}
/** roster = { period_start, period_end, assign: { zoneId: { sender, sender_username, backup, backup_username } } } */
function cleanRoster(r, zones) {
  if (!r || typeof r !== 'object') return {};
  const ids = new Set(zones.map((z) => z.id));
  const assign = {};
  Object.keys(r.assign || {}).forEach((k) => {
    if (!ids.has(k)) return;
    const a = r.assign[k] || {};
    assign[k] = { sender: s(a.sender, 120), sender_username: s(a.sender_username, 80), backup: s(a.backup, 120), backup_username: s(a.backup_username, 80) };
  });
  // v2.20: ความยาวรอบ 7 (รายงานทุกสัปดาห์) หรือ 14 วัน (ทุก 2 สัปดาห์ — ค่าเดิม)
  return { period_start: isoDate(r.period_start), period_end: isoDate(r.period_end), assign, cycle_days: Number(r.cycle_days) === 7 ? 7 : 14 };
}
const mondayIso = () => { const d = new Date(Date.now() + 7 * 3600e3); const wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd); return d.toISOString().slice(0, 10); };
// v2.20: โซนจ่ายหมายควบคุมโดยแอดมินของศาล (local_advisor) และผู้ดูแลระบบเท่านั้น
const isZoneManager = (u) => Boolean(u) && (u.role === 'admin' || u.role === 'local_advisor');
const canEditPreset = (p, u) => isZoneManager(u);
async function zoneLog(presetId, action, before, after, u) {
  await db.query('INSERT INTO sr_zone_log (preset_id, action, roster_before, roster_after, created_by) VALUES ($1,$2,$3::jsonb,$4::jsonb,$5)',
    [presetId, action, JSON.stringify(before || {}), JSON.stringify(after || {}), u.username]).catch(() => {});
}
async function setActivePreset(id) {
  await db.query('INSERT INTO sr_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', ['zone_active_preset', id ? String(id) : '']);
}

/** บันทึก Pre-set (สร้างใหม่ถ้าไม่มี id) — ผู้ใช้ทุกคนสร้าง/นำเข้าได้; แก้ไขได้เฉพาะผู้สร้างหรือผู้ดูแลระบบ */
actions.sr_zone_preset_save = async (d, u) => {
  if (!isZoneManager(u)) throw new HttpError(403, 'สร้าง/แก้ไขโซนจ่ายหมายได้เฉพาะแอดมินของศาลหรือผู้ดูแลระบบ', 'FORBIDDEN'); // v2.20
  const name = s(d.name, 200);
  if (!name) throw new HttpError(400, 'กรุณาตั้งชื่อ Pre-set');
  const zones = cleanZones(d.zones);
  if (!zones.length) throw new HttpError(400, 'ยังไม่มีโซนใน Pre-set');
  const province = s(d.province, 80);
  const muang = s(d.muang, 80);
  let row;
  if (d.id) {
    const { rows: [old] } = await db.query('SELECT * FROM sr_zone_presets WHERE id = $1', [Number(d.id)]);
    if (!old) throw new HttpError(404, 'ไม่พบ Pre-set');
    if (!canEditPreset(old, u)) throw new HttpError(403, 'แก้ไขได้เฉพาะผู้สร้าง Pre-set หรือผู้ดูแลระบบ');
    const roster = d.roster ? cleanRoster(d.roster, zones) : cleanRoster(presetRow(old).roster, zones);
    const { rows } = await db.query('UPDATE sr_zone_presets SET name=$1, province=$2, muang=$3, zones=$4::jsonb, roster=$5::jsonb, updated_by=$6, updated_at=NOW() WHERE id=$7 RETURNING *',
      [name, province, muang, JSON.stringify(zones), JSON.stringify(roster), u.username, Number(d.id)]);
    row = rows[0];
  } else {
    const roster = cleanRoster(d.roster, zones);
    const { rows } = await db.query('INSERT INTO sr_zone_presets (owner, name, province, muang, zones, roster, source_file, updated_by) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$1) RETURNING *',
      [u.username, name, province, muang, JSON.stringify(zones), JSON.stringify(roster), s(d.source_file, 200)]);
    row = rows[0];
    await zoneLog(row.id, d.source_file ? 'import' : 'create', {}, roster, u);
  }
  const map = await settingsMap();
  if (d.activate || !Number(map.zone_active_preset)) await setActivePreset(row.id);
  return { status: 'success', preset: presetRow(row) };
};
actions.sr_zone_preset_delete = async (d, u) => {
  const { rows: [p] } = await db.query('SELECT * FROM sr_zone_presets WHERE id = $1', [Number(d.id)]);
  if (!p) throw new HttpError(404, 'ไม่พบ Pre-set');
  if (!canEditPreset(p, u)) throw new HttpError(403, 'ลบได้เฉพาะผู้สร้าง Pre-set หรือผู้ดูแลระบบ');
  await db.query('DELETE FROM sr_zone_presets WHERE id = $1', [p.id]);
  await db.query('UPDATE sr_zone_state SET preset_id = NULL WHERE preset_id = $1', [p.id]);
  const map = await settingsMap();
  if (Number(map.zone_active_preset) === Number(p.id)) await setActivePreset(null);
  return { status: 'success' };
};
/** เลือก Pre-set ที่ใช้งาน (ทั้งศาล) */
actions.sr_zone_activate = async (d, u) => {
  const { rows: [p] } = await db.query('SELECT * FROM sr_zone_presets WHERE id = $1', [Number(d.id)]);
  if (!p) throw new HttpError(404, 'ไม่พบ Pre-set');
  if (!canEditPreset(p, u) && u.role !== 'local_advisor') throw new HttpError(403, 'เปิดใช้ Pre-set ได้เฉพาะผู้สร้าง แอดมินของศาล หรือผู้ดูแลระบบ', 'FORBIDDEN'); // v2.19
  await setActivePreset(p.id);
  await zoneLog(p.id, 'activate', {}, {}, u);
  return { status: 'success', activePresetId: Number(p.id) };
};
/**
 * บันทึกผู้ส่งประจำโซน (แก้ไข / เลื่อนรอบ)
 * expect_period_start: กันเลื่อนซ้ำเมื่อมีผู้ใช้หลายคนกดพร้อมกัน
 */
actions.sr_zone_roster_save = async (d, u) => {
  const { rows: [p] } = await db.query('SELECT * FROM sr_zone_presets WHERE id = $1', [Number(d.preset_id)]);
  if (!p) throw new HttpError(404, 'ไม่พบ Pre-set');
  const cur = presetRow(p);
  const action = ['edit', 'shift'].includes(d.mode) ? d.mode : 'edit';
  if (!isZoneManager(u)) throw new HttpError(403, 'กำหนด/เลื่อนโซนจ่ายหมายได้เฉพาะแอดมินของศาลหรือผู้ดูแลระบบ', 'FORBIDDEN');
  if (d.expect_period_start !== undefined && String(cur.roster.period_start || '') !== String(d.expect_period_start || '')) {
    throw new HttpError(409, 'ตารางผู้ส่งถูกเปลี่ยนไปแล้ว (อาจมีผู้อื่นเลื่อนรอบไปก่อน) — โหลดข้อมูลใหม่แล้วตรวจสอบอีกครั้ง');
  }
  const roster = cleanRoster(d.roster, cur.zones);
  if (!roster.period_start || !roster.period_end) throw new HttpError(400, 'กรุณาระบุช่วงวันที่ของรอบ');
  const { rows } = await db.query('UPDATE sr_zone_presets SET roster=$1::jsonb, updated_by=$2, updated_at=NOW() WHERE id=$3 RETURNING *', [JSON.stringify(roster), u.username, p.id]);
  await zoneLog(p.id, action, cur.roster, roster, u);
  return { status: 'success', preset: presetRow(rows[0]) };
};
/**
 * v2.10.11: รอบ/โซนปัจจุบันของผู้ใช้ (เบา — ใช้ในแผนที่และหมุด/มือถือ เพื่อแสดงเฉพาะหมายของรอบที่ใช้งาน)
 * คืน { period_start, period_end, zone_name, role, stamp } — stamp เปลี่ยนทุกครั้งที่เลื่อน/แก้ตารางผู้ส่ง
 */
actions.sr_zone_current = async (d, u) => {
  const { rows: [p] } = await db.query("SELECT p.id, p.zones, p.roster, p.updated_at FROM sr_settings g JOIN sr_zone_presets p ON p.id::text = g.value WHERE g.key = 'zone_active_preset'");
  if (!p) return { status: 'success', current: null };
  const pr = presetRow(p); const r = pr.roster || {};
  if (!r.period_start || !r.period_end) return { status: 'success', current: null };
  let zone = null; let role = '';
  Object.entries(r.assign || {}).forEach(([zid, a]) => {
    if (!a || zone) return;
    if (a.sender_username === u.username) { zone = zid; role = 'sender'; } else if (a.backup_username === u.username) { zone = zid; role = 'backup'; }
  });
  const z = zone ? (pr.zones || []).find((x) => x.id === zone) : null;
  return { status: 'success', current: { preset_id: pr.id, period_start: r.period_start, period_end: r.period_end, zone_id: zone || '', zone_name: z ? z.name : '', role, in_roster: Boolean(zone), stamp: `${pr.id}|${r.period_start}|${r.period_end}|${zone || ''}|${new Date(p.updated_at).getTime()}` } };
};

/**
 * v2.10.13: รุ่นข้อมูลบัญชีจ่ายหมายของผู้ใช้ (เบามาก) — มือถือใช้ตรวจว่ามีการนำเข้า/แก้ไข/รายงาน หรือเลื่อนโซนหรือไม่
 */
actions.sr_issued_version = async (d, u) => {
  const owner = ownerFor(u, d.owner);
  const [{ rows: [r] }, zc] = await Promise.all([db.query(
    "SELECT COUNT(*)::int AS n, COALESCE(MAX(id), 0)::bigint AS max_id, COALESCE(EXTRACT(EPOCH FROM MAX(updated_at))::bigint, 0) AS max_upd FROM sr_issued WHERE owner = $1", [owner]),
  actions.sr_zone_current(d, u).catch(() => ({ current: null }))]);
  const stamp = (zc && zc.current && zc.current.stamp) || '';
  return { status: 'success', version: `${r.n}|${r.max_id}|${r.max_upd}|${stamp}`, count: r.n };
};

/** ย้อนการเปลี่ยนผู้ส่งครั้งล่าสุด */
actions.sr_zone_roster_undo = async (d, u) => {
  const { rows: [p] } = await db.query('SELECT * FROM sr_zone_presets WHERE id = $1', [Number(d.preset_id)]);
  if (!p) throw new HttpError(404, 'ไม่พบ Pre-set');
  if (!canEditPreset(p, u) && u.role !== 'local_advisor') throw new HttpError(403, 'ย้อนกลับได้เฉพาะผู้สร้าง Pre-set แอดมินของศาล หรือผู้ดูแลระบบ', 'FORBIDDEN'); // v2.19
  const { rows: [lg] } = await db.query("SELECT * FROM sr_zone_log WHERE preset_id = $1 AND action IN ('shift','edit') AND undone IS NOT TRUE ORDER BY id DESC LIMIT 1", [p.id]);
  if (!lg) throw new HttpError(400, 'ไม่มีการเปลี่ยนแปลงให้ย้อนกลับ');
  const before = parseJson(lg.roster_before, {});
  const { rows } = await db.query('UPDATE sr_zone_presets SET roster=$1::jsonb, updated_by=$2, updated_at=NOW() WHERE id=$3 RETURNING *', [JSON.stringify(before), u.username, p.id]);
  await db.query('UPDATE sr_zone_log SET undone = TRUE WHERE id = $1', [lg.id]);
  await zoneLog(p.id, 'undo', presetRow(p).roster, before, u);
  return { status: 'success', preset: presetRow(rows[0]) };
};
actions.sr_zone_log = async (d) => {
  const { rows } = await db.query('SELECT id, action, roster_before, roster_after, created_by, created_at, undone FROM sr_zone_log WHERE preset_id = $1 ORDER BY id DESC LIMIT 30', [Number(d.preset_id)]);
  return { status: 'success', items: rows.map((r) => ({ ...r, roster_before: parseJson(r.roster_before, {}), roster_after: parseJson(r.roster_after, {}) })) };
};
/** โซนส่วนตัว (กรณีไม่ได้อยู่ในตารางผู้ส่ง) — anchor = วันจันทร์ที่เริ่มโซนนี้ */
actions.sr_zone_set = async (d, u) => {
  if (!isZoneManager(u)) throw new HttpError(403, 'โซนจ่ายหมายกำหนดโดยแอดมินของศาล (ตารางโซนและผู้ส่ง)', 'FORBIDDEN'); // v2.20
  const presetId = Number(d.preset_id);
  const { rows: [p] } = await db.query('SELECT id, zones FROM sr_zone_presets WHERE id = $1', [presetId]);
  if (!p) throw new HttpError(404, 'ไม่พบ Pre-set');
  const zones = presetRow(p).zones;
  const key = s(d.zone_key, 40) || (zones[0] && zones[0].id) || '';
  if (!zones.some((z) => z.id === key)) throw new HttpError(400, 'ไม่พบโซนใน Pre-set');
  const anchor = s(d.anchor, 10) || mondayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor)) throw new HttpError(400, 'วันที่เริ่มโซนไม่ถูกต้อง');
  await db.query(`INSERT INTO sr_zone_state (username, preset_id, zone_key, anchor, updated_by, updated_at) VALUES ($1,$2,$3,$4,$1,NOW())
    ON CONFLICT (username) DO UPDATE SET preset_id = EXCLUDED.preset_id, zone_key = EXCLUDED.zone_key, anchor = EXCLUDED.anchor, updated_by = EXCLUDED.updated_by, updated_at = NOW()`, [u.username, presetId, key, anchor]);
  return { status: 'success', zone: { preset_id: presetId, zone_key: key, anchor, updated_by: u.username } };
};

actions.sr_settings_save = async (d, u) => {
  requireAdmin(u);
  const values = d.values && typeof d.values === 'object' ? d.values : {};
  const keys = Object.keys(values).filter((k) => /^[a-z0-9_]{1,60}$/.test(k));
  for (const k of keys) {
    await db.query('INSERT INTO sr_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, s(values[k], k === 'zone_list' ? 20000 : 5000)]);
  }
  return { status: 'success', message: 'บันทึกการตั้งค่าเรียบร้อยแล้ว', settings: await settingsMap() };
};

// ---------- อัตราค่านำหมาย ----------
actions.sr_rate_save = async (d, u) => {
  requireAdmin(u);
  const type = d.rate_type === 'paid' ? 'paid' : 'free';
  const dist = s(d.district, 200).replace(/^(อำเภอ|อ\.)\s*/, ''); const sub = s(d.subdistrict, 200).replace(/^(ตำบล|ต\.)\s*/, '');
  if (!dist || !sub) throw new HttpError(422, 'กรุณาระบุอำเภอและตำบล');
  const id = Number(d.id) || 0;
  if (id) {
    await db.query('UPDATE sr_rates SET rate_type=$1, district=$2, subdistrict=$3, exception_note=$4, rate_amount=$5, updated_at=NOW() WHERE id=$6',
      [type, dist, sub, s(d.exception_note, 300), num(d.rate_amount), id]);
  } else {
    const { rows: [m] } = await db.query('SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM sr_rates WHERE rate_type=$1', [type]);
    await db.query('INSERT INTO sr_rates (rate_type, district, subdistrict, exception_note, rate_amount, sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
      [type, dist, sub, s(d.exception_note, 300), num(d.rate_amount), m.n]);
  }
  return { status: 'success', message: id ? 'แก้ไขอัตราเรียบร้อยแล้ว' : 'เพิ่มอัตราเรียบร้อยแล้ว' };
};
actions.sr_rate_delete = async (d, u) => {
  requireAdmin(u);
  await db.query('DELETE FROM sr_rates WHERE id = $1', [Number(d.id) || 0]);
  return { status: 'success', message: 'ลบรายการเรียบร้อยแล้ว' };
};
/** นำเข้าอัตราจาก Excel/PDF (หน้าเว็บอ่านไฟล์แล้วส่งรายการมา) mode: replace = แทนที่ทั้งชุดของประเภทที่มีข้อมูล */
actions.sr_rates_import = async (d, u) => {
  requireAdmin(u);
  const paid = Array.isArray(d.paid) ? d.paid.slice(0, 2000) : [];
  const free = Array.isArray(d.free) ? d.free.slice(0, 2000) : [];
  if (!paid.length && !free.length) throw new HttpError(422, 'ไม่พบรายการอัตราในไฟล์');
  await db.tx(async (c) => {
    for (const [type, list] of [['paid', paid], ['free', free]]) {
      if (!list.length) continue;
      if (d.mode !== 'append') await c.query('DELETE FROM sr_rates WHERE rate_type = $1', [type]);
      await insertRates(type, list, c);
    }
    const meta = d.meta && typeof d.meta === 'object' ? d.meta : {};
    for (const k of ['paid_header', 'paid_notes', 'free_header_1', 'free_header_2', 'free_header_3', 'free_notes']) {
      if (meta[k]) await c.query('INSERT INTO sr_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, s(meta[k], 5000)]);
    }
  });
  return { status: 'success', message: `นำเข้าอัตราเรียบร้อย (หมายเงิน ${paid.length} / หมายฟรี ${free.length} รายการ)` };
};

// ---------- คำสั่งศาล ----------
actions.sr_order_save = async (d, u) => {
  requireAdmin(u);
  const text = s(d.order_text, 1000);
  if (!text) throw new HttpError(422, 'กรุณากรอกข้อความคำสั่งศาล');
  await db.query('INSERT INTO sr_court_orders (order_text, order_no, order_date, note, created_by) VALUES ($1,$2,$3,$4,$5)',
    [text, s(d.order_no, 100), s(d.order_date, 100), s(d.note, 1000), u.username]);
  return { status: 'success', message: 'เพิ่มคำสั่งศาลฉบับใหม่แล้ว (รายงานใหม่จะใช้คำสั่งนี้ รายงานเดิมคงคำสั่งเดิม)' };
};
actions.sr_order_delete = async (d, u) => {
  requireAdmin(u);
  const { rows: [c] } = await db.query('SELECT COUNT(*)::int AS n FROM sr_court_orders');
  if (c.n <= 1) throw new HttpError(422, 'ต้องมีคำสั่งศาลในระบบอย่างน้อย 1 รายการ');
  await db.query('DELETE FROM sr_court_orders WHERE id = $1', [Number(d.id) || 0]);
  return { status: 'success', message: 'ลบคำสั่งศาลเรียบร้อยแล้ว' };
};

// ---------- ผู้ลงนาม (ผู้ตรวจ / ผู้จ่ายเงิน / ผู้อำนวยการ / เจ้าหน้าที่เสนอ) ----------
const SIGNER_KINDS = ['inspector', 'payer', 'director', 'officer'];
actions.sr_signer_save = async (d, u) => {
  const kind = SIGNER_KINDS.includes(d.kind) ? d.kind : '';
  if (!kind) throw new HttpError(422, 'ประเภทผู้ลงนามไม่ถูกต้อง');
  // ผู้ตรวจ/ผู้จ่ายเงิน: เจ้าหน้าที่ทุกคนเพิ่มได้ (ตามที่ใช้งานจริงในการรายงานหมาย) — ผู้อำนวยการ/เจ้าหน้าที่เสนอ: เฉพาะแอดมิน
  if (!['inspector', 'payer'].includes(kind)) requireAdmin(u);
  const name = s(d.full_name, 200);
  if (!name) throw new HttpError(422, 'กรุณากรอกชื่อ-สกุล');
  const id = Number(d.id) || 0;
  const isDefault = bool(d.is_default);
  return db.tx(async (c) => {
    if (id) {
      const { rows: [old] } = await c.query('SELECT created_by, kind FROM sr_signers WHERE id = $1', [id]);
      if (!old) throw new HttpError(404, 'ไม่พบรายชื่อ');
      if (!isAdmin(u) && old.created_by !== u.username) throw new HttpError(403, 'แก้ไขได้เฉพาะรายชื่อที่ตนเองเพิ่ม (หรือผู้ดูแลระบบ)');
    }
    if (isDefault) {
      if (!isAdmin(u)) throw new HttpError(403, 'การตั้งเป็นค่าเริ่มต้นของทุกคนทำได้เฉพาะผู้ดูแลระบบ');
      await c.query('UPDATE sr_signers SET is_default = FALSE WHERE kind = $1', [kind]);
    }
    const vals = [kind, name, s(d.position, 300), bool(d.acting), s(d.acting_title, 300), isDefault];
    let newId = id;
    if (id) await c.query('UPDATE sr_signers SET kind=$1, full_name=$2, position=$3, acting=$4, acting_title=$5, is_default=$6 WHERE id=$7', [...vals, id]);
    else {
      const { rows: [r] } = await c.query('INSERT INTO sr_signers (kind, full_name, position, acting, acting_title, is_default, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [...vals, u.username]);
      newId = Number(r.id);
    }
    return { status: 'success', id: newId, message: id ? 'แก้ไขรายชื่อเรียบร้อยแล้ว' : 'เพิ่มรายชื่อเรียบร้อยแล้ว' };
  });
};
actions.sr_signer_delete = async (d, u) => {
  const id = Number(d.id) || 0;
  const { rows: [old] } = await db.query('SELECT created_by, kind FROM sr_signers WHERE id = $1', [id]);
  if (!old) throw new HttpError(404, 'ไม่พบรายชื่อ');
  if (!isAdmin(u) && old.created_by !== u.username) throw new HttpError(403, 'ลบได้เฉพาะรายชื่อที่ตนเองเพิ่ม (หรือผู้ดูแลระบบ)');
  await db.query('DELETE FROM sr_signers WHERE id = $1', [id]);
  return { status: 'success', message: 'ลบรายชื่อเรียบร้อยแล้ว' };
};

// ---------- บัญชีจ่ายหมาย (นำเข้า Excel) ----------
/**
 * d.items = รายการจากไฟล์ "บัญชีจ่ายหมาย พนักงานศาลนี้ส่ง" (หน้าเว็บอ่านด้วย SheetJS + report-logic.js)
 * d.receipts = [{index, receipt_ref, entry_date}] จากไฟล์บัญชีใบเสร็จ (ถ้ามี)
 */
actions.sr_issued_import = async (d, u) => {
  const owner = ownerFor(u, d.owner);
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 3000).map(cleanIssued);
  if (!items.length) throw new HttpError(422, 'ไม่พบรายการหมายในไฟล์');
  const period = d.period || {};
  const ps = s(period.start, 20); const pe = s(period.end, 20);
  /*
   * v2.10: ยึด "รอบการส่ง" ของรายการเดิมเป็นหลัก — หมายที่มีอยู่แล้ว (เลข ต./เลขคดี + ผู้รับ + บ้านเลขที่) ไม่นำเข้าซ้ำ
   * ไม่ย้ายรอบ/ลำดับ/ข้อมูลเดิม (กันรายการของรอบก่อนเลื่อนมาซ้อนในรอบใหม่) — เติมได้เฉพาะเลขใบเสร็จที่ยังว่าง
   * นำเข้าเฉพาะรายการใหม่ตามลำดับในไฟล์
   */
  const out = await db.tx(async (c) => {
    /*
     * v2.10.17: หมายเดียวกัน = เลขคดี + ผู้รับ + บ้านเลขที่/หมู่ (คีย์เดิม) + "หมายอะไร" เดียวกัน + รอบการส่งที่ซ้อนกับไฟล์นี้
     * — เดิมดูแค่คีย์เดิม ทำให้หมายใหม่ของคดี/ผู้รับเดิมในรอบใหม่ (เช่น หมายนัดครั้งถัดไป) ถูกตัดว่า "มีอยู่แล้ว"
     * รายการใหม่ที่คีย์เดิมถูกใช้แล้ว → เก็บด้วยคีย์ "คีย์เดิม#รอบ#หมายอะไร"
     */
    const keys = items.map(dedupeKey);
    const stypeKey = (v) => norm(v).replace(/และสำเนา.*$/, '');
    // คีย์ฐาน = คีย์เดิมที่ตัดส่วน "#รอบ#หมายอะไร" ออก
    const { rows: ex } = await c.query(
      `SELECT * FROM (SELECT id, dedupe_key, period_start, period_end, seq, summon_type, deleted_at, report_status,
          to_char(reported_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS reported_day,
          regexp_replace(dedupe_key, '#(\\d{4}-\\d{2}-\\d{2})?#.*$', '') AS base
         FROM sr_issued WHERE owner = $1) s WHERE base = ANY($2::text[]) ORDER BY id`, [owner, Array.from(new Set(keys))]);
    const byBase = new Map();
    ex.forEach((r) => { if (!byBase.has(r.base)) byBase.set(r.base, []); byBase.get(r.base).push(r); });
    const usedKeys = new Set(ex.map((r) => r.dedupe_key));
    const overlaps = (r) => !ps || !pe || !r.period_start || !r.period_end || (r.period_start <= pe && r.period_end >= ps);
    /*
     * v2.20.1: หมายส่งได้มากกว่า 1 ครั้ง — รายการเดิมที่รายงานผลไปแล้วก่อนวันแรกของไฟล์นี้ ไม่ใช่หมายที่จ่ายในไฟล์นี้
     * → นำเข้าเป็นรายการใหม่ แม้ช่วงวันที่ของไฟล์จะซ้อนกับรอบเดิม
     */
    const servedBefore = (r) => Boolean(ps && r.report_status !== 'none' && !r.deleted_at && r.reported_day && r.reported_day < ps);
    const fresh = []; const skipped = []; const seenInFile = new Set();
    items.forEach((it, i) => {
      const base = keys[i];
      const st = stypeKey(it.summon_type);
      const fk = base + '#' + st;
      if (seenInFile.has(fk)) { skipped.push({ seq: it.seq, case_no: it.t_no || it.black_no, recipient: it.recipient, summon_type: it.summon_type, reason: 'ซ้ำในไฟล์เดียวกัน' }); return; }
      seenInFile.add(fk);
      const cands = byBase.get(base) || [];
      const sameType = cands.filter((r) => !r.summon_type || !st || stypeKey(r.summon_type) === st);
      const old = sameType.find((r) => overlaps(r) && !servedBefore(r));
      if (old) {
        skipped.push({ id: Number(old.id), _it: it, seq: it.seq, case_no: it.t_no || it.black_no, recipient: it.recipient, summon_type: it.summon_type,
          reason: old.deleted_at ? 'ถูกลบไว้' : 'มีอยู่แล้ว', period_start: old.period_start, period_end: old.period_end, same_round: old.period_start === ps && old.period_end === pe, pending: !old.deleted_at && old.report_status === 'none' });
        if (it.receipt_ref && !old.deleted_at) fresh.push({ fill: old.id, it });
        return;
      }
      let k = base;
      if (usedKeys.has(k)) k = `${base}#${ps || ''}#${st}`;
      for (let n = 2; usedKeys.has(k); n++) k = `${base}#${ps || ''}#${st}#${n}`;
      usedKeys.add(k);
      const prev = sameType.filter((r) => !r.deleted_at && r.report_status === 'none' && r.period_end && r.period_end < ps).pop(); // รอบก่อนยังไม่รายงาน
      fresh.push({ it, k, again: cands.length > 0, pending_prev: prev ? { id: Number(prev.id), period_start: prev.period_start, period_end: prev.period_end } : null });
    });
    const toInsert = fresh.filter((x) => !x.fill);
    let b = null;
    if (toInsert.length) {
      ({ rows: [b] } = await c.query('INSERT INTO sr_batches (owner, kind, source_file, period_start, period_end, item_count) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [owner, 'issued', s(d.source_file, 300), ps, pe, toInsert.length]));
    }
    const cols = ISSUED_FIELDS;
    const insertedIds = []; const inserted = [];
    // v2.11.2: ลำดับ = ลำดับในไฟล์ที่นำเข้าล่าสุด (รายการที่มีอยู่แล้วในไฟล์นี้ก็เรียงตามไฟล์นี้)
    const ordBase = (Date.now() - 1577836800000) * 10000; // ไม่เกิน 2^53
    const ordOf = (it, i) => ordBase + Math.min(9999, Math.max(0, Number(it.seq) || i + 1));
    const idxOf = new Map(items.map((it, i) => [it, i]));
    // v2.20.1: บันทึกเป็นชุด (เดิมส่งคำสั่งไปฐานข้อมูลทีละรายการ) · updated_at เปลี่ยน → มือถือรู้ว่ามีการนำเข้าอีกครั้ง
    // รายการเดิมที่ไม่มีช่วงวันที่ (เพิ่มเอง) และยังไม่รายงาน → เข้ารอบของไฟล์นี้
    const again = skipped.filter((x) => x.id && x.reason === 'มีอยู่แล้ว' && x._it);
    if (again.length) {
      await c.query(`UPDATE sr_issued i SET ord = x.ord, seq = x.seq, updated_at = NOW(),
          period_start = CASE WHEN i.period_start = '' AND i.period_end = '' AND i.report_status = 'none' THEN $4 ELSE i.period_start END,
          period_end = CASE WHEN i.period_start = '' AND i.period_end = '' AND i.report_status = 'none' THEN $5 ELSE i.period_end END
        FROM UNNEST($1::bigint[], $2::bigint[], $3::int[]) AS x(id, ord, seq) WHERE i.id = x.id`,
      [again.map((x) => x.id), again.map((x) => ordOf(x._it, idxOf.get(x._it) || 0)), again.map((x) => Number(x._it.seq) || 0), ps, pe]);
    }
    if (toInsert.length) {
      const colType = (f) => (f === 'seq' ? 'integer' : f === 'price' ? 'numeric' : 'text');
      const { rows: ins } = await c.query(`
        INSERT INTO sr_issued (owner, batch_id, dedupe_key, period_start, period_end, ord, ${cols.join(', ')})
        SELECT $1, $2, x._key, $3, $4, x._ord, ${cols.map((f) => 'x.' + f).join(', ')}
          FROM jsonb_to_recordset($5::jsonb) AS x(_key text, _ord bigint, ${cols.map((f) => `${f} ${colType(f)}`).join(', ')}) ORDER BY x._ord
        ON CONFLICT (owner, dedupe_key) DO NOTHING RETURNING id, dedupe_key`,
      [owner, b.id, ps, pe, JSON.stringify(toInsert.map((x) => ({ ...x.it, _key: x.k, _ord: ordOf(x.it, idxOf.get(x.it) || 0) })))]);
      const idOf = new Map(ins.map((r) => [r.dedupe_key, Number(r.id)]));
      for (const x of toInsert) {
        const nid = idOf.get(x.k); if (!nid) continue;
        insertedIds.push(nid); inserted.push({ id: nid, seq: x.it.seq, case_no: x.it.t_no || x.it.black_no, recipient: x.it.recipient, summon_type: x.it.summon_type, again: x.again, pending_prev: x.pending_prev });
      }
    }
    let filled = 0;
    for (const x of fresh.filter((y) => y.fill)) {
      const { rowCount } = await c.query(`UPDATE sr_issued SET receipt_ref = $1, entry_date = CASE WHEN entry_date = '' THEN $2 ELSE entry_date END, updated_at = NOW()
        WHERE id = $3 AND coalesce(receipt_ref, '') = ''`, [x.it.receipt_ref, x.it.entry_date || '', x.fill]);
      filled += rowCount;
    }
    return { batch_id: b ? Number(b.id) : null, inserted: insertedIds.length, skipped: skipped.length, filled, insertedList: inserted, skippedList: skipped.slice(0, 500).map(({ _it, ...x }) => x) };
  });
  return { status: 'success', ...out, updated: 0, period: { start: ps, end: pe },
    message: `บัญชีจ่ายหมาย ${items.length} รายการ — เพิ่มใหม่ ${out.inserted} · มีอยู่แล้ว ${out.skipped} (ไม่นำเข้าซ้ำ)${(out.skippedList || []).some((x) => x.reason === 'ถูกลบไว้') ? ` · ในนั้นเป็นรายการที่ลบไว้ ${(out.skippedList || []).filter((x) => x.reason === 'ถูกลบไว้').length}` : ''}${out.filled ? ` · เติมเลขใบเสร็จ ${out.filled}` : ''}` };
};

/** นำเข้าบัญชีใบเสร็จ (accexpense): จับคู่กับหมายที่มีอยู่แล้วด้วยเลข ต./เลขคดี + ผู้รับ */
actions.sr_receipts_import = async (d, u) => {
  const owner = ownerFor(u, d.owner);
  const list = (Array.isArray(d.receipts) ? d.receipts : []).slice(0, 3000);
  const { rows } = await db.query('SELECT id, t_no, black_no, recipient, subdistrict, period_start, period_end FROM sr_issued WHERE owner = $1 AND deleted_at IS NULL ORDER BY period_end DESC, id DESC', [owner]);
  const nameKey = (v) => norm(v).replace(/(จำเลย|โจทก์|ผู้ร้อง|ผู้คัดค้าน|ผู้เสียหาย).*$/, '');
  let matched = 0; const unmatched = [];
  const used = new Set(); const upd = [];
  for (const rc of list) {
    let best = null; let bestScore = 0;
    for (const r of rows) {
      if (used.has(r.id)) continue;
      let sc = 0;
      if (r.t_no) { if (rc.t_no && caseKey(rc.t_no) === caseKey(r.t_no)) sc += 5; } // หมาย ต. จับคู่ด้วยเลข ต. เท่านั้น
      else if (!rc.t_no && rc.black_no && caseKey(rc.black_no) === caseKey(r.black_no)) sc += 4;
      if (!sc) continue;
      if (nameKey(rc.recipient) && nameKey(rc.recipient) === nameKey(r.recipient)) sc += 3;
      if (norm(rc.subdistrict) === norm(r.subdistrict)) sc += 1;
      // v2.20.1: หมายเดียวกันมีหลายรอบ → ใบเสร็จเป็นของรอบที่วันที่ลงข้อมูลอยู่ในช่วง
      if (r.period_start && r.period_end && rc.entry_date >= r.period_start && rc.entry_date <= r.period_end) sc += 0.5;
      if (sc > bestScore) { bestScore = sc; best = r; }
    }
    if (best) {
      used.add(best.id); matched++;
      upd.push([best.id, s(rc.receipt_ref, 200), s(rc.entry_date, 20)]);
    } else unmatched.push(s(rc.t_no || rc.black_no, 60) + ' ' + s(rc.recipient, 100));
  }
  if (upd.length) {
    await db.query(`UPDATE sr_issued i SET receipt_ref = x.ref, entry_date = CASE WHEN x.d <> '' THEN x.d ELSE i.entry_date END, updated_at = NOW()
      FROM UNNEST($1::bigint[], $2::text[], $3::text[]) AS x(id, ref, d) WHERE i.id = x.id`, [upd.map((x) => x[0]), upd.map((x) => x[1]), upd.map((x) => x[2])]);
  }
  return { status: 'success', matched, unmatched, message: `จับคู่ใบเสร็จได้ ${matched} จาก ${list.length} รายการ` };
};

actions.sr_issued_list = async (d, u) => {
  const owner = d.all && isAdmin(u) ? null : ownerFor(u, d.owner);
  const params = []; const where = [];
  if (owner) { params.push(owner); where.push(`owner = $${params.length}`); }
  if (d.from) { params.push(s(d.from, 10)); where.push(`(period_end = '' OR period_end >= $${params.length})`); }
  if (d.to) { params.push(s(d.to, 10)); where.push(`(period_start = '' OR period_start <= $${params.length})`); }
  if (d.status && ['none', 'saved', 'printed'].includes(d.status)) { params.push(d.status); where.push(`report_status = $${params.length}`); }
  where.push(d.deleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'); // v2.11.4: รายการที่ลบแยกออก
  const { rows } = await db.query(`SELECT * FROM sr_issued ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY period_end DESC, ord ASC NULLS LAST, seq ASC, id ASC LIMIT 3000`, params);
  const { rows: batches } = await db.query(`SELECT id, owner, source_file, period_start, period_end, item_count, created_at FROM sr_batches
    ${owner ? 'WHERE owner = $1' : ''} ORDER BY id DESC LIMIT 50`, owner ? [owner] : []);
  return { status: 'success', items: rows.map(issuedRow), batches };
};

actions.sr_issued_get = async (d, u) => {
  const { rows: [r] } = await db.query('SELECT * FROM sr_issued WHERE id = $1', [Number(d.id) || 0]);
  if (!r) throw new HttpError(404, 'ไม่พบรายการหมาย');
  if (r.owner !== u.username && !isAdmin(u)) throw new HttpError(403, 'ไม่มีสิทธิ์เข้าถึงรายการนี้');
  return { status: 'success', item: issuedRow(r) };
};

/** เพิ่มหมายเอง (กรณีไม่มีในไฟล์ Excel) หรือแก้ข้อมูลพื้นฐาน */
actions.sr_issued_upsert = async (d, u) => {
  const id = Number(d.id) || 0;
  const it = cleanIssued(d.item || {});
  // v2.8.2: แก้บ้านเลขที่/หมู่ → ข้อความที่อยู่ต้องตรงกัน (เดิมช่องแยกเปลี่ยนแต่ข้อความที่อยู่ยังเป็นค่าเก่า ทำให้แผนที่/รายงานแสดงต่างกัน)
  if (it.house_no || it.moo) {
    const raw = String(it.address_raw || '').replace(/\s+/g, ' ').trim();
    const rawHouse = raw.split(/\s(?:ม\.|หมู่)/)[0].trim();
    const rawMoo = (raw.match(/(?:^|\s)(?:ม\.|หมู่(?:ที่)?)\s*([^\s]+)/) || [])[1] || '';
    if (!raw || (it.house_no && rawHouse !== String(it.house_no).trim()) || (it.moo && rawMoo !== String(it.moo).trim())) {
      it.address_raw = [it.house_no, it.moo ? 'ม. ' + it.moo : '', it.soi ? 'ซ. ' + it.soi : '', it.road ? 'ถ. ' + it.road : ''].filter(Boolean).join(' ');
    }
  }
  if (!it.t_no && !it.black_no) throw new HttpError(422, 'กรุณาระบุเลขหมาย ต. หรือหมายเลขคดีดำ');
  if (id) {
    const { rows: [old] } = await db.query('SELECT owner FROM sr_issued WHERE id = $1', [id]);
    if (!old) throw new HttpError(404, 'ไม่พบรายการหมาย');
    if (old.owner !== u.username && !isAdmin(u)) throw new HttpError(403, 'ไม่มีสิทธิ์แก้ไขรายการนี้');
    const sets = ISSUED_FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ');
    await db.query(`UPDATE sr_issued SET ${sets}, updated_at = NOW() WHERE id = $${ISSUED_FIELDS.length + 1}`, [...ISSUED_FIELDS.map((f) => it[f]), id]);
    // v2.11.2: แก้เลขคดีแล้ว → แบบรายงานที่บันทึกไว้ใช้เลขใหม่ด้วย (คีย์กันซ้ำคงเดิม — นำเข้าไฟล์เดิมซ้ำไม่สร้างรายการเลขผิดกลับมา)
    const rc = d.report_case && typeof d.report_case === 'object' ? d.report_case : null;
    if (rc) {
      const patch = { black_no: it.black_no, red_no: it.red_no, t_no: it.t_no };
      if (rc.case_kind) patch.case_kind = s(rc.case_kind, 20);
      if (/^\d{4}-\d{2}-\d{2}$/.test(str(rc.issue_date))) patch.issue_date = str(rc.issue_date);
      await db.query(`UPDATE sr_issued SET report = report || $1::jsonb WHERE id = $2 AND report IS NOT NULL AND jsonb_typeof(report) = 'object'`, [JSON.stringify(patch), id]);
    }
    return { status: 'success', id, message: 'แก้ไขข้อมูลหมายเรียบร้อยแล้ว' };
  }
  const owner = ownerFor(u, d.owner);
  const { rows: [r] } = await db.query(`INSERT INTO sr_issued (owner, dedupe_key, ${ISSUED_FIELDS.join(', ')})
    VALUES ($1,$2, ${ISSUED_FIELDS.map((_, i) => '$' + (i + 3)).join(', ')})
    ON CONFLICT (owner, dedupe_key) DO UPDATE SET updated_at = NOW() RETURNING id`, [owner, dedupeKey(it), ...ISSUED_FIELDS.map((f) => it[f])]);
  return { status: 'success', id: Number(r.id), message: 'เพิ่มรายการหมายเรียบร้อยแล้ว' };
};

actions.sr_issued_delete = async (d, u) => {
  /*
   * v2.11.4: ลบแบบเก็บประวัติ — แยกออกจากรายการที่จะส่งหมาย/รายงานหมาย แต่ไม่ลบถาวร
   * กู้คืนได้ (sr_issued_restore) และการนำเข้า Excel ซ้ำจะไม่สร้างรายการนี้กลับมา (คีย์กันซ้ำยังอยู่)
   */
  const ids = (Array.isArray(d.ids) ? d.ids : [d.id]).map(Number).filter(Boolean).slice(0, 3000);
  if (!ids.length) throw new HttpError(422, 'ไม่ได้เลือกรายการ');
  const reason = s(d.reason, 300);
  const p = [ids, u.username, reason];
  const r = await db.query(`UPDATE sr_issued SET deleted_at = NOW(), deleted_by = $2, delete_reason = $3, updated_at = NOW()
    WHERE id = ANY($1::bigint[]) AND deleted_at IS NULL ${isAdmin(u) ? '' : 'AND owner = $2'}`, p);
  return { status: 'success', deleted: r.rowCount, message: `ลบ ${r.rowCount} รายการออกจากรายการจ่ายหมายแล้ว (เก็บประวัติไว้ กู้คืนได้)` };
};

/** v2.12.0: ระบุพิกัดส่งหมายเอง (ไม่ต้องแนบภาพ) — lat/lng ว่าง = ล้างพิกัด */
actions.sr_issued_pin = async (d, u) => {
  const id = Number(d.id) || 0;
  const clear = d.lat === null || d.lat === '' || d.lat === undefined;
  const lat = Number(d.lat); const lng = Number(d.lng);
  if (!clear && !(Number.isFinite(lat) && Number.isFinite(lng) && lat > 5 && lat < 21 && lng > 97 && lng < 106)) throw new HttpError(422, 'พิกัดไม่ถูกต้อง (ต้องอยู่ในประเทศไทย เช่น 17.4144, 102.7881)');
  const r = await db.query(`UPDATE sr_issued SET pin_lat = $1, pin_lng = $2, pin_by = $3, pin_at = ${clear ? 'NULL' : 'NOW()'}, updated_at = NOW()
    WHERE id = $4 AND deleted_at IS NULL AND ($5::boolean OR owner = $6)`, [clear ? null : lat, clear ? null : lng, clear ? null : u.username, id, isAdmin(u), u.username]);
  if (!r.rowCount) throw new HttpError(404, 'ไม่พบรายการ หรือไม่มีสิทธิ์แก้ไข');
  return { status: 'success', message: clear ? 'ล้างพิกัดที่ระบุเองแล้ว' : 'บันทึกพิกัดส่งหมายแล้ว' };
};

/** v2.11.4: กู้คืนรายการจ่ายหมายที่ลบ */
actions.sr_issued_restore = async (d, u) => {
  const ids = (Array.isArray(d.ids) ? d.ids : [d.id]).map(Number).filter(Boolean).slice(0, 3000);
  if (!ids.length) throw new HttpError(422, 'ไม่ได้เลือกรายการ');
  const r = await db.query(`UPDATE sr_issued SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = NOW()
    WHERE id = ANY($1::bigint[]) AND deleted_at IS NOT NULL ${isAdmin(u) ? '' : 'AND owner = $2'}`, isAdmin(u) ? [ids] : [ids, u.username]);
  return { status: 'success', restored: r.rowCount, message: `กู้คืน ${r.rowCount} รายการแล้ว` };
};

/** บันทึกข้อมูลแบบฟอร์มรายงานผลหมาย (ภาพที่ 1-2) */
/**
 * บันทึกการเบิกหมายฟรี (หลายรายการพร้อมกัน — ปรับรายการในหมู่บ้านเดียวกันเป็นครึ่งหนึ่ง)
 * items = [{ id, mode: 'none'|'full'|'half', eff, amount, base, at }]
 */
actions.sr_claims_save = async (d, u) => {
  const items = Array.isArray(d.items) ? d.items.slice(0, 500) : [];
  if (!items.length) return { status: 'success', saved: 0 };
  const ids = items.map((x) => Number(x && x.id) || 0).filter(Boolean);
  const { rows } = await db.query('SELECT id, owner FROM sr_issued WHERE id = ANY($1::bigint[])', [ids]);
  const own = new Map(rows.map((r) => [Number(r.id), r.owner]));
  const upd = new Map();
  for (const x of items) {
    const id = Number(x && x.id) || 0;
    if (!own.has(id)) continue;
    if (own.get(id) !== u.username && !isAdmin(u)) throw new HttpError(403, 'ไม่มีสิทธิ์แก้ไขการเบิกหมายของผู้อื่น');
    const mode = ['none', 'full', 'half'].includes(x.mode) ? x.mode : 'none';
    const fc = {
      mode, eff: mode === 'none' ? 'none' : (x.eff === 'half' ? 'half' : 'full'),
      amount: mode === 'none' ? 0 : Math.max(0, Math.round((Number(x.amount) || 0) * 100) / 100),
      base: Math.max(0, Math.round((Number(x.base) || 0) * 100) / 100),
      at: s(x.at, 40), by: u.username,
    };
    upd.set(id, JSON.stringify(fc));
  }
  if (upd.size) {
    await db.query('UPDATE sr_issued i SET free_claim = x.fc::jsonb, updated_at = NOW() FROM UNNEST($1::bigint[], $2::text[]) AS x(id, fc) WHERE i.id = x.id', [[...upd.keys()], [...upd.values()]]);
  }
  return { status: 'success', saved: upd.size };
};

/**
 * v2.10: บันทึกใบเสร็จที่อ่านจากไฟล์สแกน (PDF/ภาพ) ให้หมาย — d.items = [{ id, type: 'pink'|'efiling', book, no, date }]
 * เก็บที่ receipt_scan + receipt_ref และอัปเดตแบบรายงานที่บันทึกไว้แล้ว (เล่มที่/เลขที่/วันที่รับเงิน) โดยไม่เปลี่ยนสถานะรายงาน
 */
actions.sr_issued_receipt = async (d, u) => {
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 1000);
  const ids = items.map((x) => Number(x && x.id) || 0).filter(Boolean);
  if (!ids.length) throw new HttpError(422, 'ไม่มีรายการใบเสร็จที่จะบันทึก');
  const { rows } = await db.query('SELECT id, owner, report FROM sr_issued WHERE id = ANY($1::bigint[])', [ids]);
  const byId = new Map(rows.map((r) => [Number(r.id), r]));
  const digits = (v) => str(v).replace(/[๐-๙]/g, (c) => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c)).replace(/\D+/g, '');
  let saved = 0; const skipped = [];
  for (const x of items) {
    const r = byId.get(Number(x.id));
    if (!r) { skipped.push({ id: x.id, reason: 'ไม่พบหมาย' }); continue; }
    if (r.owner !== u.username && !isAdmin(u)) { skipped.push({ id: x.id, reason: 'ไม่ใช่หมายของคุณ' }); continue; }
    const type = x.type === 'efiling' ? 'efiling' : 'pink';
    const b = digits(x.book); const n = digits(x.no);
    if (!b || !n) { skipped.push({ id: x.id, reason: 'เลขใบเสร็จไม่ครบ' }); continue; }
    const book = type === 'efiling' ? 'D' + b.slice(-4) : b;
    const no = type === 'efiling' ? 'ค ' + n.slice(-6).padStart(6, '0') : String(parseInt(n, 10));
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(x.date)) ? str(x.date) : '';
    const scan = { type, book, no, date, src: s(x.src, 200), at: new Date().toISOString(), by: u.username };
    let report = r.report;
    if (report && typeof report === 'string') { try { report = JSON.parse(report); } catch (_) { report = null; } }
    if (report && typeof report === 'object') {
      report = { ...report, rcpt_type: type, rcpt_book: book, rcpt_no: no };
      if (date) { report.receipt_date = date; report.issue_date = date; } // วันที่ออกใบเสร็จ = วันที่จ่ายหมาย
    }
    await db.query('UPDATE sr_issued SET receipt_scan = $1::jsonb, receipt_ref = $2, report = COALESCE($3::jsonb, report), updated_at = NOW() WHERE id = $4',
      [JSON.stringify(scan), `${book}/${no}`, report ? JSON.stringify(report) : null, r.id]);
    saved += 1;
  }
  return { status: 'success', saved, skipped, message: `บันทึกใบเสร็จ ${saved} รายการ${skipped.length ? ` · ข้าม ${skipped.length}` : ''}` };
};

/**
 * v2.11.0: ข้อมูลที่ระบุล่วงหน้าก่อนรายงานหมาย (หมาย ต.: เลขที่/วันที่หนังสือนำส่ง)
 * เก็บที่ prefill และเติมในแบบรายงานที่บันทึกไว้แล้ว (ไม่เปลี่ยนสถานะรายงาน)
 */
actions.sr_issued_prefill = async (d, u) => {
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 1000);
  const ids = items.map((x) => Number(x && x.id) || 0).filter(Boolean);
  if (!ids.length) throw new HttpError(422, 'ไม่มีรายการที่จะบันทึก');
  const { rows } = await db.query('SELECT id, owner, report, prefill FROM sr_issued WHERE id = ANY($1::bigint[])', [ids]);
  const byId = new Map(rows.map((r) => [Number(r.id), r]));
  let saved = 0;
  for (const x of items) {
    const r = byId.get(Number(x.id));
    if (!r || (r.owner !== u.username && !isAdmin(u))) continue;
    const pf = Object.assign({}, r.prefill && typeof r.prefill === 'object' ? r.prefill : {});
    if (x.letter_no !== undefined) pf.letter_no = s(x.letter_no, 120);
    if (x.letter_date !== undefined) pf.letter_date = /^\d{4}-\d{2}-\d{2}$/.test(str(x.letter_date)) ? str(x.letter_date) : '';
    // v2.14.0: ผลการส่งหมายที่รายงานจากแอป (ไม่มีภาพ) — ใช้เป็นค่าเริ่มต้นของแบบรายงานหน้าเว็บ
    if (x.field_result !== undefined) {
      const fr = x.field_result && typeof x.field_result === 'object' ? x.field_result : null;
      if (!fr) delete pf.field_result;
      else {
        const code = /^\d{3}$/.test(str(fr.code)) ? str(fr.code) : '';
        if (!code) throw new HttpError(422, 'ผลการส่งหมายไม่ถูกต้อง');
        const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(str(v)) ? str(v) : '');
        const n = (v) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : null);
        pf.field_result = {
          code, extra: s(fr.extra, 300), reason_type: ['unserved', 'signed', 'db', 'other'].includes(str(fr.reason_type)) ? str(fr.reason_type) : 'other',
          reason: s(fr.reason, 300), serve_date: iso(fr.serve_date), note: s(fr.note, 500), has_photo: fr.has_photo === true,
          lat: n(fr.lat), lng: n(fr.lng), by: u.username, at: new Date().toISOString(),
        };
      }
    }
    pf.at = new Date().toISOString(); pf.by = u.username;
    // v2.11.3: วันที่จ่ายหมาย (ผู้ใช้ระบุเอง) → entry_date และ issue_date ของแบบรายงานที่บันทึกแล้ว
    const ed = x.entry_date !== undefined ? (/^\d{4}-\d{2}-\d{2}$/.test(str(x.entry_date)) ? str(x.entry_date) : '') : null;
    let report = r.report;
    if (report && typeof report === 'string') { try { report = JSON.parse(report); } catch (_) { report = null; } }
    if (report && typeof report === 'object') {
      report = { ...report };
      if (pf.letter_no) report.letter_no = pf.letter_no;
      if (pf.letter_date) report.letter_date = pf.letter_date;
      if (ed) report.issue_date = ed;
    }
    await db.query('UPDATE sr_issued SET prefill = $1::jsonb, report = COALESCE($2::jsonb, report), entry_date = COALESCE($4, entry_date), updated_at = NOW() WHERE id = $3',
      [JSON.stringify(pf), report ? JSON.stringify(report) : null, r.id, ed]);
    saved += 1;
  }
  return { status: 'success', saved, message: `บันทึกข้อมูลล่วงหน้า ${saved} รายการ` };
};

actions.sr_report_save = async (d, u) => {
  const id = Number(d.id) || 0;
  const { rows: [old] } = await db.query('SELECT owner, report_status FROM sr_issued WHERE id = $1', [id]);
  if (!old) throw new HttpError(404, 'ไม่พบรายการหมาย');
  if (old.owner !== u.username && !isAdmin(u)) throw new HttpError(403, 'ไม่มีสิทธิ์บันทึกรายงานของผู้อื่น');
  const report = d.report && typeof d.report === 'object' ? d.report : {};
  const json = JSON.stringify(report);
  if (json.length > 60000) throw new HttpError(413, 'ข้อมูลรายงานใหญ่เกินไป');
  const status = d.status === 'printed' || old.report_status === 'printed' ? 'printed' : 'saved';
  await db.query('UPDATE sr_issued SET report = $1::jsonb, report_status = $2, reported_at = NOW(), updated_at = NOW() WHERE id = $3', [json, status, id]);
  // จำเลขใบเสร็จล่าสุดของผู้ใช้ (แยก ชมพู / e-Filing) — เล่มเดิมเก็บเลขที่สูงสุด
  let rcptLast;
  const rt = report.rcpt_type === 'efiling' ? 'efiling' : 'pink';
  if (report.money_type === 'paid' && report.rcpt_book && report.rcpt_no) {
    const key = 'rcpt_last:' + u.username;
    const { rows: [rl] } = await db.query('SELECT value FROM sr_settings WHERE key = $1', [key]);
    try { rcptLast = JSON.parse((rl && rl.value) || '{}') || {}; } catch (_) { rcptLast = {}; }
    const num = (v) => parseInt(String(v || '').replace(/\D+/g, ''), 10) || 0;
    const prev = rcptLast[rt];
    if (!prev || prev.book !== String(report.rcpt_book) || num(report.rcpt_no) >= num(prev.no)) {
      rcptLast[rt] = { book: s(report.rcpt_book, 20), no: s(report.rcpt_no, 20), at: new Date().toISOString() };
      await db.query('INSERT INTO sr_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, JSON.stringify(rcptLast)]);
    }
  }
  return { status: 'success', report_status: status, rcptLast, message: 'บันทึกรายงานผลหมายเรียบร้อยแล้ว' };
};

// ---------- บันทึกข้อความ / ใบสำคัญรับเงิน (summon-report) ----------
const MEMO_FIELDS = ['round_label', 'doc_no', 'doc_date', 'period_start', 'period_end', 'reporter_name', 'reporter_position', 'reporter_address',
  'officer_name', 'officer_position', 'director_name', 'director_acting', 'payer_name', 'payer_position', 'receipt_date', 'note'];
const ITEM_FIELDS = ['issued_id', 'case_prefix', 'case_no', 'issue_date', 'serve_date', 'summon_type', 'recipient_role', 'house_no', 'moo',
  'subdistrict', 'district', 'province', 'base_rate', 'claim_rate', 'calc_rule'];

/** v2.17.5: เติม claim_rate/calc_rule ให้รายการที่ยังไม่มี (ไม่ทับค่าที่คำนวณมาแล้ว) — คืน true ถ้ามีการเติม */
/** v2.17.5: ราคาหมาย (base_rate) ที่เป็น 0 → หาจากตารางอัตราค่านำหมายฟรีในฐานข้อมูล (กรณีหน้าเว็บยังโหลดอัตราไม่เสร็จ) */
async function fillBaseRates(items) {
  if (!items.some((it) => !(num(it.base_rate) > 0))) return;
  const { rows } = await db.query("SELECT rate_type, district, subdistrict, exception_note, rate_amount::float AS rate_amount FROM sr_rates WHERE rate_type = 'free' ORDER BY sort_order, id");
  items.forEach((it) => {
    if (num(it.base_rate) > 0) return;
    const r = ReportLogic.findRate(rows, 'free', it.district, it.subdistrict, it.moo);
    if (r && num(r.rate_amount) > 0) { it.base_rate = num(r.rate_amount); it.claim_rate = undefined; }
  });
}
function fillClaimRates(items) {
  const has = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v));
  const miss = items.some((it) => !has(it.claim_rate) || (num(it.claim_rate) === 0 && num(it.base_rate) > 0 && it.calc_rule !== 'duplicate'));
  if (!miss) return false;
  const ev = ReportLogic.evaluateFreeSummonItems(items);
  let changed = false;
  items.forEach((it, i) => {
    const e = ev.items[i];
    const zeroBug = num(it.claim_rate) === 0 && num(it.base_rate) > 0 && it.calc_rule !== 'duplicate';
    if (!has(it.claim_rate) || zeroBug) { it.claim_rate = e.claim_rate; it.calc_rule = e.calc_rule; changed = true; }
  });
  return changed;
}
actions.sr_memo_list = async (d, u) => {
  const params = []; let where = '';
  if (!isAdmin(u)) { params.push(u.username); where = 'WHERE created_by = $1'; }
  const { rows } = await db.query(`SELECT *, total_amount::float AS total_amount FROM sr_memos ${where} ORDER BY id DESC LIMIT 500`, params);
  return { status: 'success', memos: rows };
};
actions.sr_memo_get = async (d, u) => {
  const { rows: [m] } = await db.query('SELECT *, total_amount::float AS total_amount FROM sr_memos WHERE id = $1', [Number(d.id) || 0]);
  if (!m) throw new HttpError(404, 'ไม่พบรายงาน');
  if (!isAdmin(u) && m.created_by !== u.username) throw new HttpError(403, 'ไม่มีสิทธิ์เข้าถึงรายงานนี้');
  const { rows: items } = await db.query('SELECT *, base_rate::float AS base_rate, claim_rate::float AS claim_rate FROM sr_memo_items WHERE memo_id = $1 ORDER BY seq, id', [m.id]);
  // v2.17.5: ซ่อมบันทึกที่จัดทำจากขั้นที่ 3 ก่อนเวอร์ชันนี้ (ราคาเบิกเป็น 0 ทุกแถว) — คำนวณแล้วบันทึกกลับให้เลย
  if (m.report_type !== 'paid' && items.length && items.some((it) => !(num(it.base_rate) > 0))) await fillBaseRates(items);
  if (m.report_type !== 'paid' && items.length && (fillClaimRates(items) || items.some((it) => it.claim_rate === undefined))) {
    const total = Math.round(items.reduce((a, it) => a + num(it.claim_rate), 0) * 100) / 100;
    await db.tx(async (c) => {
      for (const it of items) await c.query('UPDATE sr_memo_items SET base_rate = $1, claim_rate = $2, calc_rule = $3 WHERE id = $4', [num(it.base_rate), num(it.claim_rate), it.calc_rule || 'full', it.id]);
      await c.query('UPDATE sr_memos SET total_amount = $1, amount_text = $2, updated_at = NOW() WHERE id = $3', [total, ReportLogic.bahtText(total), m.id]);
    });
    m.total_amount = total; m.amount_text = ReportLogic.bahtText(total);
  }
  return { status: 'success', memo: m, items };
};
actions.sr_memo_save = async (d, u) => {
  const id = Number(d.id) || 0;
  const type = d.report_type === 'paid' ? 'paid' : 'free';
  const f = {}; for (const k of MEMO_FIELDS) f[k] = s(d[k], 1000);
  if (!f.reporter_name) throw new HttpError(422, 'กรุณาระบุชื่อผู้รายงาน / ผู้รับเงิน');
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 1000);
  let count; let total;
  if (type === 'free') {
    if (!items.length) throw new HttpError(422, 'กรุณาเพิ่มรายการส่งหมายอย่างน้อย 1 รายการ');
    // กันการเบิกซ้ำบ้านเดียวกัน (กฎเดียวกับ summon-report)
    const seen = new Map(); const dup = [];
    items.forEach((it, i) => {
      const k = [it.district, it.subdistrict, it.moo, it.house_no].map((x) => norm(x)).join('|');
      if (!norm(it.house_no)) return;
      if (seen.has(k)) dup.push(i); else seen.set(k, i); // บ้านเดียวกัน: เก็บรายการแรก แจ้งเฉพาะรายการที่ซ้ำ
    });
    if (dup.length) throw Object.assign(new HttpError(422, 'พบรายการที่อยู่ซ้ำ (บ้านเลขที่ หมู่ ตำบล อำเภอ เดียวกัน) เบิกได้เพียงหมายเดียว กรุณาตรวจสอบแถวที่ขึ้นสีแดง'), { extra: { duplicate_indices: Array.from(new Set(dup)) } });
    // v2.17.5: เติมราคาเบิก (claim_rate) ที่เซิร์ฟเวอร์ — รายการที่ส่งมาโดยไม่มีราคาเบิก คำนวณด้วยเกณฑ์เดียวกับหน้าเว็บ
    // (เดิมกด "จัดทำบันทึกข้อความ" จากขั้นที่ 3 ส่งมาแค่ราคาหมาย → ยอดรวม/ช่องรับเงิน = 0 จนกว่าจะเปิดแก้ไขแล้วบันทึกซ้ำ)
    await fillBaseRates(items);
    fillClaimRates(items);
    count = items.length; total = Math.round(items.reduce((a, it) => a + num(it.claim_rate), 0) * 100) / 100;
    d.amount_text = ReportLogic.bahtText(total);
  } else {
    count = Math.max(0, parseInt(d.item_count, 10) || 0); total = num(d.total_amount);
    if (!f.period_start || !f.period_end) throw new HttpError(422, 'กรุณาระบุช่วงรอบระหว่างวันที่เริ่มต้นและวันที่สิ้นสุด');
    if (count <= 0 || total <= 0) throw new HttpError(422, 'กรุณาระบุจำนวนเรื่องและจำนวนเงินให้มากกว่า 0');
  }
  const amountText = s(d.amount_text, 300);
  return db.tx(async (c) => {
    let memoId = id;
    if (id) {
      const { rows: [old] } = await c.query('SELECT created_by FROM sr_memos WHERE id = $1', [id]);
      if (!old) throw new HttpError(404, 'ไม่พบรายงานที่ต้องการแก้ไข');
      if (!isAdmin(u) && old.created_by !== u.username) throw new HttpError(403, 'คุณไม่มีสิทธิ์แก้ไขรายงานของผู้อื่น');
      // รายงานเดิม: คงคำสั่งศาลเดิมไว้ (snapshot)
      await c.query(`UPDATE sr_memos SET ${MEMO_FIELDS.map((k, i) => `${k} = $${i + 1}`).join(', ')},
        item_count = $${MEMO_FIELDS.length + 1}, total_amount = $${MEMO_FIELDS.length + 2}, amount_text = $${MEMO_FIELDS.length + 3}, updated_at = NOW()
        WHERE id = $${MEMO_FIELDS.length + 4}`, [...MEMO_FIELDS.map((k) => f[k]), count, total, amountText, id]);
    } else {
      const { rows: [o] } = await c.query('SELECT id, order_text FROM sr_court_orders WHERE is_active ORDER BY id DESC LIMIT 1');
      const { rows: [r] } = await c.query(`INSERT INTO sr_memos (report_type, order_id, order_text, item_count, total_amount, amount_text, created_by, ${MEMO_FIELDS.join(', ')})
        VALUES ($1,$2,$3,$4,$5,$6,$7, ${MEMO_FIELDS.map((_, i) => '$' + (i + 8)).join(', ')}) RETURNING id`,
      [type, o ? o.id : null, o ? o.order_text : DEFAULT_ORDER.order_text, count, total, amountText, u.username, ...MEMO_FIELDS.map((k) => f[k])]);
      memoId = Number(r.id);
    }
    if (type === 'free') {
      await c.query('DELETE FROM sr_memo_items WHERE memo_id = $1', [memoId]);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const vals = ITEM_FIELDS.map((k) => (['base_rate', 'claim_rate'].includes(k) ? num(it[k]) : k === 'issued_id' ? (Number(it[k]) || null) : s(it[k], 300)));
        await c.query(`INSERT INTO sr_memo_items (memo_id, seq, ${ITEM_FIELDS.join(', ')}) VALUES ($1,$2, ${ITEM_FIELDS.map((_, j) => '$' + (j + 3)).join(', ')})`,
          [memoId, i + 1, ...vals]);
      }
    }
    return { status: 'success', id: memoId, message: 'บันทึกรายงานเรียบร้อยแล้ว' };
  });
};
/** v2.11.8: เปลี่ยนวันที่ในบัญชีขอเบิกจ่ายค่านำส่งคำคู่ความ (หมายฟรี) — เช่น วันเบิกตรงวันหยุด */
actions.sr_memo_receipt_date = async (d, u) => {
  const id = Number(d.id) || 0;
  const v = str(d.receipt_date);
  if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(422, 'รูปแบบวันที่ไม่ถูกต้อง');
  const { rows: [m] } = await db.query('SELECT created_by FROM sr_memos WHERE id = $1', [id]);
  if (!m) throw new HttpError(404, 'ไม่พบรายงาน');
  if (!isAdmin(u) && m.created_by !== u.username) throw new HttpError(403, 'คุณไม่มีสิทธิ์แก้ไขรายงานนี้');
  await db.query('UPDATE sr_memos SET receipt_date = $1, updated_at = NOW() WHERE id = $2', [v, id]);
  return { status: 'success', receipt_date: v, message: 'เปลี่ยนวันที่ในบัญชีแล้ว' };
};

actions.sr_memo_delete = async (d, u) => {
  const id = Number(d.id) || 0;
  const { rows: [m] } = await db.query('SELECT created_by FROM sr_memos WHERE id = $1', [id]);
  if (!m) throw new HttpError(404, 'ไม่พบรายงาน');
  if (!isAdmin(u) && m.created_by !== u.username) throw new HttpError(403, 'คุณไม่มีสิทธิ์ลบรายงานนี้');
  await db.query('DELETE FROM sr_memos WHERE id = $1', [id]);
  return { status: 'success', message: 'ลบรายงานเรียบร้อยแล้ว' };
};

// ---------- ภาพส่งหมาย (สำหรับแนบท้ายไฟล์ Word) ----------
/**
 * คืนไฟล์ภาพเป็น base64 — หน้าเว็บดึงภาพจาก Google Drive ตรงๆ ไม่ได้ในบางเครือข่าย (CORS)
 * อนุญาตเฉพาะภาพที่อยู่ในตาราง summons (ของตนเอง หรือแอดมิน)
 */
actions.sr_photo = async (d, u) => {
  const fileId = s(d.file_id, 200);
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(fileId)) throw new HttpError(422, 'รหัสไฟล์ภาพไม่ถูกต้อง');
  const { rows: [row] } = await db.query('SELECT uploader FROM summons WHERE drive_file_id = $1 AND deleted_at IS NULL LIMIT 1', [fileId]);
  if (!row) throw new HttpError(404, 'ไม่พบภาพในระบบ');
  if (!isAdmin(u) && String(row.uploader || '').toLowerCase() !== u.username && u.role !== 'local_advisor') {
    throw new HttpError(403, 'ไม่มีสิทธิ์เข้าถึงภาพนี้');
  }
  if (photos.isDbFileId(fileId)) {
    const p = await photos.getPhoto(fileId);
    if (!p) throw new HttpError(404, 'ไม่พบไฟล์ภาพ');
    return { status: 'success', mime: p.mime_type, base64: Buffer.from(p.data).toString('base64') };
  }
  const size = Math.min(2400, Math.max(400, Number(d.size) || 1600));
  const res = await fetch(`https://lh3.googleusercontent.com/d/${fileId}=w${size}`, { redirect: 'follow' });
  if (!res.ok) throw new HttpError(502, `ดึงภาพจาก Google Drive ไม่สำเร็จ (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 6 * 1024 * 1024) throw new HttpError(413, 'ไฟล์ภาพใหญ่เกินไป');
  return { status: 'success', mime: res.headers.get('content-type') || 'image/jpeg', base64: buf.toString('base64') };
};

/** สรุปภาพรวม (แดชบอร์ด) */
actions.sr_dashboard = async (d, u) => {
  const own = isAdmin(u) && d.all ? null : u.username;
  const p = own ? [own] : [];
  const w = own ? 'WHERE owner = $1' : '';
  const { rows: [a] } = await db.query(`SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE report_status <> 'none')::int AS reported,
      COUNT(*) FILTER (WHERE money_type = 'paid')::int AS paid,
      COUNT(*) FILTER (WHERE money_type = 'free')::int AS free,
      COALESCE(SUM(price) FILTER (WHERE money_type = 'paid'),0)::float AS paid_amount,
      COUNT(*) FILTER (WHERE kind = 'T')::int AS t_count
    FROM sr_issued ${w ? w + ' AND' : 'WHERE'} deleted_at IS NULL`, p);
  const { rows: [m] } = await db.query(`SELECT COUNT(*)::int AS memos, COALESCE(SUM(total_amount),0)::float AS memo_amount
    FROM sr_memos ${own ? 'WHERE created_by = $1' : ''}`, p);
  return { status: 'success', summary: { ...a, ...m } };
};

// ------------------------------------------------------------------
// handler
// ------------------------------------------------------------------
async function readBody(req) {
  if (req.method !== 'POST') return {};
  let b = req.body;
  if (b === undefined) {
    b = await new Promise((resolve, reject) => {
      let data = ''; req.setEncoding('utf8');
      req.on('data', (c) => { data += c; }); req.on('end', () => resolve(data)); req.on('error', reject);
    });
  }
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') { if (!b.trim()) return {}; return JSON.parse(b); }
  return b && typeof b === 'object' ? b : {};
}

const { stripTags, cleanseStored } = require('../lib/sanitize');
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Version');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let status = 200; let out; let action = '';
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'ใช้ POST เท่านั้น');
    const data = stripTags(await readBody(req)); // v2.19: กัน Stored XSS
    action = s(data.action, 60);
    const fn = Object.prototype.hasOwnProperty.call(actions, action) ? actions[action] : null;
    if (!fn) throw new HttpError(400, `ไม่รู้จักคำสั่ง (action): ${action || '-'}`, 'UNKNOWN_ACTION');
    await db.ensureSchema();
    await ensureReportSchema();
    await cleanseStored(db);
    const user = await currentUser(req, data);
    if (!user) throw new HttpError(401, 'กรุณาเข้าสู่ระบบใหม่ (เซสชันหมดอายุหรือไม่ถูกต้อง)', 'AUTH_REQUIRED');
    out = await fn(data, user);
  } catch (err) {
    if (err instanceof HttpError) {
      status = err.status; out = { status: 'error', code: err.code, message: err.message, ...(err.extra || {}) };
    } else if (err instanceof SyntaxError) {
      status = 400; out = { status: 'error', message: 'รูปแบบข้อมูลไม่ถูกต้อง' };
    } else {
      status = err.code === 'NO_DATABASE_URL' ? 503 : 500;
      console.error('[api/report]', action, err);
      const dbErr = /^[0-9A-Z]{5}$/.test(String(err.code || '')); // v2.19: ไม่เปิดเผยข้อความภายในของฐานข้อมูล
      out = { status: 'error', code: dbErr ? 'SERVER_ERROR' : (err.code || 'SERVER_ERROR'), message: dbErr ? 'เกิดข้อผิดพลาดที่ฐานข้อมูล กรุณาลองใหม่อีกครั้ง' : (err.message || 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์') };
    }
  }
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(out));
};

module.exports._internal = { actions, dedupeKey, caseKey, cleanIssued, ensureReportSchema };
