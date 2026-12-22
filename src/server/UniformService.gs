// Uniform tracking (Phase 3 spec 2026-12-21 sections 3 to 6): issue, return, delivery, opening count, void, stock and the
// list of uniforms not returned. Every write is one transaction under the script lock with one audit row. Counts are
// computed by UniformRules from the rows in force; nothing is typed. A wrong row is cancelled by a `void` row.
const UniformService = (function () {
  const TABLE = 'uniform_transactions';
  const actorOf = (ctx) => ({ userId: ctx.userId, now: ctx.now });
  const bad = (path, code, message) => Errors.validation([{ path: path, code: code, message: message }]);
  const tidy = (s) => String(s === undefined || s === null ? '' : s).trim();

  function sizes(reader) {
    return reader.all('lookups').filter((l) => l.category === 'uniform_size' && l.is_active)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)).map((l) => l.value);
  }

  function checkLookup(uow, category, value, field) {
    if (!uow.all('lookups').some((l) => l.category === category && l.is_active && l.value === value)) {
      throw bad(field, 'LINK', 'Not an active value of this list.');
    }
  }

  function checkUser(uow, id) {
    const u = uow.get('users', id);
    if (!u || !u.is_active) throw bad('user_id', 'LINK', 'Not an active user.');
  }

  function checkDate(date, today, entryDate) {
    if (date > today) throw bad('txn_date', 'DATE_IN_FUTURE', 'The date cannot be after today.');
    if (entryDate && date < entryDate) throw bad('txn_date', 'DATE_BEFORE_ENTRY', 'The date cannot be before the entry date.');
  }

  function audit(uow, ctx, event, row) {
    AuditService.event(uow, ctx, { event: event, entity: TABLE, entityId: row.id,
      detail: { type: row.type, tl_enrollment_id: row.tl_enrollment_id || '', size: row.size, qty: row.qty, supersedes_id: row.supersedes_id || '' } });
  }

  // The read model of one enrollment's uniforms (tl.uniform.log).
  function logView(id) {
    const rows = Repository.all(TABLE).filter((r) => r.tl_enrollment_id === id);
    const voided = new Set(rows.filter((r) => r.type === 'void').map((r) => r.supersedes_id));
    const names = {};
    const uname = (uid) => { if (!(uid in names)) { const u = Repository.get('users', uid); names[uid] = u ? u.display_name : ''; } return names[uid]; };
    return {
      holding: UniformRules.holding(rows, id),
      rows: rows.filter((r) => r.type !== 'void')
        .sort((a, b) => (a.txn_date < b.txn_date ? 1 : a.txn_date > b.txn_date ? -1 : (a.id < b.id ? 1 : -1)))
        .map((r) => ({ id: r.id, type: r.type, item: r.item, size: r.size, qty: r.qty, dr_no: r.dr_no, txn_date: r.txn_date,
          user_name: uname(r.user_id), remarks: r.remarks, source: r.source, voided: voided.has(r.id) })),
    };
  }

  function needEnrollment(reader, id) {
    const e = reader.get('tl_enrollments', id);
    if (!e) throw Errors.notFound();
    return e;
  }

  function log(ctx, p) {
    needEnrollment(Repository, p.id);
    return logView(p.id);
  }

  function move(type, event) {
    return function (ctx, p) {
      const warnings = [];
      Repository.transact((uow) => {
        const e = needEnrollment(uow, p.id);
        checkLookup(uow, 'uniform_item', p.item, 'item');
        checkLookup(uow, 'uniform_size', p.size, 'size');
        const userId = p.user_id || ctx.userId;
        checkUser(uow, userId);
        checkDate(p.txn_date, Clock.today(), e.entry_date);
        const all = uow.all(TABLE);
        if (type === 'return') {
          const held = UniformRules.holding(all, e.id)[p.size] || 0;
          if (p.qty > held) throw bad('qty', 'RETURN_EXCEEDS_HOLDING', 'The Team Leader holds only ' + held + ' of this size.');
        }
        const dr = tidy(p.dr_no);
        if (type === 'issue' && dr !== '' && UniformRules.inForce(all).some((r) => r.type === 'issue' && r.dr_no === dr && r.item === p.item && r.size === p.size)) {
          warnings.push('DUPLICATE_DR');
        }
        const row = uow.append(TABLE, { type: type, tl_enrollment_id: e.id, item: p.item, size: p.size, qty: p.qty, dr_no: dr,
          txn_date: p.txn_date, user_id: userId, remarks: tidy(p.remarks), source: 'APP' }, actorOf(ctx));
        audit(uow, ctx, event, row);
      });
      return Object.assign(logView(p.id), { warnings: warnings });
    };
  }

  function stockView() { return { rows: UniformRules.stock(Repository.all(TABLE), sizes(Repository)) }; }

  function receive(ctx, p) {
    Repository.transact((uow) => {
      checkLookup(uow, 'uniform_item', p.item, 'item');
      checkLookup(uow, 'uniform_size', p.size, 'size');
      checkDate(p.txn_date, Clock.today(), '');
      const row = uow.append(TABLE, { type: 'receive', tl_enrollment_id: '', item: p.item, size: p.size, qty: p.qty, dr_no: tidy(p.dr_no),
        txn_date: p.txn_date, user_id: ctx.userId, remarks: tidy(p.remarks), source: p.opening ? 'OPENING_COUNT' : 'APP' }, actorOf(ctx));
      audit(uow, ctx, 'UNIFORM.RECEIVED', row);
    });
    return stockView();
  }

  function voidRow(ctx, p) {
    Repository.transact((uow) => {
      const target = uow.get(TABLE, p.uniform_id);
      if (!target) throw Errors.notFound();
      if (target.type === 'void') throw bad('uniform_id', 'CANNOT_VOID', 'A cancelling row cannot be cancelled.');
      const all = uow.all(TABLE);
      if (all.some((r) => r.type === 'void' && r.supersedes_id === target.id)) throw bad('uniform_id', 'ALREADY_VOIDED', 'This row is already cancelled.');
      if (target.type === 'issue') {
        const after = UniformRules.holding(all.filter((r) => r.id !== target.id), target.tl_enrollment_id)[target.size] || 0;
        if (after < 0) throw bad('uniform_id', 'RETURN_EXCEEDS_HOLDING', 'Cancel the later return first.');
      }
      const row = uow.append(TABLE, { type: 'void', tl_enrollment_id: target.tl_enrollment_id, item: target.item, size: target.size, qty: target.qty,
        txn_date: Clock.today(), user_id: ctx.userId, source: 'APP', supersedes_id: target.id, correction_reason: tidy(p.correction_reason) }, actorOf(ctx));
      audit(uow, ctx, 'UNIFORM.VOIDED', row);
    });
    return { ok: true };
  }

  function notReturned() {
    const enr = Repository.all('tl_enrollments');
    const byId = new Map(enr.map((e) => [e.id, e]));
    const rows = UniformRules.notReturned(Repository.all(TABLE), enr).map((x) => {
      const e = byId.get(x.tl_enrollment_id);
      const person = Repository.get('persons', e.person_id);
      const store = e.mother_location_id ? Repository.get('locations', e.mother_location_id) : null;
      return { tl_enrollment_id: e.id, name: person ? PersonService.displayName(person) : '', store: store ? store.name : '',
        status: e.status, closed_on: e.status === 'Quit' ? (e.quit_date || '') : '', holding: x.holding };
    });
    rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { rows: rows };
  }

  // ---- form check (spec section 8): the TL Uniform Confirmation answers beside the app, read only -------------------
  const FORM_TAB = 'TL_UNIFORM_RESULT';
  const FORM_COLS = { name: 'TEAM LEADER', recordStore: 'STORE SA RECORD', fixedStore: 'TAMANG STORE', sizes: ['SIZE 1', 'SIZE 2', 'SIZE 3', 'SIZE 4'] };

  function formCheck() {
    const id = Props.get('UNIFORM_FORM_SHEET_ID');
    if (!id) throw Errors.configMissing('UNIFORM_FORM_SHEET_ID');
    const values = Repository.readExternal(id, FORM_TAB) || [];
    if (!values.length) return { rows: [] };
    const head = values[0].map((h) => String(h).trim().toUpperCase());
    const col = (name) => head.indexOf(name);
    const cell = (r, i) => (i >= 0 && r[i] !== undefined && r[i] !== null ? String(r[i]).trim() : '');
    const norm = (s) => ImportRules.normalizeName(s);
    // Every person by every name they are known by: the display name and the NAME aliases.
    const byName = {};
    const add = (n, pid) => { const k = norm(n); if (k) (byName[k] = byName[k] || new Set()).add(pid); };
    Repository.all('persons').forEach((p) => add(PersonService.displayName(p), p.id));
    Repository.all('person_aliases').forEach((a) => { if (a.alias_type === 'NAME') add(a.value, a.person_id); });
    const enr = Repository.all('tl_enrollments');
    const stores = {};
    Repository.all('locations').forEach((l) => { stores[l.id] = l.name; });
    const all = Repository.all(TABLE);
    const rows = values.slice(1).filter((r) => cell(r, col(FORM_COLS.name)) !== '').map((r) => {
      const formName = cell(r, col(FORM_COLS.name));
      const formStore = cell(r, col(FORM_COLS.fixedStore)) || cell(r, col(FORM_COLS.recordStore));
      const formSizes = {};
      FORM_COLS.sizes.forEach((s) => {
        const sz = UniformRules.normalizeSize(cell(r, col(s)));
        if (sz.size) formSizes[sz.size] = (formSizes[sz.size] || 0) + 1;
      });
      const persons = byName[norm(formName)] ? Array.from(byName[norm(formName)]) : [];
      const mine = enr.filter((e) => persons.indexOf(e.person_id) >= 0)
        .sort((a, b) => (a.entry_date < b.entry_date ? 1 : -1));
      const e = mine.find((x) => norm(stores[x.mother_location_id]) === norm(formStore)) || mine[0];
      if (!e) return { form_name: formName, form_store: formStore, form_sizes: formSizes, tl_enrollment_id: '', app_holding: {}, result: 'Not in app' };
      const holding = UniformRules.holding(all, e.id);
      const same = JSON.stringify(Object.keys(holding).sort().map((k) => [k, holding[k]])) === JSON.stringify(Object.keys(formSizes).sort().map((k) => [k, formSizes[k]]));
      return { form_name: formName, form_store: formStore, form_sizes: formSizes, tl_enrollment_id: e.id, app_holding: holding, result: same ? 'Match' : 'Different' };
    });
    return { rows: rows };
  }

  // Uniform rows of one enrollment for TL History (tl.history).
  function historyItems(id) {
    return Repository.all(TABLE).filter((r) => r.tl_enrollment_id === id).map((r) => ({
      id: r.id, kind: 'UNIFORM', at: r.created_at, by: r.created_by, type: r.type, item: r.item, size: r.size, qty: r.qty,
      dr_no: r.dr_no, txn_date: r.txn_date, supersedes_id: r.supersedes_id, correction_reason: r.correction_reason,
    }));
  }

  const ID = { id: { type: 'text', required: true, max: 40 } };
  const MOVE = Object.assign({
    item: { type: 'text', required: true, max: 100 }, size: { type: 'text', required: true, max: 100 },
    qty: { type: 'int', required: true, min: 1, max: 20 }, txn_date: { type: 'date', required: true },
    dr_no: { type: 'text', max: 50 }, user_id: { type: 'text', max: 40 }, remarks: { type: 'text', max: 500 },
  }, ID);

  function methods() {
    return {
      'tl.uniform.log': { kind: 'R', params: ID, handler: log },
      'tl.uniform.issue': { kind: 'W', params: MOVE, handler: move('issue', 'UNIFORM.ISSUED') },
      'tl.uniform.return': { kind: 'W', params: MOVE, handler: move('return', 'UNIFORM.RETURNED') },
      'uniform.receive': {
        kind: 'W',
        params: {
          item: { type: 'text', required: true, max: 100 }, size: { type: 'text', required: true, max: 100 },
          qty: { type: 'int', required: true, min: 1, max: 1000 }, txn_date: { type: 'date', required: true },
          dr_no: { type: 'text', max: 50 }, opening: { type: 'bool' }, remarks: { type: 'text', max: 500 },
        },
        handler: receive,
      },
      'uniform.void': {
        kind: 'W',
        params: { uniform_id: { type: 'text', required: true, max: 40 }, correction_reason: { type: 'text', required: true, max: 500 } },
        handler: voidRow,
      },
      'uniform.stock': { kind: 'R', params: {}, handler: stockView },
      'uniform.notReturned': { kind: 'R', params: {}, handler: notReturned },
      'uniform.formCheck': { kind: 'R', params: {}, handler: formCheck },
    };
  }

  return { methods: methods, historyItems: historyItems, sizes: sizes };
})();
