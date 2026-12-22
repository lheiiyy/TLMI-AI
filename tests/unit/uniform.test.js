'use strict';
// Phase 3, Task 3: the uniform service. Spec 2026-12-21 sections 3, 5 and 6.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setupUniform } = require('../helpers/uniform-env');

const ok = (r) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const codeOf = (r) => (r.ok ? 'OK' : (r.error.fields && r.error.fields[0] ? r.error.fields[0].code : r.error.code));

test('officer issues 2 MEDIUM and holding shows 2 MEDIUM', () => {
  const env = setupUniform();
  const d = ok(env.issue());
  assert.deepEqual(env.plain(d.holding), { MEDIUM: 2 });
  assert.equal(d.rows.length, 1);
  const r = env.unf()[0];
  assert.deepEqual([r.id, r.type, r.tl_enrollment_id, r.size, r.qty, r.source, r.user_id],
    ['UNF-000001', 'issue', env.tlId, 'MEDIUM', 2, 'APP', env.users.officer.id]);
});

test('issue writes UNIFORM.ISSUED audit row', () => {
  const env = setupUniform();
  ok(env.issue());
  const a = env.rows('audit_log').filter((x) => x.event === 'UNIFORM.ISSUED');
  assert.equal(a.length, 1);
  assert.equal(a[0].entity_id, 'UNF-000001');
});

test('same DR item size warns and saves', () => {
  const env = setupUniform();
  assert.deepEqual(env.plain(ok(env.issue({ dr_no: '4590' })).warnings || []), []);
  const d = ok(env.issue({ dr_no: '4590', qty: 1 }));
  assert.deepEqual(env.plain(d.warnings), ['DUPLICATE_DR']);
  assert.equal(env.unf().length, 2);
});

test('return of 3 when holding 2 is RETURN_EXCEEDS_HOLDING and writes nothing', () => {
  const env = setupUniform();
  ok(env.issue());
  const before = env.unf().length;
  const r = env.ret({ qty: 3 });
  assert.equal(codeOf(r), 'RETURN_EXCEEDS_HOLDING');
  assert.equal(env.unf().length, before);
  assert.deepEqual(env.plain(ok(env.ret({ qty: 2 })).holding), {});
});

test('issue dated before entry is DATE_BEFORE_ENTRY', () => {
  const env = setupUniform();
  assert.equal(codeOf(env.issue({ txn_date: '2026-10-19' })), 'DATE_BEFORE_ENTRY');
  assert.equal(codeOf(env.issue({ txn_date: '2026-10-21' })), 'DATE_IN_FUTURE');
});

test('issue with an unknown size is LINK', () => {
  const env = setupUniform();
  assert.equal(codeOf(env.issue({ size: 'HUGE' })), 'LINK');
  assert.equal(codeOf(env.issue({ item: 'Cap' })), 'LINK');
  assert.equal(codeOf(env.issue({ user_id: 'USR-9999' })), 'LINK');
  assert.equal(env.call('tl.uniform.issue', { id: 'TLE-2026-9999', item: 'TL polo shirt', size: 'MEDIUM', qty: 1, txn_date: '2026-10-20' }, env.t.officer).error.code, 'NOT_FOUND');
});

test('receive opening count sets on hand', () => {
  const env = setupUniform();
  ok(env.call('uniform.receive', { item: 'TL polo shirt', size: 'MEDIUM', qty: 20, txn_date: '2026-10-01' }, env.t.officer));
  ok(env.issue());
  ok(env.call('uniform.receive', { item: 'TL polo shirt', size: 'MEDIUM', qty: 15, txn_date: '2026-10-20', opening: true }, env.t.officer));
  const s = ok(env.call('uniform.stock', {}, env.t.officer)).rows.find((x) => x.size === 'MEDIUM');
  assert.deepEqual(env.plain(s), { size: 'MEDIUM', received: 15, issued: 2, returned: 0, on_hand: 13, opening_date: '2026-10-20' });
  assert.equal(env.unf().filter((x) => x.source === 'OPENING_COUNT').length, 1);
  assert.equal(env.rows('audit_log').filter((x) => x.event === 'UNIFORM.RECEIVED').length, 2);
});

test('officer void is FORBIDDEN', () => {
  const env = setupUniform();
  ok(env.issue());
  assert.equal(env.call('uniform.void', { uniform_id: 'UNF-000001', correction_reason: 'typo' }, env.t.officer).error.code, 'FORBIDDEN');
});

test('supervisor void drops the row from holding', () => {
  const env = setupUniform();
  ok(env.issue());
  ok(env.issue({ size: 'LARGE', qty: 1 }));
  ok(env.call('uniform.void', { uniform_id: 'UNF-000002', correction_reason: 'wrong size' }, env.t.supervisor));
  assert.deepEqual(env.plain(ok(env.log()).holding), { MEDIUM: 2 });
  const v = env.unf().find((x) => x.type === 'void');
  assert.deepEqual([v.supersedes_id, v.correction_reason, v.tl_enrollment_id, v.size, v.qty], ['UNF-000002', 'wrong size', env.tlId, 'LARGE', 1]);
  assert.equal(env.rows('audit_log').filter((x) => x.event === 'UNIFORM.VOIDED').length, 1);
  assert.equal(ok(env.log()).rows.find((x) => x.id === 'UNF-000002').voided, true);
});

test('second void is ALREADY_VOIDED', () => {
  const env = setupUniform();
  ok(env.issue());
  ok(env.call('uniform.void', { uniform_id: 'UNF-000001', correction_reason: 'x' }, env.t.supervisor));
  assert.equal(codeOf(env.call('uniform.void', { uniform_id: 'UNF-000001', correction_reason: 'x' }, env.t.supervisor)), 'ALREADY_VOIDED');
});

test('void of a void row is CANNOT_VOID', () => {
  const env = setupUniform();
  ok(env.issue());
  ok(env.call('uniform.void', { uniform_id: 'UNF-000001', correction_reason: 'x' }, env.t.supervisor));
  assert.equal(codeOf(env.call('uniform.void', { uniform_id: 'UNF-000002', correction_reason: 'x' }, env.t.supervisor)), 'CANNOT_VOID');
});

test('void of a return that would leave a negative holding is refused', () => {
  const env = setupUniform();
  ok(env.issue());
  ok(env.ret({ qty: 2 }));
  // Voiding the issue now would leave -2 held, so it is refused until the return is voided first.
  assert.equal(codeOf(env.call('uniform.void', { uniform_id: 'UNF-000001', correction_reason: 'x' }, env.t.supervisor)), 'RETURN_EXCEEDS_HOLDING');
  ok(env.call('uniform.void', { uniform_id: 'UNF-000002', correction_reason: 'x' }, env.t.supervisor));
  ok(env.call('uniform.void', { uniform_id: 'UNF-000001', correction_reason: 'x' }, env.t.supervisor));
});

test('notReturned lists a quit TL with uniforms', () => {
  const env = setupUniform();
  ok(env.issue());
  ok(env.act('tl.quit', env.tlId, { quit_date: '2026-10-20', quit_reason_lookup_id: env.quitReasonId }));
  const rows = ok(env.call('uniform.notReturned', {}, env.t.officer)).rows;
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].tl_enrollment_id, rows[0].status, rows[0].store], [env.tlId, 'Quit', 'TEST STORE ONE']);
  assert.deepEqual(env.plain(rows[0].holding), { MEDIUM: 2 });
  assert.ok(rows[0].name);
});

test('tl.history shows the issue and the void', () => {
  const env = setupUniform();
  ok(env.issue());
  ok(env.call('uniform.void', { uniform_id: 'UNF-000001', correction_reason: 'x' }, env.t.supervisor));
  const items = ok(env.call('tl.history', { id: env.tlId }, env.t.officer)).filter((i) => i.kind === 'UNIFORM');
  assert.deepEqual(items.map((i) => i.type).sort(), ['issue', 'void']);
});

test('every role against every uniform method matches the permission table', () => {
  const env = setupUniform();
  const table = env.plain(env.g('AuthService').PERMISSIONS);
  const methods = Object.keys(table).filter((m) => m.startsWith('tl.uniform.') || m.startsWith('uniform.'));
  assert.equal(methods.length, 7);
  const ROLE = { 'Training Officer': 'officer', 'Training Supervisor': 'supervisor', 'Training Manager': 'manager', 'Senior Training Manager': 'senior', Admin: 'admin' };
  for (const m of methods) {
    for (const [roleName, key] of Object.entries(ROLE)) {
      const res = env.call(m, { id: 'X-1', uniform_id: 'X-1' }, env.t[key]);
      if (table[m].includes(roleName)) assert.notEqual(res.error && res.error.code, 'FORBIDDEN', m + ' ' + key);
      else assert.equal(res.error.code, 'FORBIDDEN', m + ' ' + key);
    }
  }
  assert.deepEqual(table['uniform.void'].slice().sort(), ['Admin', 'Senior Training Manager', 'Training Manager', 'Training Supervisor']);
});
