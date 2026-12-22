'use strict';
// Phase 3, Task 2: uniform counting rules (pure) and size normalisation. Spec 2026-12-21 sections 3 and 7.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadServer } = require('../helpers/loader');

const env = loadServer();
const U = env.g('UniformRules');
const R = env.g('ImportRules');
const plain = env.plain;
const SIZES = ['XSMALL', 'SMALL', 'MEDIUM', 'LARGE', 'XLARGE', 'XXLARGE'];

let n = 0;
function row(type, size, qty, over) {
  n += 1;
  return Object.assign({ id: 'UNF-' + String(n).padStart(6, '0'), type: type, tl_enrollment_id: type === 'receive' ? '' : 'TLE-2026-0001',
    item: 'TL polo shirt', size: size, qty: qty, txn_date: '2026-10-20', source: 'APP', supersedes_id: '' }, over || {});
}
const stockOf = (rows, size) => plain(U.stock(rows, SIZES)).find((s) => s.size === size);

test('void row and its target do not count', () => {
  const a = row('issue', 'MEDIUM', 2);
  const b = row('issue', 'MEDIUM', 1);
  const v = row('void', 'MEDIUM', 1, { supersedes_id: b.id });
  assert.deepEqual(plain(U.inForce([a, b, v])).map((r) => r.id), [a.id]);
  assert.deepEqual(plain(U.holding([a, b, v], 'TLE-2026-0001')), { MEDIUM: 2 });
});

test('holding is issued minus returned per size', () => {
  const rows = [row('issue', 'MEDIUM', 2), row('issue', 'LARGE', 1), row('return', 'MEDIUM', 2),
    row('issue', 'SMALL', 3, { tl_enrollment_id: 'TLE-2026-0002' })];
  assert.deepEqual(plain(U.holding(rows, 'TLE-2026-0001')), { LARGE: 1 });
});

test('opening count for MEDIUM resets MEDIUM only', () => {
  const rows = [
    row('receive', 'MEDIUM', 50, { txn_date: '2026-09-01' }), row('receive', 'LARGE', 30, { txn_date: '2026-09-01' }),
    row('issue', 'MEDIUM', 2, { txn_date: '2026-09-15' }), row('issue', 'LARGE', 2, { txn_date: '2026-09-15' }),
    row('receive', 'MEDIUM', 40, { txn_date: '2026-10-01', source: 'OPENING_COUNT' }),
    row('issue', 'MEDIUM', 3, { txn_date: '2026-10-05' }), row('return', 'MEDIUM', 1, { txn_date: '2026-10-06' }),
  ];
  assert.deepEqual(stockOf(rows, 'MEDIUM'), { size: 'MEDIUM', received: 40, issued: 3, returned: 1, on_hand: 38, opening_date: '2026-10-01' });
  assert.deepEqual(stockOf(rows, 'LARGE'), { size: 'LARGE', received: 30, issued: 2, returned: 0, on_hand: 28, opening_date: '' });
});

test('stock before any opening count counts every row', () => {
  const rows = [row('receive', 'SMALL', 10, { txn_date: '2026-01-01' }), row('issue', 'SMALL', 12, { txn_date: '2026-02-01' })];
  assert.deepEqual(stockOf(rows, 'SMALL'), { size: 'SMALL', received: 10, issued: 12, returned: 0, on_hand: -2, opening_date: '' });
  assert.equal(plain(U.stock(rows, SIZES)).length, 6);
});

test('notReturned lists a Quit TL holding 2 MEDIUM and skips a Certified one', () => {
  const rows = [row('issue', 'MEDIUM', 2, { tl_enrollment_id: 'TLE-2026-0001' }), row('issue', 'SMALL', 3, { tl_enrollment_id: 'TLE-2026-0002' }),
    row('issue', 'LARGE', 2, { tl_enrollment_id: 'TLE-2026-0003' }), row('return', 'LARGE', 2, { tl_enrollment_id: 'TLE-2026-0003' })];
  const enr = [{ id: 'TLE-2026-0001', status: 'Quit' }, { id: 'TLE-2026-0002', status: 'Certified' }, { id: 'TLE-2026-0003', status: 'Failed' }];
  assert.deepEqual(plain(U.notReturned(rows, enr)), [{ tl_enrollment_id: 'TLE-2026-0001', holding: { MEDIUM: 2 } }]);
});

test('normalizeSize XL is XLARGE', () => {
  assert.deepEqual(plain(U.normalizeSize('xl')), { size: 'XLARGE' });
  assert.deepEqual(plain(U.normalizeSize(' Medium ')), { size: 'MEDIUM' });
  assert.deepEqual(plain(U.normalizeSize('HUGE')), { issue: 'UNKNOWN_SIZE' });
});

test('normalizeSize 2XLARGE is XXLARGE', () => {
  assert.deepEqual(plain(U.normalizeSize('2XLARGE')), { size: 'XXLARGE' });
  assert.deepEqual(plain(U.normalizeSize('XXL')), { size: 'XXLARGE' });
});

test('splitUniform 2XL is 2 XLARGE flagged NO_SPACE', () => {
  assert.deepEqual(plain(R.splitUniform('2XL')), { items: [{ qty: 2, size: 'XLARGE', flag: 'NO_SPACE' }], issues: [] });
  assert.deepEqual(plain(R.splitUniform('2LARGE')).items, [{ qty: 2, size: 'LARGE', flag: 'NO_SPACE' }]);
});

test('splitUniform 2 XL is 2 XLARGE not flagged', () => {
  assert.deepEqual(plain(R.splitUniform('2 XL')), { items: [{ qty: 2, size: 'XLARGE' }], issues: [] });
  assert.deepEqual(plain(R.splitUniform('2 XXL')).items, [{ qty: 2, size: 'XXLARGE' }]);
  assert.deepEqual(plain(R.splitUniform('2 Medium | 1 MEDIUM (DR#700003181)')).items,
    [{ qty: 2, size: 'MEDIUM' }, { qty: 1, size: 'MEDIUM', drNo: '700003181' }]);
});

test('splitUniform (DR#) gives a blank DR number', () => {
  assert.deepEqual(plain(R.splitUniform('1 MEDIUM (DR#)')), { items: [{ qty: 1, size: 'MEDIUM' }], issues: [] });
  assert.deepEqual(plain(R.splitUniform('1 MEDIUM ( DR#700003292)')).items, [{ qty: 1, size: 'MEDIUM', drNo: '700003292' }]);
});

test('splitUniform reads DR numbers with a doubled DR or an RS prefix', () => {
  assert.deepEqual(plain(R.splitUniform('2 MEDIUM (DR#DR700003240)')).items, [{ qty: 2, size: 'MEDIUM', drNo: '700003240' }]);
  assert.deepEqual(plain(R.splitUniform('1 XLARGE (DR#RS# 213047)')).items, [{ qty: 1, size: 'XLARGE', drNo: 'RS213047' }]);
  assert.deepEqual(plain(R.splitUniform('1 SMALL (DR700003534)')).items, [{ qty: 1, size: 'SMALL', drNo: '700003534' }]);
});
