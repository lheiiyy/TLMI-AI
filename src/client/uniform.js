// Uniform screens (Phase 3 spec 2026-12-21 section 4): the Uniforms section of a Team Leader record and the Uniforms page
// (stock, not returned, form check). They call only Api. Counts are the server's values; the browser computes none of them. Text from
// the server goes into the page with textContent (through App.h). The Void button shows for Supervisor and up, but the
// server checks the role on every call.
(function () {
  'use strict';

  const A = window.App;
  const { h, clear, tpl, slot, setMessage, errText, grid, fetchAll, ROLE } = A;
  const TYPE_LABEL = { issue: 'Issue', return: 'Return', receive: 'Delivery' };
  const canVoid = () => [ROLE.supervisor, ROLE.manager, ROLE.senior, ROLE.admin].indexOf(A.user().role) >= 0;

  async function lists() {
    const lookups = await fetchAll('lookups.list');
    const pick = (cat) => lookups.filter((l) => l.is_active && l.category === cat)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)).map((l) => ({ value: l.value, label: l.label || l.value }));
    return { items: pick('uniform_item'), sizes: pick('uniform_size') };
  }

  function holdingText(holding, sizes) {
    const order = sizes.map((s) => s.value);
    const keys = Object.keys(holding || {}).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return keys.length ? keys.map((k) => holding[k] + ' ' + k).join(', ') : 'None';
  }

  function field(f) {
    let el;
    if (f.type === 'select') {
      el = h('select', { name: f.name, required: !!f.required }, f.options.map((o) => h('option', { value: o.value }, o.label)));
    } else if (f.type === 'checkbox') {
      el = h('input', { name: f.name, type: 'checkbox' });
      return h('label', { class: 'field check', 'data-field': f.name }, el, h('span', {}, f.label));
    } else {
      el = h('input', { name: f.name, type: f.type || 'text', required: !!f.required, maxlength: f.max || false, min: f.min || false, max: f.maxValue || false, autocomplete: 'off' });
      if (f.value !== undefined) el.value = String(f.value);
    }
    return h('label', { class: 'field', 'data-field': f.name }, h('span', {}, f.label + (f.required ? '' : ' (optional)')), el);
  }

  function read(form, fields) {
    const out = {};
    fields.forEach((f) => {
      const el = form.querySelector('[name="' + f.name + '"]');
      if (!el) return;
      if (f.type === 'checkbox') { if (el.checked) out[f.name] = true; return; }
      const v = el.value.trim();
      if (v === '') return;
      out[f.name] = f.type === 'number' ? Number(v) : v;
    });
    return out;
  }

  function markErrors(form, e) {
    if (!(e && e.code === 'VALIDATION' && e.fields)) return;
    e.fields.forEach((fe) => {
      const wrap = form.querySelector('[data-field="' + fe.path + '"]');
      if (wrap) { wrap.classList.add('has-error'); wrap.appendChild(h('div', { class: 'error-text' }, fe.message)); }
    });
  }

  // One small form: fields in, one call, the server's message on refusal.
  function openForm(target, cfg) {
    const form = h('form', { class: 'panel wide', novalidate: true, 'aria-label': cfg.title, 'data-form': cfg.method });
    form.appendChild(h('h3', {}, cfg.title));
    const note = h('div', { 'data-slot': 'form-message', role: 'alert' });
    form.appendChild(note);
    form.appendChild(h('div', { class: 'form-grid' }, cfg.fields.map(field)));
    const save = h('button', { type: 'submit' }, cfg.submit);
    form.appendChild(h('div', { class: 'actions' }, save, h('button', { type: 'button', class: 'secondary', onclick: () => clear(target) }, 'Cancel')));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      form.querySelectorAll('.has-error').forEach((x) => x.classList.remove('has-error'));
      form.querySelectorAll('.error-text').forEach((x) => x.remove());
      setMessage(note, 'error', '');
      save.disabled = true;
      try {
        const out = await Api.call(cfg.method, Object.assign(read(form, cfg.fields), cfg.extra || {}));
        clear(target);
        cfg.done(out);
      } catch (e) {
        save.disabled = false;
        markErrors(form, e);
        setMessage(note, 'error', errText(e));
      }
    });
    clear(target);
    target.appendChild(form);
    const first = form.querySelector('input, select');
    (first || save).focus();
  }

  const moveFields = (L, today) => [
    { name: 'item', label: 'Item', type: 'select', required: true, options: L.items },
    { name: 'size', label: 'Size', type: 'select', required: true, options: L.sizes },
    { name: 'qty', label: 'Quantity', type: 'number', required: true, min: '1', maxValue: '20', value: 1 },
    { name: 'txn_date', label: 'Date', type: 'date', required: true, value: today },
    { name: 'dr_no', label: 'DR number', max: 50 },
    { name: 'remarks', label: 'Remarks', max: 500 },
  ];

  // The default date is the server's date (meta.server_date), so a form never starts on a day the server calls the future.
  let serverDate = '';
  const isoToday = () => serverDate || new Date().toISOString().slice(0, 10);
  const remember = (env) => { if (env && env.meta && env.meta.server_date) serverDate = env.meta.server_date; return env.data; };

  // ---------- the Uniforms section of a Team Leader record (called by tl.js) ----------
  async function drawSection(box, enrollmentId) {
    clear(box);
    box.appendChild(h('h2', {}, 'Uniforms'));
    const msg = h('div', { 'data-slot': 'uniform-message', role: 'status' });
    box.appendChild(msg);
    let L;
    let data;
    try {
      [L, data] = await Promise.all([lists(), Api.callFull('tl.uniform.log', { id: enrollmentId }).then(remember)]);
    } catch (e) { setMessage(msg, 'error', errText(e)); return; }
    const held = h('p', { 'data-slot': 'uniform-held' });
    const formBox = h('div', { 'data-slot': 'uniform-form' });
    const tableBox = h('div', { 'data-slot': 'uniform-rows' });

    function render(okText, warnings) {
      held.textContent = 'Uniforms held: ' + holdingText(data.holding, L.sizes);
      clear(tableBox);
      tableBox.appendChild(grid([
        { label: 'Date', key: 'txn_date' },
        { label: 'Type', value: (r) => h('span', { class: r.voided ? 'voided' : '' }, (TYPE_LABEL[r.type] || r.type) + (r.voided ? ' (cancelled)' : '')) },
        { label: 'Size', key: 'size' },
        { label: 'Quantity', value: (r) => String(r.qty) },
        { label: 'DR number', key: 'dr_no' },
        { label: 'By', key: 'user_name' },
        { label: 'Remarks', key: 'remarks' },
        { label: 'Action', value: (r) => (canVoid() && !r.voided
          ? h('button', { type: 'button', class: 'secondary small', 'data-action': 'uniform.void', 'data-row': r.id, onclick: () => voidForm(r) }, 'Void') : '') },
      ], data.rows, 'No uniform recorded yet.'));
      const warn = (warnings || []).indexOf('DUPLICATE_DR') >= 0 ? ' The same DR number, item and size was used before.' : '';
      if (okText) setMessage(msg, warn ? 'warn' : 'ok', okText + warn);
    }

    const after = (text) => (out) => { data = out; render(text, out.warnings); };

    function moveForm(kind) {
      openForm(formBox, {
        method: 'tl.uniform.' + kind, title: kind === 'issue' ? 'Issue uniforms' : 'Return uniforms', submit: kind === 'issue' ? 'Issue' : 'Return',
        fields: moveFields(L, isoToday()), extra: { id: enrollmentId }, done: after(kind === 'issue' ? 'Uniforms issued.' : 'Return recorded.'),
      });
    }

    function voidForm(r) {
      openForm(formBox, {
        method: 'uniform.void', title: 'Cancel this row: ' + (TYPE_LABEL[r.type] || r.type) + ' ' + r.qty + ' ' + r.size + ' on ' + r.txn_date, submit: 'Cancel the row',
        fields: [{ name: 'correction_reason', label: 'Reason', required: true, max: 500 }], extra: { uniform_id: r.id },
        done: async () => {
          try { data = await Api.call('tl.uniform.log', { id: enrollmentId }); render('Row cancelled.'); } catch (e) { setMessage(msg, 'error', errText(e)); }
        },
      });
    }

    box.appendChild(held);
    box.appendChild(h('div', { class: 'actions' },
      h('button', { type: 'button', 'data-action': 'uniform.issue', onclick: () => moveForm('issue') }, 'Issue'),
      h('button', { type: 'button', class: 'secondary', 'data-action': 'uniform.return', onclick: () => moveForm('return') }, 'Return')));
    box.appendChild(formBox);
    box.appendChild(tableBox);
    render();
  }

  // ---------- the Uniforms page ----------
  async function renderPage(main) {
    const v = tpl('view-uniforms');
    main.appendChild(v);
    const msg = slot(v, 'message');
    const L = await lists();

    v.querySelectorAll('[data-utab]').forEach((b) => b.addEventListener('click', () => {
      const which = b.getAttribute('data-utab');
      v.querySelectorAll('[data-utab]').forEach((x) => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
      v.querySelectorAll('[data-upane]').forEach((p) => { p.hidden = p.getAttribute('data-upane') !== which; });
      if (which === 'not-returned') loadNotReturned();
      if (which === 'form-check') loadFormCheck();
    }));

    function drawStock(rows) {
      const box = slot(v, 'stock');
      clear(box);
      box.appendChild(h('h2', {}, 'Stock on hand'));
      box.appendChild(grid([
        { label: 'Size', key: 'size' },
        { label: 'Received', value: (r) => String(r.received) },
        { label: 'Issued', value: (r) => String(r.issued) },
        { label: 'Returned', value: (r) => String(r.returned) },
        { label: 'On hand', value: (r) => h('span', { class: r.on_hand < 0 ? 'neg' : '', 'data-size': r.size }, String(r.on_hand)) },
        { label: 'Counted from', value: (r) => r.opening_date || 'All records' },
      ], rows, 'No sizes are set up.'));
    }

    async function loadStock() {
      try { drawStock(remember(await Api.callFull('uniform.stock', {})).rows); } catch (e) { setMessage(msg, 'error', errText(e)); }
    }

    async function loadNotReturned() {
      const box = slot(v, 'not-returned');
      clear(box);
      box.appendChild(h('h2', {}, 'Uniforms not returned'));
      try {
        const rows = (await Api.call('uniform.notReturned', {})).rows;
        box.appendChild(grid([
          { label: 'Team Leader', key: 'name' }, { label: 'Store', key: 'store' }, { label: 'Status', key: 'status' },
          { label: 'Closed on', key: 'closed_on' }, { label: 'Uniforms held', value: (r) => holdingText(r.holding, L.sizes) },
        ], rows, 'Every Team Leader who quit or failed has returned their uniforms.'));
      } catch (e) { setMessage(msg, 'error', errText(e)); }
    }

    // The TL Uniform Confirmation answers beside the app (read only). An officer fixes a difference on the TL record.
    async function loadFormCheck() {
      const box = slot(v, 'form-check');
      clear(box);
      box.appendChild(h('h2', {}, 'Form check'));
      box.appendChild(h('p', { class: 'count' }, 'Answers from the TL Uniform Confirmation form beside what the app records. Nothing here changes the form or the app.'));
      const note = h('div', { role: 'status', 'data-slot': 'form-check-message' });
      box.appendChild(note);
      try {
        const rows = (await Api.call('uniform.formCheck', {})).rows;
        box.appendChild(grid([
          { label: 'Team Leader', key: 'form_name' }, { label: 'Store', key: 'form_store' },
          { label: 'Form says', value: (r) => holdingText(r.form_sizes, L.sizes) },
          { label: 'App records', value: (r) => (r.tl_enrollment_id ? holdingText(r.app_holding, L.sizes) : '') },
          { label: 'Result', value: (r) => h('span', { class: r.result === 'Match' ? '' : 'neg', 'data-result': r.result }, r.result) },
        ], rows, 'No answers yet.'));
      } catch (e) { setMessage(note, 'error', errText(e)); }
    }

    slot(v, 'receive').addEventListener('click', () => openForm(slot(v, 'receive-form'), {
      method: 'uniform.receive', title: 'Record a delivery or a shelf count', submit: 'Save',
      fields: [
        { name: 'item', label: 'Item', type: 'select', required: true, options: L.items },
        { name: 'size', label: 'Size', type: 'select', required: true, options: L.sizes },
        { name: 'qty', label: 'Quantity', type: 'number', required: true, min: '1', maxValue: '1000', value: 1 },
        { name: 'txn_date', label: 'Date', type: 'date', required: true, value: isoToday() },
        { name: 'dr_no', label: 'Delivery reference', max: 50 },
        { name: 'opening', label: 'Opening count (shelf count: stock for this size counts from this date)', type: 'checkbox' },
        { name: 'remarks', label: 'Remarks', max: 500 },
      ],
      done: (out) => { drawStock(out.rows); setMessage(msg, 'ok', 'Saved.'); },
    }));

    await loadStock();
  }

  A.uniformSection = drawSection;
  A.registerNav({ id: 'uniforms', label: 'Uniforms', roles: null, render: renderPage }, 'tl');
})();
