'use strict';
// Phase 3, Task 1: the uniform_transactions table, the uniform lookups and the LEGACY_UNIFORM import kind.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setupApi } = require('../helpers/env');
const { setupDb } = require('../helpers/db');
const { fillTab } = require('../helpers/sheets');
const F = require('../fixtures/legacy-copy');

const COLS = ['type', 'tl_enrollment_id', 'item', 'size', 'qty', 'dr_no', 'txn_date', 'user_id', 'remarks', 'source',
  'import_row_id', 'supersedes_id', 'correction_reason'];

function seeded() {
  const env = setupApi();
  const ss = env.google.addSpreadsheet(F.LEGACY_ID, 'legacy copy');
  fillTab(ss, 'SETTINGS', F.SETTINGS);
  fillTab(ss, 'SEED_OFFICERS', F.SEED_OFFICERS);
  env.g('Props').set('LEGACY_COPY_ID', F.LEGACY_ID);
  env.admin = env.signIn('admin');
  env.rows = (t) => env.plain(env.g('Repository').all(t));
  return env;
}

test('uniform_transactions has the spec columns in order', () => {
  const env = setupDb({ tables: false });
  const S = env.g('Schema');
  const def = S.table('uniform_transactions');
  assert.deepEqual([def.idPrefix, def.idWidth, def.profile, def.appendOnly], ['UNF-', 6, 'APP', true]);
  const cols = env.plain(S.columns('uniform_transactions'));
  assert.equal(cols[0], 'id');
  assert.deepEqual(cols.slice(1, 1 + COLS.length), COLS);
  assert.deepEqual(env.plain(def.fields.type.enum), ['issue', 'return', 'receive', 'void']);
  assert.deepEqual(env.plain(def.fields.source.enum), ['APP', 'LEGACY_IMPORT', 'OPENING_COUNT']);
});

test('update on uniform_transactions is refused (append only)', () => {
  const env = setupDb();
  const R = env.g('Repository');
  const row = R.transact((uow) => uow.append('uniform_transactions', {
    type: 'receive', item: 'TL polo shirt', size: 'MEDIUM', qty: 10, txn_date: '2026-10-20', user_id: 'USR-0001', source: 'APP',
  }, env.actor));
  assert.equal(row.id, 'UNF-000001');
  assert.throws(() => R.transact((uow) => uow.update('uniform_transactions', row.id, { qty: 5 }, { expectedVersion: 1, actor: env.actor })),
    /append-only/);
});

test('seed adds TL polo shirt and six sizes once', () => {
  const env = seeded();
  assert.equal(env.call('seed.run', {}, env.admin).ok, true);
  const lk = env.rows('lookups');
  assert.deepEqual(lk.filter((l) => l.category === 'uniform_item').map((l) => l.value), ['TL polo shirt']);
  assert.deepEqual(lk.filter((l) => l.category === 'uniform_size').map((l) => l.value),
    ['XSMALL', 'SMALL', 'MEDIUM', 'LARGE', 'XLARGE', 'XXLARGE']);
  assert.ok(lk.filter((l) => l.category.indexOf('uniform_') === 0).every((l) => l.is_system === true));
});

test('second seed run adds no uniform lookup', () => {
  const env = seeded();
  env.call('seed.run', {}, env.admin);
  const before = env.rows('lookups').length;
  assert.equal(env.call('seed.run', {}, env.admin).ok, true);
  assert.equal(env.rows('lookups').length, before);
});

test('import_batches accepts LEGACY_UNIFORM', () => {
  const env = setupDb({ tables: false });
  assert.ok(env.g('Schema').table('import_batches').fields.kind.enum.includes('LEGACY_UNIFORM'));
});
