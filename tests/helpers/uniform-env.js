'use strict';
// The Team Leader environment plus one enrolled TL (entry 2026-10-20, "today" in the fake clock) for the uniform tests.
// Invented names only.
const { setupTl } = require('./tl-env');

function setupUniform(opts) {
  const env = setupTl(opts);
  env.tlId = env.enrollOk().enrollment.id;
  env.issue = (over, token) => env.call('tl.uniform.issue', Object.assign(
    { id: env.tlId, item: 'TL polo shirt', size: 'MEDIUM', qty: 2, txn_date: '2026-10-20' }, over || {}), token || env.t.officer);
  env.ret = (over, token) => env.call('tl.uniform.return', Object.assign(
    { id: env.tlId, item: 'TL polo shirt', size: 'MEDIUM', qty: 1, txn_date: '2026-10-20' }, over || {}), token || env.t.officer);
  env.log = (token) => env.call('tl.uniform.log', { id: env.tlId }, token || env.t.officer);
  env.unf = () => env.rows('uniform_transactions');
  return env;
}

module.exports = { setupUniform };
