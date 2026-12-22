# Phase 3 Implementation Plan: Uniforms

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track uniform issue, return, delivery and opening counts per Team Leader and per size, import the legacy uniform data without double counting, and compare the TL Uniform Confirmation form with the app.

**Architecture:** Same four layers. A new pure file `UniformRules.gs` holds every count (in force, holding, stock, not returned) and the size normalisation; `UniformService.gs` holds the `tl.uniform.*` and `uniform.*` methods and calls only the repository, the rules and `Platform.gs`; `UniformImportService.gs` adds the `LEGACY_UNIFORM` batch. The client gains `uniform.js` (Uniforms page and the TL record section), inlined by the build.

**Tech Stack:** Apps Script V8, Google Sheets, Node 22 `node:test` over the fake Google services, Playwright 1.56.1 against the dev server.

**Spec:** [specs/2026-12-21-phase-3-uniforms-design.md](../specs/2026-12-21-phase-3-uniforms-design.md)

**Approval:** Leo approved the design choices on 2026-12-22 ("Approve picks": A1, B1, C2). This plan is approved when Leo merges the pull request that carries it and the spec.

## Global Constraints

- All Phase 2 global constraints still hold (only `Repository.gs` calls `SpreadsheetApp`; only `Platform.gs` calls the other Google services and `new Date`; top-level functions start with `EditorGuard.check()`; `page_size` at most 50; `textContent` only; invented names in fixtures).
- Table `uniform_transactions`, prefix `UNF-`, width 6, profile `APP`, `appendOnly: true`, history `A`. Columns exactly as spec section 3: `type`, `tl_enrollment_id`, `item`, `size`, `qty`, `dr_no`, `txn_date`, `user_id`, `remarks`, `source`, `import_row_id`, `supersedes_id`, `correction_reason`.
- `type` enum: `issue`, `return`, `receive`, `void`. `source` enum: `APP`, `LEGACY_IMPORT`, `OPENING_COUNT`.
- Lookup categories `uniform_item` (seed: `TL polo shirt`) and `uniform_size` (seed in this order: `XSMALL`, `SMALL`, `MEDIUM`, `LARGE`, `XLARGE`, `XXLARGE`), all `is_system: true`.
- Audit events: `UNIFORM.ISSUED`, `UNIFORM.RETURNED`, `UNIFORM.RECEIVED`, `UNIFORM.VOIDED`, `IMPORT.UNIFORM.VALIDATED`, `IMPORT.UNIFORM.COMMITTED`.
- `qty` 1 to 20 for `issue` and `return`, 1 to 1000 for `receive`. `txn_date` not after today; for `issue` and `return` not before the enrollment's `entry_date`.
- Every write: one transaction under the lock, one audit row, then `touch()` so cached lists refresh.
- Nothing writes to the legacy copy, the review sheet, MASTER_LOG, the Google Form or its response sheet.
- New `PERMISSIONS` entries go into `tests/unit/permissions-table.test.js` in the same commit; the pull request that adds them gets `merge:leo` (they are not in a Phase 1 or 2 spec).
- Pull requests from updated `main`: **I** = Tasks 1 to 3, **J** = Task 4, **K** = Task 5, **L** = Tasks 6 and 7.

## Review Focus

1. A return larger than what the TL holds in that size is refused with `RETURN_EXCEEDS_HOLDING` and writes nothing. Test in Task 3.
2. Voiding a row twice, or voiding a `void` row, is refused with `ALREADY_VOIDED` / `CANNOT_VOID`; counts drop the voided row exactly once. Test in Task 3.
3. An opening count for MEDIUM resets MEDIUM stock only; other sizes keep their history. Test in Task 2.
4. The uniform import committed, then committed again, writes each cell part once. Test in Task 5.
5. A UNIFORM_LOG row that matches a cell part only adds date, DR number and issuer; it never adds a second issue. A log row with no matching part becomes `UNIFORM_LOG_NOT_IN_CELL`, not an issue. Test in Task 5.

---

### Task 1: Schema, lookups seed, import kind

**Files:** Modify `src/server/Schema.gs`, `src/server/SeedService.gs`; test `tests/unit/schema-p3.test.js`.

**Interfaces:**
- Produces table `uniform_transactions` (Global Constraints); `import_batches.kind` gains `LEGACY_UNIFORM`.
- `seed.run` adds the two lookup categories (skips values that exist, like the other seeds).

- [ ] **Step 1: Failing tests:** `uniform_transactions has the spec columns in order`, `update on uniform_transactions is refused (append only)`, `seed adds TL polo shirt and six sizes once`, `second seed run adds no uniform lookup`, `import_batches accepts LEGACY_UNIFORM`.
- [ ] **Step 2:** `npm test` — FAIL. **Step 3:** implement. **Step 4:** `npm test` — PASS. **Step 5:** commit `feat: uniform_transactions table and uniform lookups`.

### Task 2: Uniform rules (pure)

**Files:** Create `src/server/UniformRules.gs`; modify `src/server/ImportRules.gs`; test `tests/unit/uniformrules.test.js`.

**Interfaces:**
- `UniformRules.inForce(rows) -> rows`: drops `void` rows and every row named in a `void` row's `supersedes_id`.
- `UniformRules.holding(rows, enrollmentId) -> { [size]: number }`: issue minus return, in force, sizes with 0 left out.
- `UniformRules.stock(rows, sizes) -> [{ size, received, issued, returned, on_hand, opening_date }]`: per size, counts rows in force dated on or after that size's latest `OPENING_COUNT` row (`opening_date` blank when none).
- `UniformRules.notReturned(rows, enrollments) -> [{ tl_enrollment_id, holding }]`: enrollments with status `Quit` or `Failed` and a holding above zero.
- `UniformRules.normalizeSize(text) -> { size } | { issue: 'UNKNOWN_SIZE' }`: `XL` to `XLARGE`; `XXL`, `2XLARGE` to `XXLARGE`; case and spaces ignored.
- `ImportRules.splitUniform` uses `normalizeSize`, reads `2XL` / `2LARGE` (no space) as quantity and size with `flag: 'NO_SPACE'`, and keeps `drNo` blank for `(DR#)`.

- [ ] **Step 1: Failing tests:** `void row and its target do not count`, `holding is issued minus returned per size`, `opening count for MEDIUM resets MEDIUM only`, `stock before any opening count counts every row`, `notReturned lists a Quit TL holding 2 MEDIUM and skips a Certified one`, `normalizeSize XL is XLARGE`, `normalizeSize 2XLARGE is XXLARGE`, `splitUniform 2XL is 2 XLARGE flagged NO_SPACE`, `splitUniform 2 XL is 2 XLARGE not flagged`, `splitUniform (DR#) gives a blank DR number`, plus the existing `splitUniform` tests still pass.
- [ ] **Step 2–5:** FAIL, implement, PASS, commit `feat: uniform counting rules and size normalisation`.

### Task 3: Uniform service and permissions

**Files:** Create `src/server/UniformService.gs`; modify `src/server/Api.gs` (add `UniformService.methods()`), `src/server/AuthService.gs`; test `tests/unit/uniform.test.js`, `tests/unit/permissions-table.test.js`; add `tests/helpers/uniform-env.js` (extends `setupTl`, enrolls one TL).

**Interfaces:**
- `tl.uniform.log { id } -> { holding, rows: [{ id, type, item, size, qty, dr_no, txn_date, user_name, remarks, source, voided }] }` (R).
- `tl.uniform.issue` / `tl.uniform.return { id, item, size, qty, txn_date, dr_no?, user_id?, remarks? } -> tl.uniform.log view` (W). Issue returns `warnings: ['DUPLICATE_DR']` when an in-force issue has the same `dr_no` (non-blank), item and size.
- `uniform.receive { item, size, qty, txn_date, dr_no?, opening?: bool, remarks? } -> { stock }` (W); `opening: true` writes `source: OPENING_COUNT`.
- `uniform.void { uniform_id, correction_reason } -> { ok }` (W).
- `tl.history` includes uniform rows of the enrollment (issue, return, void) beside status and record history.
- `uniform.stock {} -> { rows }`, `uniform.notReturned {} -> { rows: [{ tl_enrollment_id, name, store, status, closed_on, holding }] }` (R).
- `PERMISSIONS`: `tl.uniform.log`, `tl.uniform.issue`, `tl.uniform.return`, `uniform.stock`, `uniform.notReturned`, `uniform.receive`: ALL; `uniform.void`: SUPERVISOR, MANAGER, SENIOR, ADMIN.
- Errors (`VALIDATION` with field code): `RETURN_EXCEEDS_HOLDING`, `ALREADY_VOIDED`, `CANNOT_VOID`, `LINK` (item or size not an active lookup value, user not active), `DATE_BEFORE_ENTRY`, `DATE_IN_FUTURE`.

- [ ] **Step 1: Failing tests:** `officer issues 2 MEDIUM and holding shows 2 MEDIUM`, `issue writes UNIFORM.ISSUED audit row`, `same DR item size warns and saves`, `return of 3 when holding 2 is RETURN_EXCEEDS_HOLDING and writes nothing`, `issue dated before entry is DATE_BEFORE_ENTRY`, `issue with an unknown size is LINK`, `receive opening count sets on hand`, `officer void is FORBIDDEN`, `supervisor void drops the row from holding`, `second void is ALREADY_VOIDED`, `void of a void row is CANNOT_VOID`, `notReturned lists a quit TL with uniforms`, `tl.history shows the issue and the void`, `every role against every uniform method` (permissions table).
- [ ] **Step 2–5:** FAIL, implement, PASS, commit `feat: uniform service, methods and permissions`. Pull request **I** with `merge:leo`.

### Task 4: Uniform screens and browser tests

**Files:** Create `src/client/uniform.js`; modify `src/client/tl.js` (Uniforms section on the record), `src/client/api.js`, `tools/dev-env.js` (invented uniform rows), `tools/assemble.js` only if the new file must be listed; test `tests/e2e/uniform.spec.js`.

**Interfaces:**
- TL record: section `Uniforms held: <size counts>` with buttons Issue and Return (hidden for none: all five roles may record) and the transaction list; a Void button per row for Supervisor and up, asking for a reason.
- `A.registerNav({ id: 'uniforms', label: 'Uniforms', roles: null, render })`, three tabs: Stock (table per size; Record delivery form with an "Opening count" checkbox; negative on hand shown with class `neg`), Not returned, Form check (placeholder text "Form check comes in a later update" until Task 6).

- [ ] **Step 1: Failing tests:** `officer issues 2 MEDIUM from the TL record and sees it held`, `return more than held shows the error message`, `supervisor voids a row and the count drops`, `officer sees no Void button`, `delivery with opening count shows on hand`, `not returned lists the quit invented TL`, each at 1280, 768 and 375 with no console errors.
- [ ] **Step 2–5:** `npm run e2e` — FAIL, implement, PASS (CI if the local browser download is blocked), commit `feat: uniform screens`. Pull request **J**.

### Task 5: Legacy uniform import

**Files:** Create `src/server/UniformImportService.gs`; modify `src/server/Api.gs`, `src/server/AuthService.gs`, `src/server/ImportService.gs` (row list, skip and get take a uniform batch), `src/server/ImportReviewService.gs` (UNIFORM_LOG `TL Key`); create `src/client/uniform-import.js` (Admin menu item "Uniform import"); test `tests/unit/import-uniform.test.js`, `tests/unit/permissions-table.test.js`.

**Interfaces:**
- `import.uniforms.validate {} -> { import_id, counts: { parts, ready, not_ready, log_matched, log_not_in_cell }, reconciliation }` (W, Admin). Reads the latest `Committed` `LEGACY_TL` batch's `import_rows` (`raw.uniform_release`, `created_record_id`) and the copy's `UNIFORM_LOG` (`LEGACY_COPY_ID`); one `import_rows` row per cell part (`source_tab: 'MASTER_LOG'`, `legacy_ref: 'MASTER_LOG:<row>:<part>'`) and one per unmatched log row (`source_tab: 'UNIFORM_LOG'`, result `NOT_READY`, issue `UNIFORM_LOG_NOT_IN_CELL`).
- Matching: a log row matches the first unmatched cell part of the same enrollment (log `TL Key` name and entry date against the enrollment's person and `entry_date`), same size and quantity. A match sets `txn_date` (log timestamp date), `dr_no` (when the part has none) and `user_id` (log `Given By` through the officer name mapping). Unmatched part: `txn_date` = entry date, remarks `date estimated`; no issuer found: the Admin, remarks `issuer unknown`. `NO_SPACE` parts are `READY` with a warning (Admin skips a wrong reading); unreadable parts are `NOT_READY` and can only be skipped.
- `import.uniforms.commit { import_id } -> { committed, remaining, reconciliation }` (W, Admin), chunked like `import.commit`; a part already committed (`created_record_id` set) is not written again.
- `import.get`, `import.rows.list`, `import.rows.skip` accept a `LEGACY_UNIFORM` batch id.
- Reconciliation: pieces committed per size + pieces skipped per size = pieces in the cells per size.
- `PERMISSIONS`: `import.uniforms.validate`, `import.uniforms.commit`: ADMIN.

- [ ] **Step 1: Failing tests** on an invented fixture (one cell `2 MEDIUM | 1 MEDIUM (DR#4590)`, one log row 1 MEDIUM DR 4590, one log row with no part, one `2XL` cell): `validate makes one row per cell part`, `matching log row adds date DR and issuer`, `log row with no part is UNIFORM_LOG_NOT_IN_CELL`, `2XL part is READY with the NO_SPACE warning`, `commit writes issue rows with source LEGACY_IMPORT`, `commit twice writes each part once`, `reconciliation per size balances with a skipped part`, `validate before a committed TL import is CONFIG_MISSING`, `nothing is written to the legacy copy`, `non-Admin is FORBIDDEN`.
- [ ] **Step 2–5:** FAIL, implement, PASS, commit `feat: legacy uniform import`. Pull request **K** with `merge:leo`.

### Task 6: Form check

**Files:** Modify `src/server/UniformService.gs`, `src/server/AuthService.gs`, `src/client/uniform.js`; test `tests/unit/uniform-formcheck.test.js`, `tests/unit/permissions-table.test.js`.

**Interfaces:**
- **Step 0 (read only, before code):** read the header row of `TL_UNIFORM_RESULT` in the form's response sheet and write the exact column names into this task's test fixture. Expected from the 2026-12-21 form work: TL name with store (`NAME — STORE`), store answer, number of uniforms, sizes 1 to 4. If the names differ, use the real ones.
- `uniform.formCheck {} -> { rows: [{ form_name, form_store, form_sizes, tl_enrollment_id, app_holding, result: 'Match'|'Different'|'Not in app' }] }` (R, ALL). Reads with `Repository.readExternal(Props UNIFORM_FORM_SHEET_ID, 'TL_UNIFORM_RESULT')`; missing property is `CONFIG_MISSING`. Matches by normalised name through `person_aliases` and the person's open or latest enrollment at that store.
- `PERMISSIONS`: `uniform.formCheck`: ALL.

- [ ] **Step 1: Failing tests:** `same sizes is Match`, `fewer in app is Different`, `unknown name is Not in app`, `missing UNIFORM_FORM_SHEET_ID is CONFIG_MISSING`, `formCheck writes nothing`.
- [ ] **Step 2–5:** FAIL, implement (and the Form check tab), PASS, commit `feat: uniform form check`.

### Task 7: Docs

**Files:** Modify `docs/STATUS.md`, `docs/DATA-MODEL.md` (`void` type, `supersedes_id`, `correction_reason`, `source`), `docs/SETUP.md` (Script Property `UNIFORM_FORM_SHEET_ID`; go-live step: one opening count per size after the shelf count; uniform import after the TL import), `docs/G2-CHECKLIST.md` (uniform reconciliation line).

- [ ] **Step 1:** write the changes. **Step 2:** `npm test` — PASS (build test reads docs links). **Step 3:** commit `docs: uniforms setup, data model and status`. Pull request **L** with Task 6, `merge:leo` (permission entry).
