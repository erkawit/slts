/**
 * api/slts.js — API หลักของ SLTS บน Vercel (แทน Google Apps Script doGet/doPost)
 *
 * รักษารูปแบบคำขอ/คำตอบเดิมของ Apps Script ไว้ (action + {status:"success"|"error"})
 * เพื่อให้หน้าเว็บเดิมทำงานต่อได้ แต่ข้อมูลทั้งหมดอยู่ใน Neon Postgres
 *
 *  GET  /api/slts?action=get_data
 *  POST /api/slts   body: {"action":"upload_image", ...}   (Content-Type: application/json หรือ text/plain)
 *  Header: Authorization: Bearer <token>  (ได้จาก action=login)
 */
const db = require('../lib/db');
const auth = require('../lib/auth');
const drive = require('../lib/drive');
const pc = require('../lib/photo-crypto');
const { stripTags, cleanseStored } = require('../lib/sanitize');
const ai = require('../lib/ai');
const { getVersionInfo } = require('../lib/version');

// ------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const lower = (v) => String(v || '').trim().toLowerCase();
const str = (v) => (v === undefined || v === null ? '' : String(v));
const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function bangkokStamp(d = new Date(), withSeconds = true) {
  // "yyyy-MM-dd HH:mm:ss" เวลาไทย (รูปแบบเดียวกับ Apps Script เดิม)
  const t = new Date(d.getTime() + 7 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}${withSeconds ? ':' + p(t.getUTCSeconds()) : ''}`;
}

function thaiDateTimeNow() {
  // "dd/MM/yyyy HH:mm:ss" (ค.ศ.) แบบเดียวกับ Utilities.formatDate เดิม
  const t = new Date(Date.now() + 7 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(t.getUTCDate())}/${p(t.getUTCMonth() + 1)}/${t.getUTCFullYear()} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`;
}

const THAI_MONTHS = {
  'ม.ค.': 1, 'ก.พ.': 2, 'มี.ค.': 3, 'เม.ย.': 4, 'พ.ค.': 5, 'มิ.ย.': 6, 'ก.ค.': 7, 'ส.ค.': 8, 'ก.ย.': 9, 'ต.ค.': 10, 'พ.ย.': 11, 'ธ.ค.': 12,
  'มกราคม': 1, 'กุมภาพันธ์': 2, 'มีนาคม': 3, 'เมษายน': 4, 'พฤษภาคม': 5, 'มิถุนายน': 6, 'กรกฎาคม': 7, 'สิงหาคม': 8, 'กันยายน': 9, 'ตุลาคม': 10, 'พฤศจิกายน': 11, 'ธันวาคม': 12,
};

/** แปลงวันเวลาแบบไทย ("25 ส.ค. 2569 16:15:32" / "25/08/2569 16:15") เป็น Date (UTC) */
function parseThaiDateTime(s) {
  const v = str(s).trim();
  if (!v) return null;
  let m = v.match(/^(\d{1,2})\s+(\S+)\s+(\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  let d, mo, y, h, mi, se;
  if (m && THAI_MONTHS[m[2]]) {
    [d, mo, y, h, mi, se] = [m[1], THAI_MONTHS[m[2]], m[3], m[4], m[5], m[6]];
  } else {
    m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\s,]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (!m) {
      const t = Date.parse(v.replace(' ', 'T'));
      return Number.isNaN(t) ? null : new Date(t);
    }
    [d, mo, y, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6]];
  }
  let year = Number(y);
  if (year > 2400) year -= 543;
  const date = new Date(Date.UTC(year, Number(mo) - 1, Number(d), Number(h || 0) - 7, Number(mi || 0), Number(se || 0)));
  return Number.isNaN(date.getTime()) ? null : date;
}

function courtNameFor(cat, prov, name) {
  if (name) return name;
  if (cat === 'ศาลไม่สังกัดภาค') return 'ศาลแพ่ง';
  if (cat === 'ศาลแขวง') return 'ศาลแขวง' + prov;
  if (cat === 'ศาลเยาวชนและครอบครัว') return 'ศาลเยาวชนและครอบครัวจังหวัด' + prov;
  return 'ศาลจังหวัด' + prov;
}

/** ชื่อเต็มสำหรับเอกสาร: คำนำหน้า+ชื่อ นามสกุล (ไม่มี → ชื่อแสดง) */
function fullNameOf(u) {
  const f = String(u.first_name || '').trim();
  if (!f) return u.name || u.username;
  return `${String(u.title || '').trim()}${f} ${String(u.last_name || '').trim()}`.trim();
}
function publicUser(u) {
  const prov = u.assigned_province || 'อุดรธานี';
  const cat = u.court_category || 'ศาลจังหวัด';
  const court = courtNameFor(cat, prov, u.assigned_court);
  return {
    username: u.username,
    role: u.role,
    name: u.name || u.username,
    title: u.title || '', firstName: u.first_name || '', lastName: u.last_name || '', position: u.position || '',
    googleEmail: u.google_email || '',
    fullName: fullNameOf(u),
    createdAt: u.created_at_text || '',
    courtCategory: cat,
    assignedCourt: court,
    assignedProvince: prov,
    mustChangePassword: Boolean(u.must_change_password),
    disabled: Boolean(u.disabled),
    'ประเภทศาล': cat,
    'ศาลที่สังกัด': court,
    'จังหวัดที่ส่งหมาย': prov,
  };
}

/** ลิงก์ภาพ Neon รูปแบบเดิมเคยแคชถาวรในเบราว์เซอร์ (เลขซ้ำได้เมื่อสลับฐานข้อมูล) → เติม v=2 ให้โหลดใหม่ */
function freshPhotoUrl(u) {
  return /\/api\/photo\?f=db-\d+-[A-Za-z0-9]{16}$/.test(u) ? u + '&v=2' : u;
}

function summonsRowToSheet(r) {
  // คืนค่าตามหัวคอลัมน์ชีตเดิม เพื่อให้ตาราง/แผนที่ฝั่งหน้าเว็บทำงานได้เหมือนเดิม
  return {
    _id: String(r.id),
    'วัน-เวลาบันทึก': str(r.recorded_at_text),
    'เลขคดี': str(r.case_number),
    'ประเภทศาล': str(r.court_type),
    'อำเภอ': str(r.district),
    'ตำบล': str(r.subdistrict),
    'ประเภทสถานที่': str(r.location_type),
    'ที่ตั้งส่งหมาย (เต็ม)': str(r.location_text),
    'ละติจูด (Lat)': r.lat === null ? '' : String(r.lat),
    'ลองจิจูด (Lng)': r.lng === null ? '' : String(r.lng),
    'ทิศองศา': str(r.heading),
    'ชื่อไฟล์รูปภาพ': str(r.file_name),
    'ลิงก์รูปภาพใน Google Drive': freshPhotoUrl(str(r.drive_url)),
    'ลิงก์ Text File ใน Google Drive': str(r.text_url),
    'Drive File ID': str(r.drive_file_id),
    'ผู้บันทึก': str(r.uploader),
    'จังหวัด': str(r.province),
    'ไม่มีภาพ (เหตุผล)': str(r.no_photo_reason),
    'รหัสหมาย (บัญชีจ่ายหมาย)': r.issued_id === null || r.issued_id === undefined ? '' : String(r.issued_id),
    'ผู้รับหมาย': str(r.recipient),
  };
}

function handoffRowToItem(row) {
  const p = row.payload || {};
  return {
    user_id: row.target_user,
    target_user_id: row.target_user,
    queryString: row.query_string || '',
    fullAddress: row.full_address || '',
    caseNumber: row.case_number || '',
    stops: Array.isArray(p.stops) ? p.stops : [],
    lat: row.lat,
    lng: row.lng,
    status: row.status,
    // v2.2: ส่งเวลาแบบ ISO มีเขตเวลา (เดิมเป็นเวลาไทยไม่มีเขตเวลา ทำให้เปรียบเทียบเวลาล้างข้อมูลผิดพลาด)
    timestamp: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
    channel: row.channel || 'active',
    from_user_id: row.from_user || p.from_user_id || '',
    from_user_name: row.from_user_name || p.from_user_name || '',
    type: row.type || p.type || 'handoff',
    startLocation: p.startLocation || null,
    endLocation: p.endLocation || null,
    isRoundTrip: Boolean(p.isRoundTrip),
    routeRoadPolyline: p.routeRoadPolyline || null,
    totalDistanceKm: p.totalDistanceKm || null,
    note: p.note || '',
  };
}

/** ตัดรูป Base64 / ข้อมูลใหญ่ออกจาก payload เส้นทาง (เหมือน safeHandoffJsonStringify เดิม) */
function sanitizeRoutePayload(data) {
  const imgKeys = ['imageUrl', 'planImageUrl', 'customRoutePlanImg', 'capturedPhotoUrl', 'photo', 'dataUrl', 'previewUrl'];
  const clean = (item) => {
    if (!item || typeof item !== 'object') return item;
    const c = { ...item };
    for (const k of imgKeys) {
      if (typeof c[k] === 'string' && (c[k].startsWith('data:') || c[k].length > 600)) delete c[k];
    }
    delete c.matchedRow;
    delete c.leafletMarker;
    return c;
  };
  const out = {
    stops: Array.isArray(data.stops) ? data.stops.slice(0, 500).map(clean) : [],
    startLocation: data.startLocation || null,
    endLocation: data.endLocation || null,
    isRoundTrip: Boolean(data.isRoundTrip),
    totalDistanceKm: num(data.totalDistanceKm),
    note: str(data.note).slice(0, 1000),
    from_user_id: data.from_user_id,
    from_user_name: data.from_user_name,
    type: data.type,
  };
  if (Array.isArray(data.routeRoadPolyline)) {
    const pl = data.routeRoadPolyline;
    const step = Math.max(1, Math.ceil(pl.length / 300));
    out.routeRoadPolyline = pl.filter((_, i) => i % step === 0);
  }
  const size = Buffer.byteLength(JSON.stringify(out));
  if (size > 900_000) {
    delete out.routeRoadPolyline;
    if (Buffer.byteLength(JSON.stringify(out)) > 900_000) throw new HttpError(413, 'ข้อมูลเส้นทางใหญ่เกินไป');
  }
  return out;
}

// ------------------------------------------------------------------
// request plumbing
// ------------------------------------------------------------------
function setCors(req, res) {
  // ใช้ Bearer token (ไม่ใช้ cookie) จึงเปิด CORS ได้ เพื่อรองรับแอป Android/iOS (Capacitor)
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Version');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Cache-Control', 'no-store');
}

async function readBody(req) {
  if (req.method !== 'POST') return {};
  let b = req.body;
  if (b === undefined) {
    b = await new Promise((resolve, reject) => {
      let data = '';
      req.setEncoding('utf8');
      req.on('data', (c) => { data += c; });
      req.on('end', () => resolve(data));
      req.on('error', reject);
    });
  }
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') {
    if (!b.trim()) return {};
    try { return JSON.parse(b); } catch (_) {
      // form-urlencoded fallback
      return Object.fromEntries(new URLSearchParams(b));
    }
  }
  return b && typeof b === 'object' ? b : {};
}

function getQuery(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  const u = new URL(req.url, 'http://x');
  return Object.fromEntries(u.searchParams);
}

async function currentUser(req, data) {
  const h = req.headers.authorization || req.headers.Authorization || '';
  const token = (h.startsWith('Bearer ') ? h.slice(7) : '') || data._token || '';
  const claims = auth.readToken(token);
  if (!claims) return null;
  const { rows } = await db.query(
    'SELECT * FROM app_users WHERE username = $1 AND disabled = FALSE', [claims.u]);
  const u = rows[0];
  if (!u || u.token_version !== claims.v) return null;
  return u;
}

/** IP ผู้เรียก (Vercel ใส่ x-forwarded-for ให้) */
function clientIp(ctx) {
  const h = ctx.headers || {};
  return String(h['x-real-ip'] || h['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 60);
}
/** v2.19: บัตรผ่านดูภาพ — คืนค่าใน JSON (แอป) + ตั้งคุกกี้ HttpOnly (เว็บ) */
function photoTicketFor(u, ctx) {
  const t = pc.signTicket(u.username, u.token_version || 1);
  const secure = /^https:/.test(ctx.origin || '') ? '; Secure' : '';
  ctx.setCookie = `slts_ph=${encodeURIComponent(t.ticket)}; Path=/api/photo; Max-Age=${pc.TICKET_TTL_SEC}; HttpOnly; SameSite=Lax${secure}`;
  return { photoTicket: t.ticket, photoTicketExp: t.exp };
}
// ผลลัพธ์จาก verifyPassword ใช้เวลาเท่ากันทั้งผู้ใช้ที่มี/ไม่มี (กันเดาชื่อผู้ใช้จากเวลาตอบสนอง)
const DUMMY_HASH = auth.hashPassword('slts-dummy-' + Math.random());
// จำกัดคำขอแบบง่ายต่อ IP (ต่อ instance) — กันการยิงคำขอสาธารณะถี่ ๆ
const hits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now(); const h = hits.get(key);
  if (!h || now - h.t > windowMs) { hits.set(key, { t: now, n: 1 }); if (hits.size > 5000) hits.delete(hits.keys().next().value); return; }
  if (++h.n > max) throw new HttpError(429, 'มีคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่', 'RATE_LIMITED');
}

function requireUser(ctx) {
  if (!ctx.user) throw new HttpError(401, 'กรุณาเข้าสู่ระบบใหม่ (เซสชันหมดอายุหรือไม่ถูกต้อง)', 'AUTH_REQUIRED');
  return ctx.user;
}
function requireAdmin(ctx) {
  const u = requireUser(ctx);
  if (u.role !== 'admin') throw new HttpError(403, 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น', 'FORBIDDEN');
  return u;
}
/** ผู้ใช้ทั่วไปทำรายการได้เฉพาะของตัวเอง แอดมินระบุผู้ใช้อื่นได้ */
function resolveSelfOrAdmin(ctx, requested) {
  const u = requireUser(ctx);
  const target = lower(requested) || u.username;
  if (target !== u.username && u.role !== 'admin') {
    throw new HttpError(403, 'ไม่มีสิทธิ์เข้าถึงข้อมูลของผู้ใช้อื่น', 'FORBIDDEN');
  }
  return target;
}

async function logActivity(username, role, actionType, details, extra) {
  try {
    await db.query(
      'INSERT INTO activity_logs (username, role, action_type, details, extra) VALUES ($1,$2,$3,$4,$5)',
      [username || 'anonymous', role || '', str(actionType).slice(0, 80), str(details).slice(0, 2000), extra ? JSON.stringify(extra).slice(0, 20000) : null]);
  } catch (e) { console.warn('[activity] log failed', e.message); }
}

async function logServerError(err, ctx) {
  try {
    const msg = str(err && err.message).slice(0, 1000);
    const fp = 'server:' + (ctx.action || '') + ':' + msg.slice(0, 120);
    await upsertError({
      source: 'server', message: msg, stack: str(err && err.stack).slice(0, 4000),
      username: ctx.user && ctx.user.username, url: '/api/slts?action=' + (ctx.action || ''),
      app_version: getVersionInfo().version, fingerprint: fp, context: { action: ctx.action },
    });
  } catch (_) { /* never throw from logger */ }
}

async function upsertError(e) {
  const params = [e.source || 'client', e.app_version || '', e.username || '', str(e.device).slice(0, 300),
    str(e.url).slice(0, 500), str(e.message).slice(0, 1000), str(e.stack).slice(0, 4000),
    e.context ? JSON.stringify(e.context).slice(0, 8000) : null, str(e.fingerprint).slice(0, 300)];
  await db.query(`
    INSERT INTO error_logs (source, app_version, username, device, url, message, stack, context, fingerprint)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    ON CONFLICT (fingerprint) WHERE status IN ('new','investigating')
    DO UPDATE SET occurrences = error_logs.occurrences + 1, last_seen_at = NOW(),
                  username = EXCLUDED.username, app_version = EXCLUDED.app_version, device = EXCLUDED.device`, params);
}

// ------------------------------------------------------------------
// actions
// ------------------------------------------------------------------
const actions = {};

actions.health = async (data, ctx) => {
  let dbOk = false; let dbError = '';
  try { await db.query('SELECT 1'); dbOk = true; } catch (e) { dbError = String((e && e.message) || e).slice(0, 200); }
  // ข้อมูลวินิจฉัย (ไม่มีรหัสผ่าน): ปลายทางฐานข้อมูลที่ deployment นี้ใช้ — ไว้ตรวจว่าตั้ง DATABASE_URL ถูก branch/environment
  let dbTarget = null;
  try {
    const found = db.resolveDatabaseUrl();
    const u = new URL((found && found.url) || '');
    dbTarget = { env: found.name, user: decodeURIComponent(u.username), endpoint: u.hostname.split('.')[0], pooled: /-pooler/.test(u.hostname), database: u.pathname.replace(/^\//, ''), passwordLength: decodeURIComponent(u.password || '').length, available: db.databaseEnvNames() };
  } catch (_) { dbTarget = { error: db.resolveDatabaseUrl() ? 'invalid-url' : 'not-set', available: db.databaseEnvNames() }; }
  // v2.19: รายละเอียดฐานข้อมูล/การ deploy แสดงเฉพาะผู้ดูแลระบบ (บุคคลทั่วไปเห็นแค่สถานะ)
  let viewer = null;
  try { viewer = ctx && ctx.headers ? await currentUser({ headers: ctx.headers }, data || {}) : null; } catch (_) { viewer = null; }
  if (!viewer || viewer.role !== 'admin') {
    return { status: 'success', ok: true, db: dbOk, version: getVersionInfo().version, googleLogin: googleClientIds().length > 0, time: new Date().toISOString() };
  }
  return {
    status: 'success', ok: true, db: dbOk, dbError, dbTarget,
    deployment: { env: process.env.VERCEL_ENV || '', branch: process.env.VERCEL_GIT_COMMIT_REF || '', commit: String(process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) },
    version: getVersionInfo().version, googleLogin: googleClientIds().length > 0,
    photoStorage: drive.storageMode(), driveBridge: drive.storageMode() === 'neon' || drive.bridgeConfigured(), aiGateway: ai.aiConfigured(), time: new Date().toISOString(),
  };
};

actions.get_version = async () => ({ status: 'success', ...getVersionInfo() });

// ---------- auth ----------
/** ฐานข้อมูลใหม่ยังไม่มีผู้ใช้ → สร้าง admin จาก env ADMIN_INITIAL_PASSWORD (บังคับเปลี่ยนรหัสเมื่อเข้าครั้งแรก) */
async function bootstrapAdminIfEmpty() {
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM app_users');
  if (rows[0].n > 0) return;
  const pw = process.env.ADMIN_INITIAL_PASSWORD;
  if (!pw || pw.length < 8) {
    throw new HttpError(503, 'ยังไม่มีผู้ใช้ในฐานข้อมูล: ตั้งค่า ADMIN_INITIAL_PASSWORD (≥ 8 ตัวอักษร) หรือรัน npm run migrate:sheet ก่อน', 'NO_USERS');
  }
  await db.query(`INSERT INTO app_users (username, password_hash, role, name, assigned_court, assigned_province, must_change_password, created_at_text)
    VALUES ('admin', $1, 'admin', 'ผู้ดูแลระบบ (Admin)', 'ศาลจังหวัดอุดรธานี', 'อุดรธานี', TRUE, $2) ON CONFLICT (username) DO NOTHING`,
  [auth.hashPassword(pw), thaiDateTimeNow().slice(0, 10)]);
}

actions.login = async (data, ctx) => {
  const username = lower(data.username);
  const password = str(data.password);
  if (!username || !password) throw new HttpError(400, 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');
  const ip = clientIp(ctx);
  rateLimit('login:' + ip, 30, 60_000);
  if (ip) { // v2.19: จำกัดต่อ IP ด้วย (กันลองรหัสผ่านไล่หลายชื่อผู้ใช้)
    const { rows: ipf } = await db.query(
      `SELECT COUNT(*)::int AS n FROM activity_logs WHERE action_type = 'LOGIN_FAILED' AND extra->>'ip' = $1 AND at > NOW() - INTERVAL '15 minutes'`, [ip]);
    if (ipf[0].n >= 30) throw new HttpError(429, 'ล็อกอินผิดหลายครั้งจากเครือข่ายนี้ กรุณารอ 15 นาทีแล้วลองใหม่', 'RATE_LIMITED');
  }

  const { rows: fails } = await db.query(
    `SELECT COUNT(*)::int AS n FROM activity_logs
      WHERE action_type = 'LOGIN_FAILED' AND username = $1 AND at > NOW() - INTERVAL '15 minutes'`, [username]);
  if (fails[0].n >= 10) throw new HttpError(429, 'ล็อกอินผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่', 'RATE_LIMITED');

  await bootstrapAdminIfEmpty();
  const { rows } = await db.query('SELECT * FROM app_users WHERE username = $1', [username]);
  const u = rows[0];
  const pwOk = auth.verifyPassword(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || u.disabled || !pwOk) {
    await logActivity(username, '', 'LOGIN_FAILED', 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง', { ip });
    throw new HttpError(401, 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง', 'BAD_CREDENTIALS');
  }
  await logActivity(u.username, u.role, 'LOGIN', `เข้าสู่ระบบ (${str(data.deviceMode) || '-'})`, { ip });
  return { status: 'success', token: auth.signToken(u), user: publicUser(u), expiresInSec: auth.TOKEN_TTL_SEC, ...photoTicketFor(u, ctx) };
};

// ---------- เข้าสู่ระบบด้วยบัญชี Google ----------
// ตั้งค่า env GOOGLE_CLIENT_ID = Web client ID (OAuth) จาก Google Cloud (ใส่หลายค่าคั่นด้วย , ได้ — ค่าแรกใช้กับปุ่มบนเว็บ/แอป)
const googleClientIds = () => String(process.env.GOOGLE_CLIENT_ID || '').split(',').map((x) => x.trim()).filter(Boolean);

/** ตรวจ ID token ของ Google กับเซิร์ฟเวอร์ Google → { email, name, sub } */
async function verifyGoogleIdToken(idToken) {
  const ids = googleClientIds();
  if (!ids.length) throw new HttpError(503, 'ระบบยังไม่ได้ตั้งค่าการเข้าสู่ระบบด้วย Google (GOOGLE_CLIENT_ID)', 'NO_GOOGLE_CLIENT');
  const tok = str(idToken).trim();
  if (!tok || tok.length > 4096) throw new HttpError(400, 'ไม่พบข้อมูลยืนยันตัวตนจาก Google');
  let info;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok), { signal: AbortSignal.timeout(8000) });
    info = await r.json();
    if (!r.ok) throw new Error(info && (info.error_description || info.error) || ('HTTP ' + r.status));
  } catch (e) {
    throw new HttpError(401, 'ยืนยันตัวตนกับ Google ไม่สำเร็จ: ' + (e.message || e), 'GOOGLE_TOKEN_INVALID');
  }
  if (!ids.includes(info.aud)) throw new HttpError(401, 'ข้อมูลยืนยันตัวตนไม่ได้ออกให้แอปนี้', 'GOOGLE_BAD_AUDIENCE');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(info.iss)) throw new HttpError(401, 'ผู้ออกข้อมูลยืนยันตัวตนไม่ถูกต้อง', 'GOOGLE_BAD_ISSUER');
  if (Number(info.exp || 0) * 1000 < Date.now()) throw new HttpError(401, 'ข้อมูลยืนยันตัวตนหมดอายุ กรุณาลองใหม่', 'GOOGLE_EXPIRED');
  if (String(info.email_verified) !== 'true') throw new HttpError(401, 'อีเมล Google นี้ยังไม่ได้ยืนยัน', 'GOOGLE_EMAIL_UNVERIFIED');
  return { email: lower(info.email), name: str(info.name), sub: str(info.sub) };
}

actions.public_config = async () => ({ status: 'success', googleClientId: googleClientIds()[0] || '' });

actions.google_login = async (data, ctx) => {
  const g = await verifyGoogleIdToken(data.idToken || data.credential);
  const { rows } = await db.query('SELECT * FROM app_users WHERE lower(google_email) = $1', [g.email]);
  const u = rows[0];
  if (!u) {
    await logActivity(g.email, '', 'LOGIN_FAILED', 'บัญชี Google ยังไม่ได้ผูกกับผู้ใช้');
    throw new HttpError(401, `บัญชี Google ${g.email} ยังไม่ได้ผูกกับผู้ใช้ในระบบ — เข้าสู่ระบบด้วยชื่อผู้ใช้/รหัสผ่านแล้วกด "เชื่อมบัญชี Google" หรือให้ผู้ดูแลระบบใส่อีเมลนี้ในข้อมูลผู้ใช้`, 'GOOGLE_NOT_LINKED');
  }
  if (u.disabled) throw new HttpError(403, 'บัญชีผู้ใช้นี้ถูกระงับ', 'DISABLED');
  await logActivity(u.username, u.role, 'LOGIN', `เข้าสู่ระบบด้วย Google ${g.email} (${str(data.deviceMode) || '-'})`);
  return { status: 'success', token: auth.signToken(u), user: publicUser(u), expiresInSec: auth.TOKEN_TTL_SEC, ...photoTicketFor(u, ctx) };
};

actions.link_google = async (data, ctx) => {
  const me = requireUser(ctx);
  if (data.unlink) {
    await db.query("UPDATE app_users SET google_email = '', updated_at = NOW() WHERE username = $1", [me.username]);
    await logActivity(me.username, me.role, 'GOOGLE_UNLINKED', 'ยกเลิกเชื่อมบัญชี Google');
    return { status: 'success', googleEmail: '' };
  }
  const g = await verifyGoogleIdToken(data.idToken || data.credential);
  const { rows: dup } = await db.query('SELECT username FROM app_users WHERE lower(google_email) = $1 AND username <> $2', [g.email, me.username]);
  if (dup[0]) throw new HttpError(409, `บัญชี Google ${g.email} ผูกกับผู้ใช้ @${dup[0].username} อยู่แล้ว`);
  await db.query('UPDATE app_users SET google_email = $1, updated_at = NOW() WHERE username = $2', [g.email, me.username]);
  await logActivity(me.username, me.role, 'GOOGLE_LINKED', `เชื่อมบัญชี Google ${g.email}`);
  return { status: 'success', googleEmail: g.email };
};

actions.me = async (data, ctx) => ({ status: 'success', user: publicUser(requireUser(ctx)) });

/** v2.19: ต่ออายุบัตรผ่านดูภาพ (เรียกตอนเปิดแอป / ใกล้หมดอายุ) */
actions.photo_ticket = async (data, ctx) => {
  const me = requireUser(ctx);
  return { status: 'success', ...photoTicketFor(me, ctx) };
};

actions.logout = async (data, ctx) => {
  ctx.setCookie = 'slts_ph=; Path=/api/photo; Max-Age=0; HttpOnly; SameSite=Lax';
  if (ctx.user) await logActivity(ctx.user.username, ctx.user.role, 'LOGOUT', 'ออกจากระบบ');
  return { status: 'success' };
};

// ---------- v2.19: ความปลอดภัยไฟล์ภาพ (ผู้ดูแลระบบ) ----------
/** สถานะ: จำนวนภาพที่ยังไม่เข้ารหัส / ยังอยู่ใน Drive แบบเดิม */
actions.photo_security_status = async (data, ctx) => {
  requireAdmin(ctx);
  const { rows: [n] } = await db.query(`SELECT
      COUNT(*) FILTER (WHERE substring(data from 1 for 8) <> $1)::int AS neon_plain,
      COUNT(*)::int AS neon_total FROM photo_files`, [pc.MAGIC]);
  const { rows: [d] } = await db.query(`SELECT
      COUNT(*) FILTER (WHERE drive_file_id ~ '^[A-Za-z0-9_-]{20,}$')::int AS drive_plain,
      COUNT(*) FILTER (WHERE drive_file_id LIKE 'gd-%')::int AS drive_encrypted
      FROM summons WHERE deleted_at IS NULL`);
  return { status: 'success', storage: drive.storageMode(), bridgeVersion: drive.bridgeConfigured() ? await drive.bridgeVersion() : 0,
    neonPlain: n.neon_plain, neonTotal: n.neon_total, drivePlain: d.drive_plain, driveEncrypted: d.drive_encrypted };
};
/** เข้ารหัสภาพเดิมใน Neon ทีละชุด (เรียกซ้ำจน remaining = 0) */
actions.photo_encrypt_existing = async (data, ctx) => {
  const me = requireAdmin(ctx);
  const limit = Math.min(Math.max(num(data.limit) || 40, 1), 100);
  const { rows } = await db.query('SELECT id, data FROM photo_files WHERE substring(data from 1 for 8) <> $1 ORDER BY id LIMIT $2', [pc.MAGIC, limit]);
  for (const r of rows) await db.query('UPDATE photo_files SET data = $1 WHERE id = $2', [pc.encrypt(Buffer.from(r.data)), r.id]);
  const { rows: [left] } = await db.query('SELECT COUNT(*)::int AS n FROM photo_files WHERE substring(data from 1 for 8) <> $1', [pc.MAGIC]);
  if (rows.length) await logActivity(me.username, me.role, 'PHOTO_ENCRYPT', `เข้ารหัสภาพเดิมใน Neon ${rows.length} ภาพ (เหลือ ${left.n})`);
  return { status: 'success', done: rows.length, remaining: left.n };
};
/** ย้ายภาพ Drive แบบเดิม → ไฟล์เข้ารหัสแบบส่วนตัว (ต้องใช้ Apps Script รุ่น 3) ทีละชุด */
actions.photo_migrate_drive = async (data, ctx) => {
  const me = requireAdmin(ctx);
  if (!drive.bridgeConfigured() || (await drive.bridgeVersion()) < 3) throw new HttpError(409, 'ต้องอัปเดต Apps Script (Code.gs รุ่น 3) และ Deploy ใหม่ก่อน', 'BRIDGE_OUTDATED');
  const limit = Math.min(Math.max(num(data.limit) || 8, 1), 20);
  const { rows } = await db.query(`SELECT DISTINCT drive_file_id FROM summons WHERE deleted_at IS NULL AND drive_file_id ~ '^[A-Za-z0-9_-]{20,}$' LIMIT $1`, [limit]);
  let done = 0; const failed = [];
  for (const r of rows) {
    try {
      const buf = await drive.readDriveImage(r.drive_file_id);
      if (!buf) throw new Error('อ่านไฟล์ไม่ได้');
      const up = await drive.uploadImage({ fileName: `migrated-${r.drive_file_id.slice(0, 12)}.jpg`, imageBase64: buf.toString('base64'), origin: ctx.origin });
      await db.query('UPDATE summons SET drive_file_id = $1, drive_url = $2, updated_at = NOW() WHERE drive_file_id = $3', [up.fileId, up.fileUrl, r.drive_file_id]);
      await drive.trashFile(r.drive_file_id);
      done++;
    } catch (e) { failed.push(`${r.drive_file_id.slice(0, 10)}…: ${str(e.message).slice(0, 80)}`); }
  }
  const { rows: [left] } = await db.query(`SELECT COUNT(DISTINCT drive_file_id)::int AS n FROM summons WHERE deleted_at IS NULL AND drive_file_id ~ '^[A-Za-z0-9_-]{20,}$'`);
  if (done) await logActivity(me.username, me.role, 'PHOTO_MIGRATE', `ย้ายภาพ Drive เป็นไฟล์เข้ารหัส ${done} ภาพ (เหลือ ${left.n})`);
  return { status: 'success', done, failed, remaining: left.n };
};
/** ยกเลิกการแชร์สาธารณะของไฟล์ในโฟลเดอร์ภาพ Drive (ทีละชุด) */
actions.photo_drive_lockdown = async (data, ctx) => {
  const me = requireAdmin(ctx);
  if (!drive.bridgeConfigured() || (await drive.bridgeVersion()) < 3) throw new HttpError(409, 'ต้องอัปเดต Apps Script (Code.gs รุ่น 3) และ Deploy ใหม่ก่อน', 'BRIDGE_OUTDATED');
  const r = await drive.lockdown();
  await logActivity(me.username, me.role, 'PHOTO_LOCKDOWN', `ยกเลิกแชร์สาธารณะไฟล์ภาพใน Drive ${r.changed} ไฟล์`);
  return { status: 'success', changed: r.changed, more: Boolean(r.more) };
};

// ---------- users ----------
actions.get_users = async (data, ctx) => {
  requireUser(ctx);
  const { rows } = await db.query('SELECT * FROM app_users ORDER BY (role = \'admin\') DESC, username');
  return { status: 'success', users: rows.map(publicUser) };
};

async function saveUser(data, ctx) {
  const me = requireUser(ctx);
  const target = lower(data.username);
  if (!target) throw new HttpError(400, 'ไม่พบชื่อผู้ใช้งาน (Username is required)');
  const isSelf = target === me.username;
  const isAdmin = me.role === 'admin';
  const isAdvisor = me.role === 'local_advisor';
  const myCourt = courtNameFor(me.court_category || 'ศาลจังหวัด', me.assigned_province || 'อุดรธานี', me.assigned_court);

  const { rows } = await db.query('SELECT * FROM app_users WHERE username = $1', [target]);
  const existing = rows[0];
  // Local Advisor จัดการได้เฉพาะผู้ใช้ทั่วไป (user) ในศาลเดียวกับตน
  const advisorCanManage = (u) => isAdvisor && u && u.role === 'user'
    && courtNameFor(u.court_category || 'ศาลจังหวัด', u.assigned_province || 'อุดรธานี', u.assigned_court) === myCourt;
  if (existing && !isSelf && !isAdmin && !advisorCanManage(existing)) {
    throw new HttpError(403, 'ไม่มีสิทธิ์แก้ไขผู้ใช้นี้', 'FORBIDDEN');
  }

  const cat = str(data.courtCategory || data['ประเภทศาล']).trim() || null;
  const prov = str(data.assignedProvince || data['จังหวัดที่ส่งหมาย'] || data['จังหวัดรับผิดชอบ'] || data['จังหวัด']).trim() || null;
  const court = str(data.assignedCourt || data['ศาลที่สังกัด'] || data['ชื่อศาล']).trim() || null;
  const title = data.title !== undefined ? str(data.title).trim().slice(0, 40) : undefined;
  const firstName = data.firstName !== undefined ? str(data.firstName).trim().slice(0, 80) : undefined;
  const lastName = data.lastName !== undefined ? str(data.lastName).trim().slice(0, 80) : undefined;
  const position = data.position !== undefined ? str(data.position).trim().slice(0, 160) : undefined;
  let googleEmail = data.googleEmail !== undefined ? lower(data.googleEmail).slice(0, 200) : undefined;
  if (googleEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(googleEmail)) throw new HttpError(400, 'รูปแบบอีเมล Google ไม่ถูกต้อง');
  if (googleEmail) {
    const { rows: dup } = await db.query('SELECT username FROM app_users WHERE lower(google_email) = $1 AND username <> $2', [googleEmail, target]);
    if (dup[0]) throw new HttpError(409, `อีเมล ${googleEmail} ผูกกับผู้ใช้ @${dup[0].username} อยู่แล้ว`);
  }
  // ชื่อแสดง: ถ้าไม่ระบุแต่มีชื่อ-นามสกุล → ประกอบให้
  const composed = firstName ? `${title || ''}${firstName} ${lastName || ''}`.trim() : '';
  const name = str(data.name).trim() || composed || null;
  const newPassword = str(data.password || data.newPassword);
  const ROLES = ['admin', 'local_advisor', 'user'];

  if (!existing) {
    if (!isAdmin && !isAdvisor) throw new HttpError(403, 'เฉพาะผู้ดูแลระบบเท่านั้นที่เพิ่มผู้ใช้ได้', 'FORBIDDEN');
    if (!/^[a-z0-9._-]{2,40}$/.test(target)) {
      throw new HttpError(400, 'ชื่อผู้ใช้ใหม่ต้องเป็นตัวอักษรภาษาอังกฤษ a-z, ตัวเลข 0-9 หรือ . _ - ความยาว 2-40 ตัว');
    }
    if (newPassword.length < 4) throw new HttpError(400, 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร');
    const role = isAdmin && ROLES.includes(data.role) ? data.role : 'user';
    const p = isAdmin ? (prov || 'อุดรธานี') : (me.assigned_province || 'อุดรธานี');
    const c = isAdmin ? (cat || 'ศาลจังหวัด') : (me.court_category || 'ศาลจังหวัด');
    const ct = isAdmin ? courtNameFor(c, p, court) : myCourt;
    await db.query(`INSERT INTO app_users (username, password_hash, role, name, court_category, assigned_court, assigned_province, must_change_password, created_at_text, title, first_name, last_name, position, google_email)
      VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9,$10,$11,$12,$13)`,
      [target, auth.hashPassword(newPassword), role, name || target, c, ct, p, str(data.createdAt) || thaiDateTimeNow().slice(0, 10), title || '', firstName || '', lastName || '', position || '', googleEmail || '']);
    await logActivity(me.username, me.role, 'USER_CREATED', `เพิ่มผู้ใช้ @${target} (${role}, ${ct})`);
    return { status: 'success', message: `เพิ่มผู้ใช้ @${target} สำเร็จ`, created: true };
  }

  const sets = [];
  const params = [];
  const add = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
  if (name) add('name', name);
  if (title !== undefined) add('title', title);
  if (firstName !== undefined) add('first_name', firstName);
  if (lastName !== undefined) add('last_name', lastName);
  if (position !== undefined) add('position', position);
  if (googleEmail !== undefined && (isAdmin || isSelf || advisorCanManage(existing))) add('google_email', googleEmail);
  if (isAdmin || isSelf) {
    if (cat) add('court_category', cat);
    if (court) add('assigned_court', court);
    if (prov) add('assigned_province', prov);
  }
  if (data.role && isAdmin && target !== 'admin' && !isSelf && ROLES.includes(data.role)) add('role', data.role);
  if (data.disabled !== undefined && isAdmin && !isSelf) add('disabled', Boolean(data.disabled));
  let newToken = null;
  if (newPassword) {
    if (newPassword.length < 4) throw new HttpError(400, 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร');
    if (isSelf) {
      // เปลี่ยนรหัสผ่านตัวเองต้องยืนยันรหัสเดิม (ยกเว้นบังคับเปลี่ยนครั้งแรก)
      const cur = str(data.currentPassword || data.oldPassword);
      if (!existing.must_change_password && !auth.verifyPassword(cur, existing.password_hash)) {
        throw new HttpError(400, 'รหัสผ่านปัจจุบันไม่ถูกต้อง');
      }
      add('must_change_password', false);
    } else {
      add('must_change_password', true); // แอดมินรีเซ็ตให้ → ผู้ใช้ต้องเปลี่ยนเองเมื่อเข้าระบบ
    }
    add('password_hash', auth.hashPassword(newPassword));
    sets.push('token_version = token_version + 1'); // ตัดเซสชันเก่าทุกเครื่อง
  }
  if (!sets.length) return { status: 'success', message: 'ไม่มีข้อมูลที่เปลี่ยนแปลง' };
  sets.push('updated_at = NOW()');
  params.push(target);
  const { rows: upd } = await db.query(`UPDATE app_users SET ${sets.join(', ')} WHERE username = $${params.length} RETURNING *`, params);
  if (newPassword && isSelf) newToken = auth.signToken(upd[0]);
  await logActivity(me.username, me.role, newPassword ? 'USER_PASSWORD_CHANGED' : 'USER_UPDATED', `แก้ไขผู้ใช้ @${target}`);
  return { status: 'success', message: `บันทึกข้อมูลผู้ใช้ @${target} สำเร็จ`, user: publicUser(upd[0]), token: newToken };
}
actions.save_user = saveUser;
actions.update_user_profile = saveUser;
actions.update_user_password = saveUser;

actions.delete_user = async (data, ctx) => {
  const me = requireUser(ctx);
  const target = lower(data.username);
  if (target === 'admin') throw new HttpError(400, 'ไม่สามารถลบผู้ดูแลระบบหลัก (admin) ได้');
  if (target === me.username) throw new HttpError(400, 'ไม่สามารถลบบัญชีของตัวเองได้');
  if (me.role !== 'admin') {
    const { rows } = await db.query('SELECT * FROM app_users WHERE username = $1', [target]);
    const t = rows[0];
    const sameCourt = t && courtNameFor(t.court_category || 'ศาลจังหวัด', t.assigned_province || 'อุดรธานี', t.assigned_court)
      === courtNameFor(me.court_category || 'ศาลจังหวัด', me.assigned_province || 'อุดรธานี', me.assigned_court);
    if (!(me.role === 'local_advisor' && t && t.role === 'user' && sameCourt)) {
      throw new HttpError(403, 'ไม่มีสิทธิ์ลบผู้ใช้นี้', 'FORBIDDEN');
    }
  }
  const { rowCount } = await db.query('DELETE FROM app_users WHERE username = $1', [target]);
  await logActivity(me.username, me.role, 'USER_DELETED', `ลบผู้ใช้ @${target}`);
  return rowCount
    ? { status: 'success', message: `ลบผู้ใช้ @${target} เรียบร้อยแล้ว` }
    : { status: 'error', message: `ไม่พบผู้ใช้ @${target}` };
};

// หน้าเว็บเดิมเคยส่งรายชื่อทั้งหมด (รวมรหัสผ่าน) มาเขียนทับชีต — ไม่อนุญาตแล้ว
actions.sync_all_users = async (data, ctx) => {
  requireUser(ctx);
  return { status: 'success', message: 'ผู้ใช้งานถูกจัดการที่เซิร์ฟเวอร์แล้ว (ไม่ต้องซิงค์จากเครื่อง)', ignored: true };
};
actions.sync_users_structure = actions.sync_all_users;

// ---------- summons records ----------
async function summonsVersion() {
  const { rows } = await db.query(
    "SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS n, COALESCE(MAX(id),0)::bigint AS max_id, " +
    "COALESCE(EXTRACT(EPOCH FROM MAX(updated_at))*1000,0)::bigint AS ts FROM summons");
  const r = rows[0] || {};
  return `${r.n || 0}-${r.max_id || 0}-${r.ts || 0}`;
}

actions.get_data = async (data, ctx) => {
  requireUser(ctx);
  const [{ rows }, version] = await Promise.all([
    db.query('SELECT * FROM summons WHERE deleted_at IS NULL ORDER BY id ASC'),
    summonsVersion()
  ]);
  return { status: 'success', data: rows.map(summonsRowToSheet), count: rows.length, version };
};

// v2.3: ตรวจว่าข้อมูลหมายเปลี่ยนหรือไม่ (เบามาก) — หน้าเว็บจะดึงข้อมูลทั้งชุดเฉพาะเมื่อเวอร์ชันเปลี่ยน
actions.data_version = async (data, ctx) => {
  requireUser(ctx);
  return { status: 'success', version: await summonsVersion() };
};

// v2.3: หาตำแหน่งโดยประมาณจากเครือข่ายอินเทอร์เน็ต (IP) เมื่อเครื่องใช้ Location Service ไม่ได้
// ใช้ข้อมูลที่ Vercel แนบมากับคำขอ (x-vercel-ip-*) — ไม่ส่ง IP ไปบริการภายนอก ความแม่นยำระดับเมือง/จังหวัด
actions.ip_locate = async (data, ctx) => {
  requireUser(ctx);
  const h = ctx.headers || {};
  const lat = Number(h['x-vercel-ip-latitude']);
  const lng = Number(h['x-vercel-ip-longitude']);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return { status: 'error', message: 'ไม่สามารถระบุตำแหน่งจากเครือข่ายได้ (ระบบไม่ได้รับข้อมูลตำแหน่งของ IP)' };
  }
  const dec = (v) => { try { return decodeURIComponent(String(v || '')); } catch (_) { return String(v || ''); } };
  return {
    status: 'success', lat, lng, approximate: true, source: 'ip', accuracyKm: 25,
    city: dec(h['x-vercel-ip-city']), region: dec(h['x-vercel-ip-country-region']), country: dec(h['x-vercel-ip-country'])
  };
};
actions.get_summons = actions.get_data;

/** หาแถวเป้าหมายแบบปลอดภัย: _id > fileId > (เลขคดี+เวลา) > rowIndex ที่ยืนยันแล้ว */
async function findTargetRow(data, { allowCaseOnly = false } = {}) {
  const recordId = num(data.recordId || data._id);
  if (recordId) {
    const { rows } = await db.query('SELECT * FROM summons WHERE id = $1 AND deleted_at IS NULL', [recordId]);
    if (rows[0]) return rows[0];
  }
  const fileId = str(data.oldFileId || data.fileId).trim();
  if (fileId) {
    // ภาพเดียวกันอาจถูกใช้หลายรายการ → เลือกรายการที่เวลาบันทึกตรงกันก่อน
    const { rows } = await db.query(
      'SELECT * FROM summons WHERE drive_file_id = $1 AND deleted_at IS NULL ORDER BY (recorded_at_text = $2) DESC, id DESC LIMIT 1',
      [fileId, str(data.timestamp).trim()]);
    if (rows[0]) return rows[0];
  }
  const caseNo = str(data.caseNumber).trim();
  const ts = str(data.timestamp).trim();
  if (caseNo && ts) {
    const { rows } = await db.query('SELECT * FROM summons WHERE case_number = $1 AND recorded_at_text = $2 AND deleted_at IS NULL ORDER BY id DESC LIMIT 1', [caseNo, ts]);
    if (rows[0]) return rows[0];
  }
  const rowIndex = num(data.rowIndex);
  if (rowIndex && rowIndex > 1) {
    const { rows } = await db.query('SELECT * FROM summons WHERE deleted_at IS NULL ORDER BY id ASC OFFSET $1 LIMIT 1', [rowIndex - 2]);
    const r = rows[0];
    if (r && ((fileId && r.drive_file_id === fileId) || (caseNo && r.case_number === caseNo) || (ts && r.recorded_at_text === ts))) return r;
  }
  // v2.9.1: ไม่มีรหัสรายการ/ไฟล์/เวลา → แทนที่ได้เฉพาะรายการที่ "เลขคดีและที่ตั้งตรงกันทั้งคู่"
  // (เดิมจับด้วยเลขคดีอย่างเดียว → คดีเดียวหลายที่อยู่ ภาพของที่อยู่หนึ่งไปทับอีกที่อยู่หนึ่ง)
  const loc = str(data.locationText).replace(/\s+/g, '');
  if (allowCaseOnly && caseNo && loc) {
    const { rows } = await db.query(
      `SELECT * FROM summons WHERE deleted_at IS NULL AND lower(regexp_replace(case_number, '\\s+', '', 'g')) = lower(regexp_replace($1, '\\s+', '', 'g'))
         AND regexp_replace(coalesce(location_text, ''), '\\s+', '', 'g') = $2
       ORDER BY id DESC LIMIT 1`, [caseNo, loc]);
    if (rows[0]) return rows[0];
  }
  return null;
}

/** ทิ้งไฟล์ภาพเดิมเฉพาะเมื่อไม่มีรายการอื่นใช้ภาพเดียวกันอยู่ (กันภาพของคดีอื่นหาย) */
async function trashIfUnused(fileId, exceptId) {
  const f = str(fileId).trim();
  if (!f) return false;
  const { rows } = await db.query('SELECT 1 FROM summons WHERE drive_file_id = $1 AND deleted_at IS NULL AND id <> $2 LIMIT 1', [f, exceptId || 0]);
  if (rows[0]) return false;
  return drive.trashFile(f);
}

/** รหัสหมายในบัญชีจ่ายหมาย (sr_issued.id) จาก issuedId หรือ stopId "issued_<id>" — ค่าลบ = "ไม่ใช่ของหมายนั้น" */
function issuedIdOf(data) {
  const raw = data.issuedId !== undefined && data.issuedId !== null && data.issuedId !== '' ? String(data.issuedId)
    : (String(data.stopId || '').match(/^issued_(\d+)$/) || [])[1] || '';
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

/** v2.10: ผูก/ยกเลิกการผูกภาพกับหมายในบัญชีจ่ายหมาย */
actions.link_issued = async (data, ctx) => {
  const me = requireUser(ctx);
  const target = await findTargetRow({ recordId: data.recordId, fileId: data.fileId });
  if (!target) return { status: 'error', message: 'ไม่พบรายการภาพนี้บนเซิร์ฟเวอร์' };
  if (!canEdit(me, target)) return { status: 'error', message: `แก้ไขได้เฉพาะผู้บันทึก @${target.uploader} หรือผู้ดูแลระบบ` };
  const id = issuedIdOf(data);
  let rc = null;
  if (id > 0) { try { const { rows: [ir] } = await db.query('SELECT recipient FROM sr_issued WHERE id = $1', [id]); if (ir) rc = str(ir.recipient).slice(0, 300); } catch (_) {} }
  await db.query('UPDATE summons SET issued_id = $1, recipient = COALESCE($3, recipient), updated_at = NOW() WHERE id = $2', [id, target.id, rc]);
  return { status: 'success', recordId: String(target.id), issuedId: id };
};

function canEdit(user, row) {
  return user.role === 'admin' || !row.uploader || lower(row.uploader) === user.username;
}

actions.upload_image = async (data, ctx) => {
  const me = requireUser(ctx);
  const clientId = str(data.clientUploadId || data.client_upload_id).trim().slice(0, 120) || null;

  // 1) idempotency: ถ้าเคยรับรายการนี้แล้ว (มือถือส่งซ้ำเพราะเน็ตหลุดตอนรอคำตอบ) คืนผลเดิม
  if (clientId) {
    const { rows } = await db.query('SELECT * FROM summons WHERE client_upload_id = $1', [clientId]);
    if (rows[0]) {
      return { status: 'success', message: 'รายการนี้ถูกบันทึกแล้ว', fileUrl: rows[0].drive_url, fileId: rows[0].drive_file_id,
        recordId: String(rows[0].id), caseNumber: rows[0].case_number, duplicateIgnored: true };
    }
  }

  const caseNumber = str(data.caseNumber).trim();
  const dateText = str(data.dateTime).trim() || thaiDateTimeNow();
  const isUpdate = Boolean(data.overwrite || data.isManualUpload || data.forceUpdate);

  // 2) กันกดซ้ำในวินาทีเดียวกัน (เลขคดี + ชื่อไฟล์ + เวลา ตรงกัน)
  if (!isUpdate && caseNumber && data.fileName) {
    const { rows } = await db.query(
      `SELECT * FROM summons WHERE case_number = $1 AND file_name = $2 AND recorded_at_text = $3 AND deleted_at IS NULL LIMIT 1`,
      [caseNumber, str(data.fileName), dateText]);
    if (rows[0]) {
      return { status: 'success', message: 'ตรวจพบรายการส่งซ้ำ ข้อมูลถูกบันทึกแล้ว', fileUrl: rows[0].drive_url,
        fileId: rows[0].drive_file_id, recordId: String(rows[0].id), duplicateIgnored: true };
    }
  }

  let target = null;
  if (isUpdate) {
    target = await findTargetRow(data, { allowCaseOnly: true });
    if (target && !canEdit(me, target)) {
      throw new HttpError(403, `ไม่มีสิทธิ์แก้ไขข้อมูลนี้ (เฉพาะผู้บันทึก @${target.uploader} หรือผู้ดูแลระบบ)`, 'FORBIDDEN');
    }
  }

  // 3) อัปโหลดภาพไป Google Drive ก่อน (ถ้าล้มเหลว → error → เครื่องจะเก็บไว้ในคิวแล้วลองใหม่)
  let fileId = '';
  let fileUrl = '';
  if (data.imageBase64 && data.fileName) {
    const up = await drive.uploadImage({ fileName: str(data.fileName), imageBase64: str(data.imageBase64), origin: ctx.origin });
    fileId = up.fileId; fileUrl = up.fileUrl;
  }

  const uploader = me.username; // ใช้ผู้ใช้จาก token เสมอ (ไม่เชื่อค่าที่ส่งมา)
  const values = {
    recorded_at_text: dateText,
    recorded_at: parseThaiDateTime(dateText) || new Date(),
    case_number: caseNumber,
    court_type: str(data.courtType),
    province: str(data.province),
    district: str(data.district),
    subdistrict: str(data.subdistrict),
    location_type: str(data.locationType),
    location_text: str(data.locationText),
    lat: num(data.lat),
    lng: num(data.lng),
    heading: data.heading === undefined ? null : str(data.heading),
    file_name: str(data.fileName),
    // ไม่มีภาพถ่าย (เช่น ผู้รับเซ็นรับหมายเอง) — ใช้ได้เฉพาะเมื่อไม่ได้แนบภาพ
    no_photo_reason: (!data.imageBase64 && data.noPhoto) ? (str(data.noPhotoReason).trim() || 'ผู้รับเซ็นรับหมายเอง (ไม่มีภาพถ่าย)').slice(0, 200) : '',
    issued_id: issuedIdOf(data),
    recipient: str(data.recipient).trim().slice(0, 300),
  };
  // ผูกกับหมายในบัญชีจ่ายหมายแต่ไม่ได้ส่งชื่อผู้รับมา → ใช้ชื่อจากบัญชีจ่ายหมาย
  if (values.issued_id > 0 && !values.recipient) {
    try { const { rows: [ir] } = await db.query('SELECT recipient FROM sr_issued WHERE id = $1', [values.issued_id]); if (ir) values.recipient = str(ir.recipient).slice(0, 300); } catch (_) { /* ตาราง sr_issued ยังไม่มี */ }
  }

  let row;
  if (target) {
    const oldFileId = target.drive_file_id;
    const { rows } = await db.query(`UPDATE summons SET
        recorded_at_text = $1, recorded_at = $2, court_type = COALESCE(NULLIF($3,''), court_type),
        district = COALESCE(NULLIF($4,''), district), subdistrict = COALESCE(NULLIF($5,''), subdistrict),
        location_type = COALESCE(NULLIF($6,''), location_type), location_text = COALESCE(NULLIF($7,''), location_text),
        lat = COALESCE($8, lat), lng = COALESCE($9, lng), heading = COALESCE($10, heading),
        file_name = $11, drive_url = COALESCE(NULLIF($12,''), drive_url), drive_file_id = COALESCE(NULLIF($13,''), drive_file_id),
        province = COALESCE(NULLIF($14,''), province), uploader = COALESCE(uploader, $15),
        client_upload_id = COALESCE(client_upload_id, $16),
        no_photo_reason = CASE WHEN $13 <> '' THEN '' WHEN $18 <> '' THEN $18 ELSE no_photo_reason END,
        issued_id = COALESCE($19, issued_id), recipient = CASE WHEN $20 <> '' THEN $20 ELSE recipient END, updated_at = NOW()
      WHERE id = $17 RETURNING *`,
      [values.recorded_at_text, values.recorded_at, values.court_type, values.district, values.subdistrict, values.location_type,
        values.location_text, values.lat, values.lng, values.heading, values.file_name, fileUrl, fileId, values.province,
        uploader, clientId, target.id, values.no_photo_reason, values.issued_id, values.recipient]);
    row = rows[0];
    if (fileId && oldFileId && oldFileId !== fileId && data.overwrite) await trashIfUnused(oldFileId, target.id);
  } else {
    try {
      const { rows } = await db.query(`INSERT INTO summons
        (client_upload_id, recorded_at_text, recorded_at, case_number, court_type, province, district, subdistrict, location_type,
         location_text, lat, lng, heading, file_name, drive_url, drive_file_id, uploader, no_photo_reason, issued_id, recipient)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
        [clientId, values.recorded_at_text, values.recorded_at, values.case_number, values.court_type, values.province, values.district,
          values.subdistrict, values.location_type, values.location_text, values.lat, values.lng, values.heading, values.file_name,
          fileUrl, fileId, uploader, values.no_photo_reason, values.issued_id, values.recipient]);
      row = rows[0];
    } catch (e) {
      if (e.code === '23505' && clientId) { // อีกคำขอที่ส่งพร้อมกันบันทึกไปก่อนแล้ว
        if (fileId) await drive.trashFile(fileId);
        const { rows } = await db.query('SELECT * FROM summons WHERE client_upload_id = $1', [clientId]);
        row = rows[0];
      } else {
        throw e;
      }
    }
  }
  // v2.11.0: ถ่าย/แนบภาพซ้ำของหมายเดียวกัน → ภาพใหม่แทนภาพเดิม (ไม่เก็บภาพเก่า กันแบบรายงานหมายมีหลายภาพ)
  let replaced = 0;
  if (!target && row && (row.drive_file_id || row.no_photo_reason) && data.keepOld !== true) {
    try { replaced = await replaceOlderPhotos(row); } catch (e) { console.warn('[upload] replace older photos failed', e.message); }
  }
  return {
    status: 'success',
    message: target ? 'แทนที่ข้อมูลเดิมเรียบร้อยแล้ว' : replaced ? `บันทึกภาพใหม่แทนภาพเดิม ${replaced} ภาพแล้ว` : 'บันทึกรูปภาพและข้อมูลสำเร็จ',
    fileUrl: row.drive_url, fileId: row.drive_file_id, recordId: String(row.id),
    caseNumber: row.case_number, isOverwrite: Boolean(data.overwrite), replaced,
  };
};

/**
 * ภาพของหมายเดียวกันที่บันทึกก่อนหน้า → ลบ (soft delete + ทิ้งไฟล์ถ้าไม่มีรายการอื่นใช้)
 * หมายเดียวกัน = ผูกกับรายการจ่ายหมายเดียวกัน (issued_id) หรือ (ไม่ได้ผูก) เลขคดี + ผู้รับ + ผู้บันทึกเดียวกัน ภายใน 21 วัน
 */
async function replaceOlderPhotos(row) {
  let old = [];
  if (Number(row.issued_id) > 0) {
    ({ rows: old } = await db.query('SELECT id, drive_file_id FROM summons WHERE issued_id = $1 AND id <> $2 AND deleted_at IS NULL', [row.issued_id, row.id]));
  }
  // ภาพที่ยังไม่ได้ผูก: นับเฉพาะในรอบจ่ายหมายเดียวกัน (ไม่ลบภาพของหมายรอบก่อนที่คดี/ผู้รับซ้ำกัน)
  let since = null;
  if (Number(row.issued_id) > 0) {
    try { const { rows: [ir] } = await db.query('SELECT period_start FROM sr_issued WHERE id = $1', [row.issued_id]); if (ir && ir.period_start) since = ir.period_start; } catch (_) { /* ไม่มีตาราง */ }
  }
  if (row.case_number && str(row.recipient).trim() && row.uploader) {
    const { rows: more } = await db.query(`SELECT id, drive_file_id FROM summons
      WHERE id <> $1 AND deleted_at IS NULL AND uploader = $2 AND COALESCE(issued_id, 0) = 0
        AND regexp_replace(case_number, '\\s+', '', 'g') = regexp_replace($3, '\\s+', '', 'g')
        AND regexp_replace(recipient, '\\s+', '', 'g') = regexp_replace($4, '\\s+', '', 'g')
        AND recorded_at > GREATEST(COALESCE($5::timestamptz, NOW()) - INTERVAL '21 days', COALESCE(NULLIF($6::text, '')::date::timestamptz, '-infinity'::timestamptz))`, [row.id, row.uploader, row.case_number, row.recipient, row.recorded_at, since]);
    const seen = new Set(old.map((o) => String(o.id)));
    more.forEach((o) => { if (!seen.has(String(o.id))) old.push(o); });
  }
  for (const o of old) {
    await db.query('UPDATE summons SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1', [o.id]);
    if (o.drive_file_id && o.drive_file_id !== row.drive_file_id) await trashIfUnused(o.drive_file_id, o.id).catch(() => false);
  }
  if (old.length) await logActivity(row.uploader, '', 'PHOTO_REPLACED', `ภาพใหม่แทนภาพเดิม ${row.case_number} (#${row.id}) ${old.length} ภาพ`, { id: row.id, replaced: old.map((o) => o.id) }).catch(() => {});
  return old.length;
}

actions.edit_record = async (data, ctx) => {
  const me = requireUser(ctx);
  const target = await findTargetRow(data);
  let fileId = str(data.fileId);
  let fileUrl = str(data.fileUrl);

  if (target && !canEdit(me, target)) {
    return { status: 'error', message: `ท่านไม่มีสิทธิ์แก้ไขข้อมูลนี้ (สามารถแก้ไขได้เฉพาะผู้บันทึก @${target.uploader} หรือผู้ดูแลระบบเท่านั้น)` };
  }
  if (data.imageBase64 && data.fileName) {
    const up = await drive.uploadImage({ fileName: str(data.fileName), imageBase64: str(data.imageBase64), origin: ctx.origin });
    const oldId = target ? target.drive_file_id : ''; // v2.19: ไม่ลบไฟล์ตามรหัสที่ผู้เรียกส่งมาเอง (ไม่พบรายการ = ไม่ลบอะไร)
    fileId = up.fileId; fileUrl = up.fileUrl;
    if (oldId && oldId !== fileId) await trashIfUnused(oldId, target ? target.id : 0);
  }

  if (target) {
    const { rows } = await db.query(`UPDATE summons SET
        case_number = COALESCE(NULLIF($1,''), case_number), court_type = COALESCE(NULLIF($2,''), court_type),
        district = COALESCE(NULLIF($3,''), district), subdistrict = COALESCE(NULLIF($4,''), subdistrict),
        location_type = COALESCE(NULLIF($5,''), location_type), location_text = COALESCE(NULLIF($6,''), location_text),
        lat = COALESCE($7, lat), lng = COALESCE($8, lng), heading = COALESCE($9, heading),
        province = COALESCE(NULLIF($10,''), province),
        file_name = CASE WHEN $11 <> '' AND $12 <> '' THEN $13 ELSE file_name END,
        drive_url = CASE WHEN $11 <> '' AND $12 <> '' THEN $11 ELSE drive_url END,
        drive_file_id = CASE WHEN $11 <> '' AND $12 <> '' THEN $12 ELSE drive_file_id END,
        no_photo_reason = CASE WHEN $11 <> '' AND $12 <> '' THEN '' ELSE no_photo_reason END,
        recipient = CASE WHEN $16::text IS NOT NULL THEN $16::text ELSE recipient END,
        issued_id = CASE WHEN $15::bigint IS NOT NULL THEN $15::bigint
                         WHEN NULLIF($1,'') IS NOT NULL AND regexp_replace($1, '\\s+', '', 'g') <> regexp_replace(case_number, '\\s+', '', 'g') THEN NULL
                         ELSE issued_id END,
        updated_at = NOW()
      WHERE id = $14 RETURNING *`,
      [str(data.caseNumber), str(data.courtType), str(data.district), str(data.subdistrict), str(data.locationType), str(data.locationText),
        num(data.lat), num(data.lng), data.heading === undefined ? null : str(data.heading), str(data.province),
        fileUrl, fileId, str(data.fileName), target.id, issuedIdOf(data), data.recipient === undefined ? null : str(data.recipient).trim().slice(0, 300)]);
    await logActivity(me.username, me.role, 'RECORD_EDITED', `แก้ไขคดี ${rows[0].case_number} (#${target.id})`);
    return { status: 'success', message: `แก้ไขข้อมูลเลขคดี ${rows[0].case_number} เรียบร้อยแล้ว`, targetRowIndex: data.rowIndex || null,
      recordId: String(target.id), fileUrl: rows[0].drive_url, fileId: rows[0].drive_file_id };
  }

  const { rows } = await db.query(`INSERT INTO summons
    (recorded_at_text, recorded_at, case_number, court_type, province, district, subdistrict, location_type, location_text, lat, lng, heading, file_name, drive_url, drive_file_id, uploader)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [str(data.dateTime) || thaiDateTimeNow(), parseThaiDateTime(data.dateTime) || new Date(), str(data.caseNumber), str(data.courtType), str(data.province),
      str(data.district), str(data.subdistrict), str(data.locationType), str(data.locationText), num(data.lat), num(data.lng),
      data.heading === undefined ? null : str(data.heading), str(data.fileName), fileUrl, fileId, me.username]);
  return { status: 'success', message: 'บันทึกข้อมูลแก้ไขสำเร็จ', recordId: String(rows[0].id), fileUrl, fileId };
};
actions.update_record = actions.edit_record;

actions.delete = async (data, ctx) => {
  const me = requireAdmin(ctx);
  const target = await findTargetRow(data);
  let deletedFiles = 0;
  if (target) {
    await db.query('UPDATE summons SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1', [target.id]);
    if (target.drive_file_id && (await drive.trashFile(target.drive_file_id))) deletedFiles++;
    await logActivity(me.username, me.role, 'RECORD_DELETED', `ลบคดี ${target.case_number} (#${target.id})`,
      { id: target.id, fileId: target.drive_file_id });
  } else if (data.fileId && (await drive.trashFile(str(data.fileId)))) {
    deletedFiles++;
  }
  return {
    status: 'success',
    message: target ? `ลบรายการ ${target.case_number} เรียบร้อยแล้ว` : `ไม่พบแถวที่ตรงกับเงื่อนไข (ลบไฟล์ใน Drive: ${deletedFiles} ไฟล์)`,
    deletedRows: target ? 1 : 0, deletedFiles, targetRowIndex: data.rowIndex || -1,
  };
};

/**
 * v2.9.5: ลบภาพส่งหมายของตัวเอง (ผู้บันทึก หรือผู้ดูแลระบบ) — ลบแบบเก็บประวัติ (deleted_at) กู้คืนได้
 * ต้องระบุรายการชัดเจน (recordId หรือ fileId) — ไม่ลบด้วยเลขคดีอย่างเดียว
 */
actions.delete_photo = async (data, ctx) => {
  const me = requireUser(ctx);
  if (!num(data.recordId || data._id) && !str(data.fileId).trim()) throw new HttpError(400, 'ต้องระบุรายการที่จะลบ', 'BAD_REQUEST');
  const target = await findTargetRow({ recordId: data.recordId || data._id, fileId: data.fileId });
  if (!target) return { status: 'error', message: 'ไม่พบรายการภาพนี้บนเซิร์ฟเวอร์ (อาจถูกลบไปแล้ว)' };
  if (!canEdit(me, target)) {
    return { status: 'error', message: `ลบได้เฉพาะผู้บันทึก @${target.uploader} หรือผู้ดูแลระบบ` };
  }
  await db.query('UPDATE summons SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1', [target.id]);
  const trashed = target.drive_file_id ? await trashIfUnused(target.drive_file_id, target.id) : false;
  await logActivity(me.username, me.role, 'PHOTO_DELETED', `ลบภาพส่งหมาย ${target.case_number} (#${target.id})`, { id: target.id, fileId: target.drive_file_id });
  return { status: 'success', message: `ลบภาพของ ${target.case_number} แล้ว`, recordId: String(target.id), fileTrashed: Boolean(trashed) };
};

actions.upload_route_reference_image = async (data, ctx) => {
  requireUser(ctx);
  if (!data.imageBase64) return { status: 'success', fileId: '', fileUrl: '', imageUrl: '' };
  const fileName = str(data.fileName || `route_ref_${data.caseNumber || 'stop'}_${Date.now()}.jpg`).replace(/[^\w.\-]/g, '_');
  const up = await drive.uploadImage({ fileName, imageBase64: str(data.imageBase64), publicLink: true, origin: ctx.origin });
  return { status: 'success', message: 'อัปโหลดรูปภาพประกอบการวางแผนเส้นทางสำเร็จ', fileId: up.fileId, fileUrl: up.fileUrl,
    imageUrl: up.fileId && !String(up.fileId).startsWith('db-') ? `https://lh3.googleusercontent.com/d/${up.fileId}` : up.fileUrl };
};

// ---------- route handoff / share ----------
// v2.2: แต่ละผู้ใช้มี 2 ช่อง — 'active' (เส้นทางที่ส่งไปมือถือ/กำลังใช้งาน) และ 'draft' (แผนที่กำลังจัดบน PC)
const CHANNELS = ['active', 'draft'];
const channelOf = (v) => (CHANNELS.includes(v) ? v : 'active');

/** กุญแจระบุจุดส่งหมาย (ใช้ตรวจว่าเป็นเส้นทางเดิมที่ถูกล้างไปแล้วหรือไม่) */
function stopKeys(stops) {
  const keys = new Set();
  for (const s of Array.isArray(stops) ? stops : []) {
    if (!s || typeof s !== 'object') continue;
    const k = (s.id && String(s.id)) || (s.caseNumber && 'c:' + String(s.caseNumber).replace(/\s+/g, '').toLowerCase())
      || (s.locationText && 'l:' + String(s.locationText).replace(/\s+/g, '').toLowerCase());
    if (k) keys.add(k);
  }
  return [...keys].sort();
}

/**
 * @param mode 'send' = ส่งเส้นทางใหม่โดยเจตนา (PC กดส่ง/แชร์) — ยกเลิกสถานะล้างเสมอ
 *             'sync' = บันทึก/ซิงค์สถานะอัตโนมัติ — ถ้าเป็นเส้นทางเดิมที่ถูกล้างแล้ว จะไม่ถูกนำกลับมา
 */
async function upsertHandoff(target, fields, { channel = 'active', mode = 'send' } = {}) {
  const keys = stopKeys(fields.payload && fields.payload.stops);
  const sig = keys.join('|');
  const { rows: cur } = await db.query('SELECT * FROM route_handoffs WHERE target_user = $1 AND channel = $2', [target, channel]);
  const existing = cur[0];
  if (mode === 'sync' && existing && existing.status === 'cleared') {
    const cleared = new Set(Array.isArray(existing.cleared_keys) ? existing.cleared_keys : []);
    if (!keys.length || keys.every((k) => cleared.has(k))) {
      return { ignored: true, row: existing };
    }
  }
  const isNewRoute = !existing || existing.status === 'cleared' || existing.stops_sig !== sig || mode === 'send';
  let status = fields.status;
  if (mode === 'sync' && existing && existing.status === 'pending' && fields.keepPending) status = 'pending';
  const { rows } = await db.query(`INSERT INTO route_handoffs
      (target_user, channel, from_user, from_user_name, type, status, case_number, full_address, query_string, lat, lng, payload, stops_sig,
       cleared_keys, cleared_at, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, NULL, NULL, NOW(), NOW())
    ON CONFLICT (target_user, channel) DO UPDATE SET
      from_user = EXCLUDED.from_user, from_user_name = EXCLUDED.from_user_name, type = EXCLUDED.type,
      status = EXCLUDED.status, case_number = EXCLUDED.case_number, full_address = EXCLUDED.full_address,
      query_string = EXCLUDED.query_string, lat = EXCLUDED.lat, lng = EXCLUDED.lng, payload = EXCLUDED.payload,
      stops_sig = EXCLUDED.stops_sig, cleared_keys = NULL, cleared_at = NULL,
      created_at = CASE WHEN $14::boolean THEN NOW() ELSE route_handoffs.created_at END,
      updated_at = NOW()
    RETURNING *`,
  [target, channel, fields.from_user, fields.from_user_name, fields.type, status, fields.case_number, fields.full_address,
    fields.query_string, fields.lat, fields.lng, JSON.stringify(fields.payload), sig, isNewRoute]);
  return { ignored: false, row: rows[0] };
}

actions.send_handoff = async (data, ctx) => {
  const me = requireUser(ctx);
  let targets = [];
  if (Array.isArray(data.target_user_ids) && data.target_user_ids.length) targets = data.target_user_ids.map(lower).filter(Boolean);
  else if (data.target_user_id || data.user_id || data.username) targets = [lower(data.target_user_id || data.user_id || data.username)];
  else targets = [me.username];
  targets = [...new Set(targets)].slice(0, 100);

  const type = str(data.type || (data.action === 'share_route' ? 'share_route' : 'handoff')).trim();
  if (type !== 'share_route' && targets.some((t) => t !== me.username) && me.role !== 'admin') {
    throw new HttpError(403, 'ส่งต่อเส้นทางข้ามอุปกรณ์ได้เฉพาะบัญชีของตนเอง (ใช้เมนูแชร์เส้นทางเพื่อส่งให้ผู้อื่น)', 'FORBIDDEN');
  }
  const { rows: exist } = await db.query('SELECT username FROM app_users WHERE username = ANY($1)', [targets]);
  const valid = new Set(exist.map((r) => r.username));
  const unknown = targets.filter((t) => !valid.has(t));
  const payload = sanitizeRoutePayload({ ...data, from_user_id: me.username, from_user_name: me.name || me.username, type });

  for (const t of targets.filter((x) => valid.has(x))) {
    await upsertHandoff(t, {
      from_user: me.username, from_user_name: me.name || me.username, type, status: 'pending',
      case_number: str(data.caseNumber), full_address: str(data.fullAddress), query_string: str(data.queryString),
      lat: num(data.lat), lng: num(data.lng), payload,
    }, { channel: 'active', mode: 'send' });
  }
  const sent = targets.filter((x) => valid.has(x));
  if (type === 'share_route') {
    await logActivity(me.username, me.role, 'ROUTE_SHARED', `แชร์เส้นทาง ${payload.stops.length} จุด ให้ ${sent.map((u) => '@' + u).join(', ')}`);
  }
  return {
    status: sent.length ? 'success' : 'error',
    message: sent.length ? (type === 'share_route' ? `แชร์เส้นทางให้ ${sent.length} ท่านแล้ว` : 'ส่งเส้นทางไปยังอุปกรณ์แล้ว') : 'ไม่พบผู้รับในระบบ',
    recipients_count: sent.length, recipients: sent, unknown_recipients: unknown,
    from_user_id: me.username, from_user_name: me.name || me.username, type, timestamp: bangkokStamp(),
  };
};
actions.share_route = actions.send_handoff;

actions.save_user_route = async (data, ctx) => {
  const me = requireUser(ctx);
  const target = resolveSelfOrAdmin(ctx, data.user_id || data.target_user_id || data.username);
  const channel = channelOf(data.channel);
  const payload = sanitizeRoutePayload({ ...data, from_user_id: target, from_user_name: data.userName || me.name, type: 'user_saved_route' });
  const r = await upsertHandoff(target, {
    from_user: target, from_user_name: str(data.userName || data.name || me.name || target), type: 'user_saved_route',
    status: 'active_route', keepPending: true, case_number: str(data.caseNumber), full_address: str(data.fullAddress),
    query_string: str(data.queryString), lat: num(data.lat), lng: num(data.lng), payload,
  }, { channel, mode: 'sync' });
  if (r.ignored) {
    // เส้นทางนี้ถูกล้างไปแล้ว — แจ้งให้เครื่องที่ส่งมาล้างของตัวเองด้วย
    return { status: 'success', ignored: true, cleared: true, channel, message: 'เส้นทางนี้ถูกล้างไปแล้ว ไม่นำกลับมาใช้งาน' };
  }
  return { status: 'success', message: 'Route saved to server successfully', user_id: target, channel,
    timestamp: new Date(r.row.created_at).toISOString() };
};

actions.get_user_route = async (data, ctx) => {
  const target = resolveSelfOrAdmin(ctx, data.target_user_id || data.user_id || data.username);
  const channel = channelOf(data.channel);
  const { rows } = await db.query('SELECT * FROM route_handoffs WHERE target_user = $1 AND channel = $2', [target, channel]);
  const row = rows[0];
  let item = row && row.status !== 'cleared' ? handoffRowToItem(row) : null;
  if (item && data.action === 'get_pending_handoff' && item.status !== 'pending') item = null;
  return {
    status: 'success',
    channel,
    hasPending: Boolean(item && item.status === 'pending'),
    hasRoute: Boolean(item && item.status !== 'cleared'),
    cleared: Boolean(row && row.status === 'cleared'),
    clearedAt: row && row.cleared_at ? new Date(row.cleared_at).toISOString() : null,
    clearedKeys: row && row.status === 'cleared' && Array.isArray(row.cleared_keys) ? row.cleared_keys : [],
    handoff: item, route: item,
  };
};
actions.get_pending_handoff = actions.get_user_route;
actions.get_latest_handoff = actions.get_user_route;

actions.ack_handoff = async (data, ctx) => {
  const target = resolveSelfOrAdmin(ctx, data.target_user_id || data.user_id || data.username);
  const { rowCount } = await db.query(`UPDATE route_handoffs
      SET status = CASE WHEN type = 'share_route' THEN 'shared_active' ELSE 'received' END, updated_at = NOW()
      WHERE target_user = $1 AND channel = 'active' AND status = 'pending'`, [target]);
  return { status: 'success', message: rowCount ? 'Handoff status updated' : 'User record not found', updated: rowCount > 0, timestamp: new Date().toISOString() };
};

actions.clear_user_route = async (data, ctx) => {
  const target = resolveSelfOrAdmin(ctx, data.target_user_id || data.user_id || data.username);
  const channels = data.channel === 'all' ? CHANNELS : [channelOf(data.channel)];
  const { rows } = await db.query('SELECT * FROM route_handoffs WHERE target_user = $1 AND channel = ANY($2)', [target, channels]);
  for (const row of rows) {
    // จำจุดทั้งหมดของเส้นทางที่ถูกล้าง เพื่อไม่ให้การซิงค์ค้างจากเครื่องอื่นนำกลับมาอีก
    const keys = new Set([...(Array.isArray(row.cleared_keys) ? row.cleared_keys : []),
      ...stopKeys(row.payload && row.payload.stops), ...stopKeys(data.stops)]);
    await db.query(`UPDATE route_handoffs SET status = 'cleared', updated_at = NOW(), cleared_at = NOW(), cleared_keys = $2
      WHERE id = $1`, [row.id, JSON.stringify([...keys])]);
  }
  if (ctx.user) await logActivity(ctx.user.username, ctx.user.role, 'ROUTE_CLEARED', `ล้างเส้นทาง @${target} (${channels.join(', ')})`);
  return { status: 'success', message: rows.length ? 'User route marked as cleared' : 'User record not found', cleared: rows.length > 0, channels, timestamp: new Date().toISOString() };
};
actions.dismiss_handoff = actions.clear_user_route;

// ---------- QR share codes ----------
actions.create_share_code = async (data, ctx) => {
  const me = requireUser(ctx);
  const payload = sanitizeRoutePayload({ ...data, from_user_id: me.username, from_user_name: me.name || me.username, type: 'share_route' });
  if (!payload.stops.length) throw new HttpError(400, 'ไม่มีจุดส่งหมายในเส้นทางที่จะแชร์');
  const days = Math.min(30, Math.max(1, Number(data.expiresInDays) || 7));
  for (let i = 0; i < 5; i++) {
    const code = auth.randomCode(8);
    try {
      const { rows } = await db.query(`INSERT INTO route_shares (code, created_by, created_by_name, stops_count, payload, expires_at)
        VALUES ($1,$2,$3,$4,$5, NOW() + ($6 || ' days')::interval) RETURNING code, expires_at`,
      [code, me.username, me.name || me.username, payload.stops.length, JSON.stringify(payload), String(days)]);
      await logActivity(me.username, me.role, 'ROUTE_QR_CREATED', `สร้าง QR แชร์เส้นทาง ${payload.stops.length} จุด (รหัส ${code})`);
      return { status: 'success', code: rows[0].code, expiresAt: rows[0].expires_at, stopsCount: payload.stops.length };
    } catch (e) {
      if (e.code !== '23505') throw e;
    }
  }
  throw new HttpError(500, 'สร้างรหัสแชร์ไม่สำเร็จ กรุณาลองใหม่');
};

actions.get_share_code = async (data, ctx) => {
  const me = requireUser(ctx);
  const code = str(data.code).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) throw new HttpError(400, 'ไม่พบรหัสแชร์');
  const { rows } = await db.query(`UPDATE route_shares SET open_count = open_count + 1, last_opened_by = $2
      WHERE code = $1 RETURNING *`, [code, me.username]);
  const r = rows[0];
  if (!r) throw new HttpError(404, 'ไม่พบเส้นทางจากรหัสนี้ (รหัสผิดหรือถูกลบแล้ว)', 'NOT_FOUND');
  if (r.revoked) throw new HttpError(410, 'เส้นทางนี้ถูกยกเลิกการแชร์แล้ว', 'REVOKED');
  if (new Date(r.expires_at) < new Date()) throw new HttpError(410, 'รหัสแชร์นี้หมดอายุแล้ว กรุณาขอ QR ใหม่จากผู้แชร์', 'EXPIRED');
  await logActivity(me.username, me.role, 'ROUTE_QR_OPENED', `รับเส้นทางจาก QR ${code} ของ @${r.created_by}`);
  return {
    status: 'success', code: r.code, createdBy: r.created_by, createdByName: r.created_by_name,
    createdAt: r.created_at, expiresAt: r.expires_at, route: { ...r.payload, type: 'share_route' },
  };
};

actions.list_share_codes = async (data, ctx) => {
  const me = requireUser(ctx);
  const all = me.role === 'admin' && data.all;
  const { rows } = await db.query(`SELECT code, created_by, created_by_name, stops_count, open_count, revoked, created_at, expires_at
      FROM route_shares WHERE ($1::boolean OR created_by = $2) ORDER BY created_at DESC LIMIT 50`, [Boolean(all), me.username]);
  return { status: 'success', shares: rows };
};

actions.revoke_share_code = async (data, ctx) => {
  const me = requireUser(ctx);
  const { rowCount } = await db.query(`UPDATE route_shares SET revoked = TRUE WHERE code = $1 AND (created_by = $2 OR $3::boolean)`,
    [str(data.code).toUpperCase(), me.username, me.role === 'admin']);
  return { status: rowCount ? 'success' : 'error', message: rowCount ? 'ยกเลิกการแชร์แล้ว' : 'ไม่พบรหัสแชร์ของท่าน' };
};

// ---------- misc ----------
actions.search_place = async (data, ctx) => {
  requireUser(ctx);
  const q = str(data.q || data.query).trim();
  if (!q || !drive.bridgeConfigured()) return { status: 'success', results: [] };
  try { return { status: 'success', results: await drive.geocode(q) }; } catch (_) { return { status: 'success', results: [] }; }
};
actions.geocode = actions.search_place;

actions.log_activity = async (data, ctx) => {
  const u = requireUser(ctx); // v2.19: ไม่ให้ผู้ไม่ได้ล็อกอินเขียนบันทึกกิจกรรมในชื่อผู้อื่น
  await logActivity(u ? u.username : lower((data.user && data.user.username) || data.username) || 'anonymous', u ? u.role : '',
    data.actionType || data.activity || 'MAP_ACTION', data.details || data.message || '-', data.extra || null);
  return { status: 'success', message: 'Logged successfully', timestamp: bangkokStamp() };
};
actions.log_map_action = actions.log_activity;

actions.get_activity_logs = async (data, ctx) => {
  requireAdmin(ctx);
  const limit = Math.min(500, Math.max(10, Number(data.limit) || 200));
  const { rows } = await db.query('SELECT * FROM activity_logs ORDER BY at DESC LIMIT $1', [limit]);
  return { status: 'success', logs: rows };
};

// ---------- error / bug log ----------
actions.log_error = async (data, ctx) => {
  rateLimit('logerr:' + clientIp(ctx), ctx.user ? 120 : 20, 60_000); // v2.19
  const items = Array.isArray(data.errors) ? data.errors.slice(0, 20) : [data];
  for (const e of items) {
    const message = str(e.message).slice(0, 1000);
    if (!message) continue;
    const fp = str(e.fingerprint) || ('client:' + message.slice(0, 160) + ':' + str(e.source_file || '').slice(-60));
    await upsertError({
      source: 'client', app_version: str(e.appVersion || data.appVersion), username: ctx.user ? ctx.user.username : str(e.username),
      device: e.device || data.device, url: e.url, message, stack: e.stack, context: e.context || null, fingerprint: fp,
    });
  }
  return { status: 'success' };
};

actions.list_errors = async (data, ctx) => {
  requireAdmin(ctx);
  const status = str(data.status);
  const { rows } = await db.query(`SELECT * FROM error_logs WHERE ($1 = '' OR status = $1) ORDER BY last_seen_at DESC LIMIT 300`, [status]);
  const { rows: counts } = await db.query('SELECT status, COUNT(*)::int AS n FROM error_logs GROUP BY status');
  return { status: 'success', errors: rows, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
};

actions.update_error = async (data, ctx) => {
  const me = requireAdmin(ctx);
  const st = ['new', 'investigating', 'fixed', 'ignored'].includes(data.status) ? data.status : null;
  if (!st) throw new HttpError(400, 'สถานะไม่ถูกต้อง');
  const { rows } = await db.query(`UPDATE error_logs SET status = $1, admin_note = COALESCE($2, admin_note),
      fixed_in_version = COALESCE(NULLIF($3,''), fixed_in_version),
      resolved_by = CASE WHEN $1 IN ('fixed','ignored') THEN $4 ELSE resolved_by END,
      resolved_at = CASE WHEN $1 IN ('fixed','ignored') THEN NOW() ELSE resolved_at END
    WHERE id = $5 RETURNING *`, [st, data.adminNote === undefined ? null : str(data.adminNote), str(data.fixedInVersion), me.username, num(data.id)]);
  return { status: rows[0] ? 'success' : 'error', error: rows[0] || null };
};

// ---------- AI (Neon AI Gateway) ----------
actions.ai_extract_dispatch = async (data, ctx) => {
  const me = requireUser(ctx);
  if (!ai.aiConfigured()) return { status: 'error', code: 'NO_AI_GATEWAY', message: 'ยังไม่ได้เปิดใช้ AI Gateway' };
  const records = await ai.extractDispatchRecords(str(data.text), str(data.province) || me.assigned_province || 'อุดรธานี');
  await logActivity(me.username, me.role, 'AI_EXTRACT_DISPATCH', `AI อ่านบัญชีจ่ายหมายได้ ${records.length} รายการ`);
  return { status: 'success', records };
};

// ------------------------------------------------------------------
// handler
// ------------------------------------------------------------------
const PUBLIC_ACTIONS = new Set(['health', 'get_version', 'login', 'log_error', 'logout', 'public_config', 'google_login']);

module.exports = async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.statusCode = 405; return res.end();
  }

  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const ctx = { action: '', user: null, headers: req.headers || {}, origin: host ? `${host.startsWith('localhost') || host.startsWith('127.') ? 'http' : proto}://${host}` : '' };
  let status = 200;
  let out;
  try {
    const query = getQuery(req);
    const body = await readBody(req);
    const data = stripTags({ ...query, ...body }); // v2.19: กัน Stored XSS — ตัด < > จากข้อความที่ส่งเข้ามา
    // GAS เดิม: ไม่มี action แต่มีรูป → upload_image
    const action = str(data.action || (data.imageBase64 ? 'upload_image' : '') || (data.sheet === 'users' ? 'get_users' : '')).trim();
    ctx.action = action;
    const fn = Object.prototype.hasOwnProperty.call(actions, action) ? actions[action] : null;
    if (!fn) throw new HttpError(400, `ไม่รู้จักคำสั่ง (action): ${action || '-'}`, 'UNKNOWN_ACTION');
    if (req.method === 'GET' && !['health', 'get_version', 'public_config', 'get_data', 'get_summons', 'get_users', 'get_user_route', 'get_pending_handoff',
      'get_latest_handoff', 'data_version', 'ip_locate', 'search_place', 'geocode', 'get_share_code', 'list_share_codes', 'list_errors', 'get_activity_logs', 'me', 'sync_all_users', 'sync_users_structure'].includes(action)) {
      throw new HttpError(405, 'คำสั่งนี้ต้องใช้ POST');
    }
    if (!PUBLIC_ACTIONS.has(action) || action === 'log_error' || action === 'logout') {
      ctx.user = await currentUser(req, data);
    }
    if (!['health', 'get_version', 'public_config'].includes(action)) await cleanseStored(db); // ล้างข้อมูลเดิมครั้งเดียวต่อ instance
    out = await fn(data, ctx);
  } catch (err) {
    if (err instanceof HttpError) {
      status = err.status;
      out = { status: 'error', code: err.code || undefined, message: err.message };
    } else {
      status = err.code === 'NO_DATABASE_URL' ? 503 : (err.code === 'NO_DRIVE_BRIDGE' ? 503 : 500);
      console.error('[api/slts]', ctx.action, err);
      // v2.19: ข้อผิดพลาดจากฐานข้อมูล (SQLSTATE 5 ตัว) ไม่ส่งรายละเอียดภายในกลับไปที่ผู้ใช้
      const dbErr = /^[0-9A-Z]{5}$/.test(String(err.code || ''));
      out = { status: 'error', code: dbErr ? 'SERVER_ERROR' : (err.code || 'SERVER_ERROR'), message: dbErr ? 'เกิดข้อผิดพลาดที่ฐานข้อมูล กรุณาลองใหม่อีกครั้ง' : (err.message || 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์') };
      if (err.code !== 'NO_DATABASE_URL') await logServerError(err, ctx);
    }
  }
  res.statusCode = status;
  if (ctx.setCookie) res.setHeader('Set-Cookie', ctx.setCookie);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(out));
};

// สำหรับทดสอบ
module.exports._internal = { stopKeys, actions, parseThaiDateTime, sanitizeRoutePayload, summonsRowToSheet };
