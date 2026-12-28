// อ่านใบเสร็จ: คำที่ OCR (Tesseract tha+eng, psm 11) ได้จากไฟล์ใบเสร็จจริง 3 ชนิด → parseWords / matchIssued
const test = require('node:test');
const assert = require('node:assert');
const RC = require('../js/report-receipt.js');
const pages = require('./fixtures/receipt-words.json');

test('ใบเสร็จชมพูหมาย ต.', () => {
  const r = RC.parseWords(pages[0].words, 'pink');
  assert.strictEqual(r.book, '97335'); assert.strictEqual(r.no, '310');
  assert.strictEqual(r.caseNum, '3078'); assert.strictEqual(r.caseYear, '2569');
  assert.strictEqual(r.month, 11); assert.strictEqual(r.year, 2569);
  assert.strictEqual(RC.receiptType(true, r), 'pink_t');
  const m = RC.matchIssued({ ...r, type: 'pink_t' }, [{ id: 1, kind: 'T', t_no: 'ต3078/2569', black_no: 'ผบ166/2569', money_type: 'paid' }, { id: 2, kind: 'LOCAL', black_no: 'พ3078/2569', money_type: 'paid' }]);
  assert.strictEqual(m.best.id, 1);
});
test('ใบเสร็จชมพูหมายศาล', () => {
  const r = RC.parseWords(pages[1].words, 'pink');
  assert.deepStrictEqual([r.book, r.no, r.caseText, r.dateIso], ['97335', '303', 'พ2199/2569', '2026-11-16']);
  assert.strictEqual(RC.receiptType(true, r), 'pink_court');
});
test('ใบเสร็จ e-Filing (E อ่านเป็นตัวอื่นได้)', () => {
  const r = RC.parseWords(pages[2].words, 'efiling');
  assert.deepStrictEqual([r.book, r.no, r.caseNum, r.dateIso], ['D2570', 'ค 001066', '3228', '2026-11-23']);
  assert.strictEqual(RC.receiptType(false, r), 'efiling');
  const m = RC.matchIssued({ ...r, type: 'efiling' }, [{ id: 7, kind: 'LOCAL', black_no: 'ผบE3228/2569', money_type: 'paid' }, { id: 8, kind: 'LOCAL', black_no: 'ผบE3228/2568', money_type: 'paid' }]);
  assert.strictEqual(m.best.id, 7);
  const m2 = RC.matchIssued({ ...r, caseNum: '63228', type: 'efiling' }, [{ id: 7, kind: 'LOCAL', black_no: 'ผบE3228/2569', money_type: 'paid' }]);
  assert.strictEqual(m2.best.id, 7);
});
