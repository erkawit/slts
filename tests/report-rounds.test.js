/**
 * tests/report-rounds.test.js — v2.20.1: หมายเดียวกันส่งได้หลายรอบ (นำเข้า / จับคู่ภาพ / รายงานข้ามรอบ)
 * ส่วนที่ใช้ฐานข้อมูลต้องตั้ง TEST_DATABASE_URL (ฐานข้อมูลทดสอบเท่านั้น!) — ข้อมูลทดสอบเป็นข้อมูลสมมติ
 */
const test = require('node:test');
const assert = require('node:assert');
const L = require('../js/report-logic.js');

test('ภาพก่อนวันแรกของรอบ = การส่งครั้งก่อน ไม่นับเป็นภาพของรอบนี้', () => {
  assert.equal(L.photoInRound('2026-09-07', '2026-12-14'), false);
  assert.equal(L.photoInRound('2026-12-14', '2026-12-14'), true);
  assert.equal(L.photoInRound('', '2026-12-14'), true, 'ไม่ทราบวันที่ภาพ → ไม่ตัดออก');
  assert.equal(L.photoInRound('2026-09-07', ''), true, 'หมายไม่มีรอบ → ไม่ตัดออก');
});

test('ภาพของหมายเดียวกันที่มีหลายรอบ → เป็นของรอบเดียว', () => {
  const a = { period_start: '2026-11-30', report: null }; const b = { period_start: '2026-12-14', report: null };
  assert.equal(L.photoOfOtherRound('p1', '2026-12-16', a, [b]), true, 'ถ่ายในรอบใหม่ → ไม่ใช่ของรอบเดิม');
  assert.equal(L.photoOfOtherRound('p1', '2026-12-16', b, [a]), false);
  assert.equal(L.photoOfOtherRound('p1', '2026-12-05', a, [b]), false);
  assert.equal(L.photoOfOtherRound('p1', '2026-12-16', b, [{ ...a, report: { photo_ids: ['p1'] } }]), true, 'รอบเดิมรายงานด้วยภาพนี้แล้ว');
});

const DB = process.env.TEST_DATABASE_URL;
test('นำเข้า/รายงานข้ามรอบ (ฐานข้อมูล)', { skip: !DB && 'ไม่ได้ตั้ง TEST_DATABASE_URL' }, async (t) => {
  process.env.DATABASE_URL = DB;
  const db = require('../lib/db');
  const { actions, ensureReportSchema } = require('../api/report.js')._internal;
  await db.ensureSchema(); await ensureReportSchema();
  const u = { username: 'rounds_' + Date.now(), role: 'user' };
  t.after(async () => {
    await db.query('DELETE FROM sr_issued WHERE owner = $1', [u.username]);
    await db.query('DELETE FROM sr_batches WHERE owner = $1', [u.username]);
    await db.close();
  });
  const item = (n, o) => ({ seq: n, kind: 'LOCAL', black_no: `ผบ${n}/2569`, recipient: `นายทดสอบ ${n}`, house_no: `${n}/1`, moo: '2', summon_type: 'หมายนัด', subdistrict: 'หมากแข้ง', district: 'เมืองอุดรธานี', price: 0, ...o });
  const imp = (items, start, end) => actions.sr_issued_import({ items, period: { start, end }, source_file: 't.xls' }, u);
  const list = async () => (await actions.sr_issued_list({}, u)).items;
  const A = ['2026-11-30', '2026-12-11']; const B = ['2026-12-14', '2026-12-25'];

  await t.test('หมายที่ไม่ได้รายงานในรอบเดิม นำเข้าในรอบถัดไปและรายงานได้', async () => {
    assert.equal((await imp([item(1), item(2)], ...A)).inserted, 2);
    const r = await imp([item(1), item(2)], ...B);
    assert.equal(r.inserted, 2); assert.equal(r.skipped, 0);
    assert.equal(r.insertedList[0].pending_prev.period_start, A[0]);
    const nid = r.insertedList[0].id;
    await actions.sr_report_save({ id: nid, status: 'saved', report: { serve_date: '2026-12-20', result_code: '001' } }, u);
    const it = (await list()).find((x) => x.id === nid);
    assert.equal(it.report_status, 'saved'); assert.equal(it.period_start, B[0]);
  });
  await t.test('นำเข้าไฟล์เดิมอีกครั้ง: ไม่สร้างซ้ำ, ลำดับตามไฟล์ใหม่, มือถือรู้ว่ามีการเปลี่ยนแปลง', async () => {
    const before = (await list()).filter((x) => x.period_start === A[0]);
    await new Promise((r) => setTimeout(r, 1100));
    const v0 = (await actions.sr_issued_version({}, u)).version;
    const r = await imp([item(2, { seq: 1 }), item(1, { seq: 2 })], ...A);
    assert.equal(r.inserted, 0); assert.equal(r.skipped, 2);
    assert.ok(r.skippedList.every((x) => x.pending));
    assert.notEqual((await actions.sr_issued_version({}, u)).version, v0);
    const after = (await list()).filter((x) => x.period_start === A[0]);
    assert.equal(after.length, before.length);
    assert.deepEqual(after.map((x) => x.black_no), ['ผบ2/2569', 'ผบ1/2569']);
    assert.ok(after[0].ord > Math.max(...before.map((x) => x.ord)));
  });
  await t.test('ช่วงวันที่ซ้อนกัน: รายงานไปแล้วก่อนวันแรกของไฟล์ใหม่ = ส่งครั้งใหม่ · ไฟล์สะสมของรอบเดียวกัน = ไม่ซ้ำ', async () => {
    const r1 = await imp([item(5)], '2026-12-01', '2026-12-08');
    await actions.sr_report_save({ id: r1.insertedList[0].id, status: 'saved', report: { result_code: '001' } }, u);
    await db.query("UPDATE sr_issued SET reported_at = '2026-12-03T05:00:00Z' WHERE id = $1", [r1.insertedList[0].id]);
    assert.equal((await imp([item(5)], '2026-12-01', '2026-12-09')).inserted, 0, 'ไฟล์สะสมของรอบเดียวกัน');
    assert.equal((await imp([item(5)], '2026-12-07', '2026-12-18')).inserted, 1, 'จ่ายใหม่หลังรายงานแล้ว');
    assert.equal((await imp([item(5)], '2026-12-07', '2026-12-18')).inserted, 0, 'นำเข้าซ้ำ');
  });
  await t.test('หมายที่เพิ่มเอง (ไม่มีช่วงวันที่) เข้ารอบที่นำเข้า', async () => {
    const { id } = await actions.sr_issued_upsert({ item: item(6) }, u);
    assert.equal((await imp([item(6)], ...B)).inserted, 0);
    assert.equal((await list()).find((x) => x.id === id).period_start, B[0]);
  });
  await t.test('รายการที่ลบไว้ไม่กลับมาเมื่อนำเข้ารอบเดิมซ้ำ', async () => {
    const r = await imp([item(7)], ...A);
    await actions.sr_issued_delete({ ids: [r.insertedList[0].id] }, u);
    const again = await imp([item(7)], ...A);
    assert.equal(again.inserted, 0); assert.equal(again.skippedList[0].reason, 'ถูกลบไว้');
  });
  await t.test('ใบเสร็จจับคู่กับรอบที่วันที่อยู่ในช่วง', async () => {
    const p = (o) => item(8, { price: 500, money_type: 'paid', ...o });
    await imp([p()], ...A); await imp([p()], ...B);
    const rc = { black_no: 'ผบ8/2569', recipient: 'นายทดสอบ 8', subdistrict: 'หมากแข้ง', receipt_ref: '1/2', entry_date: '2026-12-02' };
    assert.equal((await actions.sr_receipts_import({ receipts: [rc] }, u)).matched, 1);
    const x = (await list()).filter((i) => i.black_no === 'ผบ8/2569');
    assert.equal(x.find((i) => i.period_start === A[0]).receipt_ref, '1/2');
    assert.equal(x.find((i) => i.period_start === B[0]).receipt_ref, '');
  });
  await t.test('บันทึกการเบิกหลายรายการพร้อมกัน', async () => {
    const ids = (await list()).slice(0, 3).map((x) => x.id);
    assert.equal((await actions.sr_claims_save({ items: ids.map((id, i) => ({ id, mode: i ? 'full' : 'none', amount: 100, base: 100 })) }, u)).saved, 3);
    const m = new Map((await list()).map((x) => [x.id, x.free_claim]));
    assert.equal(m.get(ids[0]).amount, 0); assert.equal(m.get(ids[1]).amount, 100);
  });
});
