// The legacy uniform import screen (Admin only; Phase 3 spec 2026-12-21 section 7): check, pieces per size, rows with
// skip, and commit. It runs after the Team Leader import is committed. Server text goes in with textContent only (App.h).
(function (root) {
  'use strict';
  const A = root.App;
  const { h, clear, setMessage, errText, grid } = A;
  const WORDS = {
    UNIFORM_LOG_NOT_IN_CELL: 'A UNIFORM_LOG row with no matching part in the MASTER_LOG cell',
    UNREADABLE: 'A part of the cell cannot be read',
    UNKNOWN_SIZE: 'The size is not a known size',
    BAD_QUANTITY: 'The quantity is not a number from 1 up',
    NO_SPACE: 'Quantity and size were written together (for example 2XL); check the reading',
  };
  const RESULT = { READY: 'Ready', NOT_READY: 'Not ready', SKIPPED: 'Skipped', COMMITTED: 'Committed', ALREADY_COMMITTED: 'Already committed' };

  async function render(main) {
    const v = h('section', { class: 'section', 'data-view': 'uniform-import' },
      h('header', {}, h('h1', {}, 'Uniform import')),
      h('p', {}, 'Brings the legacy uniform cells into the app after the Team Leader import is committed. The MASTER_LOG cell is the count; UNIFORM_LOG only adds dates, DR numbers and who gave them. Check first: the check imports nothing.'));
    main.appendChild(v);
    const msg = h('div', { role: 'status', 'data-slot': 'message' });
    const facts = h('div', { 'data-slot': 'facts' });
    const rowsBox = h('div', { 'data-slot': 'rows' });
    const skipBox = h('div', { 'data-slot': 'skip-form' });
    const commitBtn = h('button', { type: 'button', 'data-slot': 'commit', hidden: true }, 'Commit the ready rows');
    let batch = null;

    async function load(id) {
      const data = await Api.call('import.get', { import_id: id });
      batch = data.batch;
      clear(facts);
      const rec = data.reconciliation;
      facts.append(
        h('dl', { class: 'kv' },
          h('dt', {}, 'Batch'), h('dd', {}, batch.id), h('dt', {}, 'Status'), h('dd', {}, batch.status),
          h('dt', {}, 'Rows needing action'), h('dd', {}, String(rec.open_rows)),
          h('dt', {}, 'Reconciled'), h('dd', { 'data-slot': 'reconciled' }, rec.reconciled ? 'Yes' : 'Not yet')),
        grid([{ label: 'Size', key: 'size' }, { label: 'In the cells', key: 'cell' }, { label: 'Committed', key: 'committed' }, { label: 'Skipped', key: 'skipped' }],
          Object.keys(rec.by_size).map((s) => Object.assign({ size: s }, rec.by_size[s])), 'No uniform parts.'));
      commitBtn.hidden = !(batch.status === 'Validated' || batch.status === 'Committing');
      const list = await A.fetchAll('import.rows.list', { import_id: batch.id });
      clear(rowsBox);
      rowsBox.appendChild(grid([
        { label: 'Source', value: (r) => r.legacy_ref.replace('UNIFORM|', '') },
        { label: 'Name', key: 'full_name' },
        { label: 'Result', value: (r) => RESULT[r.result] || r.result },
        { label: 'Problems and notes', value: (r) => h('div', {}, r.issues.concat(r.warnings || []).map((i) => h('div', {}, WORDS[i.code] || i.code)), r.skip_reason ? h('div', {}, 'Skipped: ' + r.skip_reason) : null) },
        { actions: (r) => ((r.result === 'READY' || r.result === 'NOT_READY') && batch.status === 'Validated'
          ? h('button', { type: 'button', class: 'secondary', 'data-skip': r.legacy_ref, onclick: () => skip(r) }, 'Skip') : null) },
      ], list, 'No rows.'));
    }

    function skip(r) {
      clear(skipBox);
      const reason = h('textarea', { name: 'skip_reason', rows: '2', maxlength: '500', 'aria-label': 'Reason for skipping' });
      const note = h('div', { role: 'status' });
      skipBox.appendChild(h('form', {
        class: 'panel',
        onsubmit: async (ev) => {
          ev.preventDefault();
          try {
            await Api.call('import.rows.skip', { id: r.id, row_version: r.row_version, skip_reason: reason.value });
            clear(skipBox);
            await load(batch.id);
          } catch (e) { setMessage(note, 'error', errText(e)); }
        },
      }, h('h3', {}, 'Skip ' + r.legacy_ref.replace('UNIFORM|', '')), h('label', {}, 'Reason', reason), note,
      h('div', { class: 'toolbar' }, h('button', { type: 'submit' }, 'Skip this row'), h('button', { type: 'button', class: 'secondary', onclick: () => clear(skipBox) }, 'Cancel'))));
      reason.focus();
    }

    const check = h('button', { type: 'button', 'data-slot': 'validate' }, 'Check the uniform cells');
    check.addEventListener('click', async () => {
      check.disabled = true;
      try {
        const res = await Api.call('import.uniforms.validate');
        setMessage(msg, 'ok', 'The check is done. ' + res.counts.ready + ' rows are ready, ' + res.counts.not_ready + ' need action. Nothing was imported yet.');
        await load(res.import_id);
      } catch (e) { setMessage(msg, 'error', errText(e)); } finally { check.disabled = false; }
    });
    commitBtn.addEventListener('click', async () => {
      commitBtn.disabled = true;
      try {
        const res = await Api.call('import.uniforms.commit', { import_id: batch.id, row_version: batch.row_version });
        setMessage(msg, 'ok', res.committed + ' rows committed.' + (res.remaining > 0 ? ' ' + res.remaining + ' rows remain. Press Commit again.' : ''));
        await load(batch.id);
      } catch (e) { setMessage(msg, 'error', errText(e)); } finally { commitBtn.disabled = false; }
    });
    v.append(h('div', { class: 'toolbar' }, check, commitBtn), msg, facts, rowsBox, skipBox);
  }

  A.registerNav({ id: 'uniform-import', label: 'Uniform import', roles: [A.ROLE.admin], render: render });
})(window);
