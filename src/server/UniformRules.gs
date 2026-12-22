// Uniform counts, pure (Phase 3 spec 2026-12-21 sections 3 and 7). No I/O, so Node can test it.
// A row is in force unless a `void` row names it in supersedes_id; `void` rows never count.
const UniformRules = (function () {
  const CLOSED_NOT_RETURNED = ['Quit', 'Failed'];
  const ALIASES = { XS: 'XSMALL', S: 'SMALL', M: 'MEDIUM', L: 'LARGE', XL: 'XLARGE', XXL: 'XXLARGE', '2XL': 'XXLARGE', '2XLARGE': 'XXLARGE' };
  const SIZES = ['XSMALL', 'SMALL', 'MEDIUM', 'LARGE', 'XLARGE', 'XXLARGE'];

  function inForce(rows) {
    const voided = new Set(rows.filter((r) => r.type === 'void' && r.supersedes_id).map((r) => r.supersedes_id));
    return rows.filter((r) => r.type !== 'void' && !voided.has(r.id));
  }

  function holding(rows, enrollmentId) {
    const out = {};
    inForce(rows).forEach((r) => {
      if (r.tl_enrollment_id !== enrollmentId) return;
      if (r.type === 'issue') out[r.size] = (out[r.size] || 0) + Number(r.qty);
      if (r.type === 'return') out[r.size] = (out[r.size] || 0) - Number(r.qty);
    });
    Object.keys(out).forEach((s) => { if (out[s] === 0) delete out[s]; });
    return out;
  }

  // One row per size, in the given order. Counts only rows dated on or after that size's latest opening count.
  function stock(rows, sizes) {
    const live = inForce(rows);
    return sizes.map((size) => {
      const mine = live.filter((r) => r.size === size);
      const opening = mine.filter((r) => r.source === 'OPENING_COUNT').map((r) => r.txn_date).sort().pop() || '';
      const s = { size: size, received: 0, issued: 0, returned: 0, on_hand: 0, opening_date: opening };
      mine.forEach((r) => {
        if (opening && r.txn_date < opening) return;
        if (r.type === 'receive') s.received += Number(r.qty);
        if (r.type === 'issue') s.issued += Number(r.qty);
        if (r.type === 'return') s.returned += Number(r.qty);
      });
      s.on_hand = s.received - s.issued + s.returned;
      return s;
    });
  }

  function notReturned(rows, enrollments) {
    return enrollments.filter((e) => CLOSED_NOT_RETURNED.indexOf(e.status) >= 0)
      .map((e) => ({ tl_enrollment_id: e.id, holding: holding(rows, e.id) }))
      .filter((x) => Object.keys(x.holding).length > 0);
  }

  function normalizeSize(text) {
    const s = String(text === undefined || text === null ? '' : text).toUpperCase().replace(/\s+/g, '');
    if (SIZES.indexOf(s) >= 0) return { size: s };
    if (ALIASES[s]) return { size: ALIASES[s] };
    return { issue: 'UNKNOWN_SIZE' };
  }

  return { inForce: inForce, holding: holding, stock: stock, notReturned: notReturned, normalizeSize: normalizeSize, SIZES: SIZES };
})();
