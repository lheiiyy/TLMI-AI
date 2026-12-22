'use strict';
// Phase 3, Task 6: the form check (spec 2026-12-21 section 8). The header is the real TL_UNIFORM_RESULT header, read on
// 2026-12-22 from a copy of the legacy sheet (read only). Names are invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setupUniform } = require('../helpers/uniform-env');
const { fillTab } = require('../helpers/sheets');

const HEAD = ['Timestamp', 'Team Leader', 'Store sa record', 'Tama ba ang store?', 'Tamang store', 'Number of uniforms', 'Size 1', 'Size 2', 'Size 3', 'Size 4'];
const FORM_ID = 'form-response-sheet-id';
const ok = (r) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

function withForm(rows) {
  const env = setupUniform();
  const ss = env.google.addSpreadsheet(FORM_ID, 'form responses');
  fillTab(ss, 'TL_UNIFORM_RESULT', [HEAD].concat(rows));
  env.g('Props').set('UNIFORM_FORM_SHEET_ID', FORM_ID);
  env.form = ss;
  env.name = env.rows('persons')[0];
  env.fullName = (env.name.first_name + ' ' + env.name.last_name).toUpperCase();
  return env;
}
const check = (env) => ok(env.call('uniform.formCheck', {}, env.t.officer)).rows;

test('same sizes is Match', () => {
  const env = withForm([]);
  fillTab(env.form, 'TL_UNIFORM_RESULT', [HEAD, ['21/12/2026 13:04:35', env.fullName, 'TEST STORE ONE', 'TAMA', '', '2', 'MEDIUM', 'MEDIUM']]);
  ok(env.issue({ size: 'MEDIUM', qty: 2 }));
  const r = check(env)[0];
  assert.deepEqual([r.result, r.tl_enrollment_id], ['Match', env.tlId]);
  assert.deepEqual(env.plain(r.form_sizes), { MEDIUM: 2 });
  assert.deepEqual(env.plain(r.app_holding), { MEDIUM: 2 });
});

test('fewer in app is Different', () => {
  const env = withForm([]);
  fillTab(env.form, 'TL_UNIFORM_RESULT', [HEAD, ['21/12/2026 13:04:35', env.fullName, 'TEST STORE ONE', 'TAMA', '', '3', 'XL', 'XLARGE', 'LARGE']]);
  ok(env.issue({ size: 'XLARGE', qty: 2 }));
  const r = check(env)[0];
  assert.equal(r.result, 'Different');
  assert.deepEqual(env.plain(r.form_sizes), { XLARGE: 2, LARGE: 1 });
});

test('unknown name is Not in app', () => {
  const env = withForm([['21/12/2026 13:04:35', 'NOBODY INVENTED', 'TEST STORE ONE', 'TAMA', '', '1', 'SMALL']]);
  const r = check(env)[0];
  assert.deepEqual([r.result, r.form_name, r.tl_enrollment_id], ['Not in app', 'NOBODY INVENTED', '']);
});

test('the corrected store is used when the TL says the record is wrong', () => {
  const env = withForm([]);
  fillTab(env.form, 'TL_UNIFORM_RESULT', [HEAD, ['21/12/2026 13:04:35', env.fullName, 'OLD STORE', 'MALI', 'TEST STORE ONE', '1', 'SMALL']]);
  assert.equal(check(env)[0].form_store, 'TEST STORE ONE');
});

test('missing UNIFORM_FORM_SHEET_ID is CONFIG_MISSING', () => {
  const env = setupUniform();
  assert.equal(env.call('uniform.formCheck', {}, env.t.officer).error.code, 'CONFIG_MISSING');
});

test('formCheck writes nothing', () => {
  const env = withForm([]);
  fillTab(env.form, 'TL_UNIFORM_RESULT', [HEAD, ['21/12/2026 13:04:35', env.fullName, 'TEST STORE ONE', 'TAMA', '', '2', 'MEDIUM', 'MEDIUM']]);
  const before = env.snapshot ? env.snapshot() : JSON.stringify(env.rows('uniform_transactions'));
  const formBefore = JSON.stringify(env.form.getSheets().map((s) => s.getDataRange().getValues()));
  check(env);
  assert.equal(JSON.stringify(env.form.getSheets().map((s) => s.getDataRange().getValues())), formBefore);
  assert.equal(env.snapshot ? env.snapshot() : JSON.stringify(env.rows('uniform_transactions')), before);
});
