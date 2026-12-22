'use strict';
// Phase 3, Task 5: the legacy uniform import (spec 2026-12-21 section 7). Invented names only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setupImport, masterRow } = require('../helpers/import-env');

const today = () => '2026-10-20';
const LOG_HEAD = ['Timestamp', 'TL Key', 'Full Name', 'Mother Store', 'Size', 'Quantity', 'DR #', 'Given By', 'Notes'];
const ok = (r) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

// Three committed TLs: JO (2 MEDIUM | 1 MEDIUM (DR#4590)), KAI (2XL), LU (2 SMALL | big shirt). UNIFORM_LOG: JO's 1 MEDIUM
// with DR 4590 given by MARCO, and JO's 1 LARGE that is not in the cell.
function committed(opts = {}) {
  const rows = [
    masterRow({ name: 'JO EXAMPLE', uniform: '2 MEDIUM | 1 MEDIUM (DR#4590)' }),
    masterRow({ name: 'KAI EXAMPLE', uniform: '2XL' }),
    masterRow({ name: 'LU EXAMPLE', uniform: '2 SMALL | big shirt' }),
  ];
  const log = opts.log || [
    ['28/09/2026 10:00:00', 'JO EXAMPLE||TEST STORE ONE||2026-03-01', 'JO EXAMPLE', 'TEST STORE ONE', 'MEDIUM', '1', '4590', 'MARCO', ''],
    ['29/09/2026 11:00:00', 'JO EXAMPLE||TEST STORE ONE||2026-03-01', 'JO EXAMPLE', 'TEST STORE ONE', 'LARGE', '1', '', 'N/A', ''],
  ];
  const env = setupImport({ masterRows: rows, uniformRows: log });
  env.decide({ persons: { 'JO EXAMPLE': 'confirm', 'KAI EXAMPLE': 'confirm', 'LU EXAMPLE': 'confirm' } });
  const v = env.validateOk();
  const batch = () => env.rows('import_batches').find((b) => b.id === v.import_id);
  ok(env.call('import.commit', { import_id: v.import_id, row_version: batch().row_version, backup_date: today() }, env.admin));
  env.uv = () => ok(env.call('import.uniforms.validate', {}, env.admin));
  env.uc = (id) => env.call('import.uniforms.commit', { import_id: id, row_version: env.rows('import_batches').find((b) => b.id === id).row_version }, env.admin);
  env.urows = (id) => env.rows('import_rows').filter((r) => r.import_id === id).map((r) => Object.assign(r, { rawObj: JSON.parse(r.raw), iss: JSON.parse(r.issues) }));
  env.enr = (name) => env.rows('tl_enrollments').find((e) => env.rows('persons').find((p) => p.id === e.person_id).last_name.indexOf(name) >= 0
    || env.rows('persons').find((p) => p.id === e.person_id).first_name.indexOf(name) >= 0);
  return env;
}

test('validate makes one row per cell part', () => {
  const env = committed();
  const d = env.uv();
  const parts = env.urows(d.import_id).filter((r) => r.source_tab === 'MASTER_LOG' && r.rawObj.size);
  assert.equal(parts.length, 4); // JO 2, KAI 1, LU 1
  assert.deepEqual(parts.map((r) => [r.rawObj.size, r.rawObj.qty]).sort(), [['MEDIUM', 1], ['MEDIUM', 2], ['SMALL', 2], ['XLARGE', 2]]);
  assert.equal(d.counts.parts, 4);
  const bad = env.urows(d.import_id).find((r) => r.legacy_ref.indexOf(':x1') > 0);
  assert.equal(bad.result, 'NOT_READY');
  assert.equal(bad.iss.issues[0].code, 'UNREADABLE');
});

test('matching log row adds date DR and issuer', () => {
  const env = committed();
  const d = env.uv();
  const jo = env.urows(d.import_id).filter((r) => r.source_tab === 'MASTER_LOG' && r.rawObj.full_name === 'JO EXAMPLE');
  const one = jo.find((r) => r.rawObj.qty === 1);
  const two = jo.find((r) => r.rawObj.qty === 2);
  const marco = env.rows('users').find((u) => u.display_name === 'Marco Sample');
  assert.deepEqual([one.rawObj.txn_date, one.rawObj.dr_no, one.rawObj.user_id, one.rawObj.remarks], ['2026-09-28', '4590', marco.id, '']);
  assert.deepEqual([two.rawObj.txn_date, two.rawObj.remarks], ['2026-03-01', 'date estimated']);
  assert.equal(d.counts.log_matched, 1);
});

test('log row with no part is UNIFORM_LOG_NOT_IN_CELL', () => {
  const env = committed();
  const d = env.uv();
  const extra = env.urows(d.import_id).filter((r) => r.source_tab === 'UNIFORM_LOG');
  assert.equal(extra.length, 1);
  assert.equal(extra[0].result, 'NOT_READY');
  assert.equal(extra[0].iss.issues[0].code, 'UNIFORM_LOG_NOT_IN_CELL');
  assert.equal(d.counts.log_not_in_cell, 1);
});

test('2XL part is READY with the NO_SPACE warning', () => {
  const env = committed();
  const d = env.uv();
  const kai = env.urows(d.import_id).find((r) => r.rawObj.full_name === 'KAI EXAMPLE');
  assert.equal(kai.result, 'READY');
  assert.equal(kai.iss.warnings[0].code, 'NO_SPACE');
});

test('commit writes issue rows with source LEGACY_IMPORT', () => {
  const env = committed();
  const d = env.uv();
  const c = ok(env.uc(d.import_id));
  assert.equal(c.committed, 4);
  const unf = env.rows('uniform_transactions');
  assert.equal(unf.length, 4);
  assert.ok(unf.every((u) => u.type === 'issue' && u.source === 'LEGACY_IMPORT' && u.item === 'TL polo shirt' && u.import_row_id));
  const holding = env.g('UniformRules').holding(unf, env.urows(d.import_id).find((r) => r.rawObj.full_name === 'JO EXAMPLE').rawObj.tl_enrollment_id);
  assert.deepEqual(env.plain(holding), { MEDIUM: 3 });
  assert.equal(env.rows('audit_log').filter((a) => a.event === 'IMPORT.UNIFORM.COMMITTED').length, 1);
});

test('commit twice writes each part once', () => {
  const env = committed();
  const d = env.uv();
  ok(env.uc(d.import_id));
  const again = ok(env.uc(d.import_id));
  assert.equal(again.committed, 0);
  const d2 = env.uv();
  assert.equal(d2.counts.ready, 0);
  assert.equal(d2.counts.already_committed, 4);
  ok(env.uc(d2.import_id));
  assert.equal(env.rows('uniform_transactions').length, 4);
});

test('reconciliation per size balances with a skipped part', () => {
  const env = committed();
  const d = env.uv();
  const kai = env.urows(d.import_id).find((r) => r.rawObj.full_name === 'KAI EXAMPLE');
  ok(env.call('import.rows.skip', { id: kai.id, row_version: kai.row_version, skip_reason: 'Not sure of the size' }, env.admin));
  for (const r of env.urows(d.import_id).filter((x) => x.result === 'NOT_READY')) {
    ok(env.call('import.rows.skip', { id: r.id, row_version: r.row_version, skip_reason: 'Recorded by hand' }, env.admin));
  }
  const c = ok(env.uc(d.import_id));
  assert.deepEqual(env.plain(c.reconciliation.by_size), {
    MEDIUM: { cell: 3, committed: 3, skipped: 0 }, XLARGE: { cell: 2, committed: 0, skipped: 2 }, SMALL: { cell: 2, committed: 2, skipped: 0 },
  });
  assert.equal(c.reconciliation.reconciled, true);
  const g = ok(env.call('import.get', { import_id: d.import_id }, env.admin));
  assert.equal(g.reconciliation.reconciled, true);
  assert.equal(ok(env.call('import.rows.list', { import_id: d.import_id }, env.admin)).length, 6);
});

test('validate before a committed TL import is CONFIG_MISSING', () => {
  const env = setupImport({ masterRows: [masterRow({ name: 'JO EXAMPLE', uniform: '2 MEDIUM' })] });
  assert.equal(env.call('import.uniforms.validate', {}, env.admin).error.code, 'CONFIG_MISSING');
});

test('nothing is written to the legacy copy', () => {
  const env = committed();
  const before = JSON.stringify(env.legacy.getSheets().map((s) => s.getDataRange().getValues()));
  const d = env.uv();
  ok(env.uc(d.import_id));
  assert.equal(JSON.stringify(env.legacy.getSheets().map((s) => s.getDataRange().getValues())), before);
});

test('non-Admin is FORBIDDEN', () => {
  const env = committed();
  const officer = env.signIn('officer');
  assert.equal(env.call('import.uniforms.validate', {}, officer).error.code, 'FORBIDDEN');
  assert.equal(env.call('import.uniforms.commit', { import_id: 'IMP-0001', row_version: 1 }, officer).error.code, 'FORBIDDEN');
});
