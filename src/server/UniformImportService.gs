// The legacy uniform import (Phase 3 spec 2026-12-21 section 7). Batch kind LEGACY_UNIFORM, run after the TL import.
// The MASTER_LOG "Uniform Release" cell is the count (choice A1): each part becomes one `issue` row. A UNIFORM_LOG row that
// matches a part (same TL, size and quantity) only gives that part its date, DR number and issuer; a log row with no part is
// NOT_READY (UNIFORM_LOG_NOT_IN_CELL) and is never added. The legacy copy and the review sheet are only read.
const UniformImportService = (function () {
  const KIND = 'LEGACY_UNIFORM';
  const TL_KIND = 'LEGACY_TL';
  const ITEM = 'TL polo shirt';
  const CHUNK_ROWS = 50;
  const CHUNKS_PER_CALL = 4;
  const actorOf = (ctx) => ({ userId: ctx.userId, now: ctx.now });
  const norm = (s) => ImportRules.normalizeName(s);
  const parse = (t) => { try { return t ? JSON.parse(t) : {}; } catch (e) { return {}; } };

  // The committed TL rows: one per enrollment, with the uniform cell kept in raw.
  function committedTlRows(reader) {
    const tlBatches = new Set(reader.all('import_batches').filter((b) => b.kind === TL_KIND).map((b) => b.id));
    const byRef = {};
    reader.all('import_rows').forEach((r) => {
      if (!tlBatches.has(r.import_id) || !r.created_record_id || r.created_record_type !== 'tl_enrollments') return;
      byRef[r.legacy_ref] = r;
    });
    return Object.keys(byRef).map((k) => byRef[k]).sort((a, b) => a.source_row - b.source_row);
  }

  function officerResolver(reader, aliases) {
    const users = reader.all('users').filter((u) => u.is_active);
    const names = users.map((u) => u.display_name);
    return (raw) => {
      const t = String(raw || '').trim();
      if (!t || ImportRules.looksLikeNote(t)) return '';
      const hit = Object.keys(aliases || {}).find((k) => norm(k) === norm(t));
      const name = hit ? aliases[hit] : (function () { const m = ImportRules.matchOfficer(t, names); return m.status === 'exact' ? m.match : ''; })();
      const u = name ? users.find((x) => x.display_name === name) : null;
      return u ? u.id : '';
    };
  }

  // The plan: one item per cell part and one per unmatched log row. Pure apart from the reader.
  function plan(reader, logRows, aliases, committedRefs) {
    const officer = officerResolver(reader, aliases);
    const items = [];
    const partsByKey = {};
    committedTlRows(reader).forEach((r) => {
      const raw = parse(r.raw);
      const e = reader.get('tl_enrollments', r.created_record_id);
      if (!e) return;
      const split = ImportRules.splitUniform(raw.uniform_release);
      const key = norm(raw.full_name) + '|' + e.entry_date;
      split.items.forEach((it, k) => {
        const item = {
          legacy_ref: 'UNIFORM|MASTER_LOG:' + r.source_row + ':' + (k + 1), source_tab: 'MASTER_LOG', source_row: r.source_row,
          full_name: raw.full_name, entry_date: e.entry_date, tl_enrollment_id: e.id, size: it.size, qty: it.qty, dr_no: it.drNo || '',
          txn_date: e.entry_date, user_id: officer(raw.entry_by), remarks: ['date estimated'], issues: [], warnings: [],
        };
        if (it.flag === 'NO_SPACE') item.warnings.push({ code: 'NO_SPACE', message: 'Read "' + raw.uniform_release + '" as ' + it.qty + ' ' + it.size + '. Skip the row if that is wrong.' });
        items.push(item);
        (partsByKey[key] = partsByKey[key] || []).push(item);
      });
      split.issues.forEach((is, k) => items.push({
        legacy_ref: 'UNIFORM|MASTER_LOG:' + r.source_row + ':x' + (k + 1), source_tab: 'MASTER_LOG', source_row: r.source_row, full_name: raw.full_name,
        entry_date: e.entry_date, tl_enrollment_id: e.id, issues: [{ code: is.code, message: 'Part "' + is.part + '" cannot be read. Skip it, and record it in the app by hand if it is real.' }], warnings: [],
      }));
    });
    logRows.forEach((u) => {
      const keyDate = (String(u.key || '').split('||')[2] || '').trim();
      const key = norm(u.name) + '|' + keyDate;
      const size = UniformRules.normalizeSize(u.size).size;
      const qty = /^\d+$/.test(u.qty) ? Number(u.qty) : NaN;
      const part = (partsByKey[key] || []).find((p) => !p.matched && p.size === size && p.qty === qty);
      if (part) {
        part.matched = true;
        const d = ImportRules.parseDate(String(u.ts).split(' ')[0], Clock.today());
        if (d.iso) part.txn_date = d.iso;
        if (!part.dr_no && u.dr) part.dr_no = String(u.dr).replace(/^DR\s*#?/i, '').replace(/[\s#]/g, '').toUpperCase();
        const by = officer(u.by);
        if (by) part.user_id = by;
        part.remarks = part.remarks.filter((x) => x !== 'date estimated');
        part.log_row = u.row;
        return;
      }
      items.push({
        legacy_ref: 'UNIFORM|UNIFORM_LOG:' + u.row, source_tab: 'UNIFORM_LOG', source_row: u.row, full_name: u.name, entry_date: keyDate,
        size: size || u.size, qty: u.qty, issues: [{ code: 'UNIFORM_LOG_NOT_IN_CELL', message: 'This UNIFORM_LOG row has no matching part in the MASTER_LOG cell. It is not added; record it in the app by hand if it is real.' }], warnings: [],
      });
    });
    items.forEach((it) => {
      if (committedRefs.has(it.legacy_ref)) it.result = 'ALREADY_COMMITTED';
      else it.result = it.issues.length ? 'NOT_READY' : 'READY';
    });
    return items;
  }

  function committedRefs(reader) {
    const mine = new Set(reader.all('import_batches').filter((b) => b.kind === KIND).map((b) => b.id));
    return new Set(reader.all('import_rows').filter((r) => mine.has(r.import_id) && r.result === 'COMMITTED').map((r) => r.legacy_ref));
  }

  function inputs() {
    const ids = ImportReviewService.sourceIds();
    const logRows = ImportReviewService.readUniformLog(Repository.readExternal(ids.legacy, 'UNIFORM_LOG', { optional: true }));
    const users = Repository.all('users').filter((u) => u.is_active).map((u) => u.display_name);
    const al = ImportReviewService.readAliases(ids.review, { stores: [], stations: [], users: users });
    return { logRows: logRows, aliases: al.aliases.officer };
  }

  // Pieces per size: in the cells, committed, skipped. Reconciled when every cell piece is committed or skipped.
  function reconcile(rows) {
    const bySize = {};
    let open = 0;
    rows.filter((r) => r.source_tab === 'MASTER_LOG').forEach((r) => {
      const raw = parse(r.raw);
      if (!raw.size) { if (r.result === 'NOT_READY' || r.result === 'READY') open++; return; }
      const s = bySize[raw.size] = bySize[raw.size] || { cell: 0, committed: 0, skipped: 0 };
      s.cell += raw.qty;
      if (r.result === 'COMMITTED' || r.result === 'ALREADY_COMMITTED') s.committed += raw.qty;
      else if (r.result === 'SKIPPED') s.skipped += raw.qty;
      else open++;
    });
    rows.filter((r) => r.source_tab === 'UNIFORM_LOG' && r.result === 'NOT_READY').forEach(() => open++);
    const balanced = Object.keys(bySize).every((k) => bySize[k].cell === bySize[k].committed + bySize[k].skipped);
    return { by_size: bySize, open_rows: open, reconciled: balanced && open === 0 };
  }

  function counts(items) {
    const c = { parts: 0, ready: 0, not_ready: 0, log_matched: 0, log_not_in_cell: 0, already_committed: 0 };
    items.forEach((it) => {
      if (it.source_tab === 'MASTER_LOG' && it.size) c.parts++;
      if (it.result === 'READY') c.ready++;
      if (it.result === 'NOT_READY') c.not_ready++;
      if (it.result === 'ALREADY_COMMITTED') c.already_committed++;
      if (it.log_row) c.log_matched++;
      if (it.issues.some((i) => i.code === 'UNIFORM_LOG_NOT_IN_CELL')) c.log_not_in_cell++;
    });
    return c;
  }

  function validate(ctx) {
    if (!committedTlRows(Repository).length) throw Errors.configMissing('a committed Team Leader import');
    const src = inputs();
    return Repository.transact((uow) => {
      if (!committedTlRows(uow).length) throw Errors.configMissing('a committed Team Leader import');
      const items = plan(uow, src.logRows, src.aliases, committedRefs(uow));
      uow.all('import_batches').filter((b) => b.kind === KIND && b.status === 'Validated').forEach((b) => {
        uow.update('import_batches', b.id, { status: 'Superseded' }, { expectedVersion: b.row_version, actor: actorOf(ctx) });
      });
      const c = counts(items);
      const batch = uow.insert('import_batches', {
        kind: KIND, status: 'Validated', source_row_count: items.length, counts: JSON.stringify(c), started_at: ctx.now, finished_at: Clock.iso(),
      }, actorOf(ctx));
      items.forEach((it) => {
        uow.insert('import_rows', {
          import_id: batch.id, source_tab: it.source_tab, source_row: it.source_row, legacy_ref: it.legacy_ref, result: it.result,
          raw: JSON.stringify({ full_name: it.full_name, entry_date: it.entry_date, tl_enrollment_id: it.tl_enrollment_id || '', size: it.size || '', qty: it.qty,
            dr_no: it.dr_no || '', txn_date: it.txn_date || '', user_id: it.user_id || '', remarks: (it.remarks || []).join('; '), log_row: it.log_row || '' }),
          issues: JSON.stringify({ issues: it.issues, warnings: it.warnings }),
        }, actorOf(ctx));
      });
      AuditService.event(uow, ctx, { event: 'IMPORT.UNIFORM.VALIDATED', entity: 'import_batches', entityId: batch.id, detail: c });
      return { import_id: batch.id, counts: c, reconciliation: reconcile(uow.all('import_rows').filter((r) => r.import_id === batch.id)) };
    });
  }

  function needBatch(reader, id) {
    const b = reader.get('import_batches', id);
    if (!b || b.kind !== KIND) throw Errors.notFound('Import batch not found.');
    return b;
  }

  function commitChunk(ctx, p, first) {
    return Repository.transact((uow) => {
      const a = actorOf(ctx);
      const batch = needBatch(uow, p.import_id);
      if (first) uow.update('import_batches', batch.id, {}, { expectedVersion: p.row_version, actor: a });
      if (batch.status === 'Committed') return { done: 0, remaining: 0, status: 'Committed' };
      if (batch.status !== 'Validated' && batch.status !== 'Committing') {
        throw Errors.validation([{ path: 'import_id', code: 'STATE', message: 'Only the latest validated batch can be committed.' }]);
      }
      const latest = uow.all('import_batches').filter((b) => b.kind === KIND).pop();
      if (latest.id !== batch.id) throw Errors.validation([{ path: 'import_id', code: 'NOT_LATEST', message: 'A newer validation exists. Commit the latest batch.' }]);
      const done = committedRefs(uow);
      const pending = uow.all('import_rows').filter((r) => r.import_id === batch.id && r.result === 'READY').sort((x, y) => (x.legacy_ref < y.legacy_ref ? -1 : 1));
      const take = pending.slice(0, CHUNK_ROWS);
      let n = 0;
      take.forEach((row) => {
        if (done.has(row.legacy_ref)) {
          uow.update('import_rows', row.id, { result: 'ALREADY_COMMITTED' }, { expectedVersion: row.row_version, actor: a });
          return;
        }
        const raw = parse(row.raw);
        const values = { type: 'issue', tl_enrollment_id: raw.tl_enrollment_id, item: ITEM, size: raw.size, qty: raw.qty, dr_no: raw.dr_no, txn_date: raw.txn_date,
          user_id: raw.user_id || ctx.userId, remarks: [raw.remarks, raw.user_id ? '' : 'issuer unknown'].filter(Boolean).join('; '), source: 'LEGACY_IMPORT', import_row_id: row.id };
        const unf = uow.append('uniform_transactions', values, a);
        uow.update('import_rows', row.id, { result: 'COMMITTED', created_record_type: 'uniform_transactions', created_record_id: unf.id }, { expectedVersion: row.row_version, actor: a });
        n++;
      });
      const remaining = pending.length - take.length;
      const status = remaining > 0 ? 'Committing' : 'Committed';
      const patch = { status: status };
      if (status === 'Committed') patch.finished_at = Clock.iso();
      uow.update('import_batches', batch.id, patch, { expectedVersion: batch.row_version, actor: a });
      AuditService.event(uow, ctx, { event: 'IMPORT.UNIFORM.COMMITTED', entity: 'import_batches', entityId: batch.id, detail: { committed: n, remaining: remaining, status: status } });
      return { done: n, remaining: remaining, status: status };
    });
  }

  function commit(ctx, p) {
    let total = 0;
    let last = null;
    for (let i = 0; i < CHUNKS_PER_CALL; i++) {
      last = commitChunk(ctx, p, i === 0);
      total += last.done;
      if (last.remaining === 0) break;
    }
    const b = Repository.get('import_batches', p.import_id);
    const rows = Repository.all('import_rows').filter((r) => r.import_id === p.import_id);
    return { committed: total, remaining: rows.filter((r) => r.result === 'READY').length, status: b.status, row_version: b.row_version, reconciliation: reconcile(rows) };
  }

  // import.get for a LEGACY_UNIFORM batch.
  function view(b) {
    const rows = Repository.all('import_rows').filter((r) => r.import_id === b.id);
    const byResult = { READY: 0, NOT_READY: 0, SKIPPED: 0, COMMITTED: 0, ALREADY_COMMITTED: 0 };
    rows.forEach((r) => { byResult[r.result] = (byResult[r.result] || 0) + 1; });
    return { batch: { id: b.id, kind: b.kind, status: b.status, row_version: b.row_version, source_row_count: b.source_row_count }, counts: { by_result: byResult }, reconciliation: reconcile(rows) };
  }

  function methods() {
    return {
      'import.uniforms.validate': { kind: 'W', params: {}, handler: validate },
      'import.uniforms.commit': {
        kind: 'W', params: { import_id: { type: 'text', required: true, max: 40 }, row_version: { type: 'int', required: true } }, handler: commit,
      },
    };
  }

  return { methods: methods, view: view, plan: plan, reconcile: reconcile, KIND: KIND };
})();
