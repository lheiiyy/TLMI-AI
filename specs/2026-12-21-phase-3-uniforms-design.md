# Phase 3: Uniforms (design draft)

Status: **choices approved by Leo on 2026-12-22** ("Approve picks": A1, B1, C2). App code starts once Leo merges the pull request that carries this design and its build plan ([plans/2026-12-22-phase-3-uniforms-build-plan.md](../plans/2026-12-22-phase-3-uniforms-build-plan.md)).

Module M4 in [docs/PLAN.md](../docs/PLAN.md). Rules: RULE-108 and DECISIONS item 11 (one row per transaction; a repeated DR number, item and size warns, it does not block). Table name and ID prefix are fixed by CLAUDE.md: `uniform_transactions`, `UNF-` (TDMS ENT-063), API name `tl.uniform.log`.

## 1. Why

Uniform data is spread over five places today, and none of them agree:

| Source | What it holds | Problem |
| --- | --- | --- |
| MASTER_LOG column I "Uniform Release" | Every uniform a TL got, as text: `2 MEDIUM \| 1 MEDIUM (DR#700003181)` | No dates. Several values in one cell. Spellings vary (`2XL`, `2 XXL`, `2LARGE`, `1 XL`, `(DR#)` with no number) |
| UNIFORM_LOG | One row per issue since 28 Sep 2026, with date, DR number and issuer | Not a separate record: most rows are already counted in the MASTER_LOG cell. Some rows were typed later with issuer `N/A`. Some disagree with the cell (log says 1 SMALL, cell says 2 SMALL) |
| UNIFORMS tab | Beginning stock and six deliveries by size (1,070 pieces), issued count by size, a DR number list per store | Kept by hand; its own variance column shows -23 |
| UNIFORM_INVENTORY | Header only | Empty |
| TL Uniform Confirmation form | Each TL confirms their store, how many uniforms they hold (1 to 4) and each size; about 100 responses, results in `TL_UNIFORM_RESULT` | Separate from the app; only some TLs have answered |

Goal: one place that answers three questions without hand counting:

1. How many uniforms, of what size, does each TL hold?
2. How many pieces of each size are left in stock?
3. Which TLs who quit or failed still have uniforms that were not returned?

## 2. Goals, non-goals, anti-goals

- **Goals:** record issue, return and delivery as dated rows with the user who made them; compute stock on hand and each TL's holdings; list uniforms not returned; bring in the legacy uniform data through the existing import review; compare the form's answers with the app.
- **Non-goals:** purchasing and supplier orders; appointment letter status (also Phase 3 in the old plan, but a separate slice); changing the live Google Form or its script.
- **Anti-goals:** a count that someone types instead of computes; a legacy uniform counted twice (cell and log); any write to MASTER_LOG, the legacy copy, the form or its response sheet.

## 3. Table `uniform_transactions` (`UNF-`, profile APP)

One row per transaction. Append-only like `assessments`: no row is ever edited; a wrong row is cancelled by a `void` row (section 5.4). Column names follow docs/DATA-MODEL.md (`type`, `item`, `size`, `qty`, `dr_no`, `txn_date`, `user_id`).

| Column | Type | Rule |
| --- | --- | --- |
| `id` | `UNF-000001` | Filled by the code |
| `type` | enum | `issue`, `return`, `receive`, `void` (`void` is a TLMI addition) |
| `tl_enrollment_id` | ref `tl_enrollments` | Required for `issue` and `return`; blank for `receive`; copied from the voided row for `void` |
| `item` | text, value of an active lookup in category `uniform_item` | Required. Seeded with one item: `TL polo shirt` |
| `size` | text, value of an active lookup in category `uniform_size` | Required. Seeded: XSMALL, SMALL, MEDIUM, LARGE, XLARGE, XXLARGE |
| `qty` | integer | Required: 1 to 20 for `issue` and `return`, 1 to 1000 for `receive` (a delivery or a shelf count); copied from the voided row for `void` |
| `dr_no` | text, 50 | Optional. DR number for `issue`; delivery reference for `receive` |
| `txn_date` | date | Required; not in the future; for `issue`/`return` not before the entry date |
| `user_id` | ref `users` | Who gave or received the uniforms. Defaults to the signed-in user |
| `remarks` | text, 500 | Optional |
| `source` | enum | `APP`, `LEGACY_IMPORT`, `OPENING_COUNT` |
| `import_row_id` | ref `import_rows` | Set for imported rows |
| `supersedes_id` | ref `uniform_transactions` | Set only on a `void` row: the row it cancels |
| `correction_reason` | text, 500 | Required on a `void` row |
| standard columns | | `created_at`, `created_by`, `updated_at`, `updated_by`, `is_active`, `row_version` |

Computed, never stored:

- **In force:** a row is in force unless a `void` row names it in `supersedes_id`. `void` rows themselves never count.
- **TL holding** = issued minus returned, per size, for one enrollment, rows in force only.
- **Stock on hand** = received minus issued plus returned, per size, rows in force only, counting only rows dated on or after that size's latest opening count (a `receive` row with `source = OPENING_COUNT`; choice C2). Before any opening count, every row counts.
- **Not returned** = enrollments in Quit or Failed with a holding above zero.

## 4. Screens

1. **TL record page, new Uniforms section** (all five roles can view; Training Officer and up can record):
   ```
   Uniforms held: 2 MEDIUM, 1 LARGE              [Issue] [Return]
   2026-04-21  Issue   2 MEDIUM  DR 4590  by LEO
   2026-10-19  Issue   1 LARGE            by ALEX
   ```
   Issue and Return open a small form: item, size, quantity, DR number, date, given by, remarks.
2. **Uniforms page** (new menu item, Training Officer and up), three tabs:
   - **Stock:** one row per size: received, issued, returned, on hand. Button **Record delivery** (receive form).
   - **Not returned:** Quit and Failed TLs who still hold uniforms, with store, sizes and close date.
   - **Form check:** the TL Uniform Confirmation answers beside the app's holding for the same TL, with `Match`, `Different` or `Not in app`. Read only (choice B below).
3. **Admin, Uniform import** (new Admin menu item): check, pieces per size, rows with Skip, and commit, after the TL import is committed.

## 5. Rules

1. An issue or return needs an open or closed enrollment; any status may receive an issue or make a return.
2. A return cannot exceed the TL's holding for that size.
3. A repeated DR number + item + size on `issue` shows a warning and still saves (RULE-108).
4. **Void:** a Training Supervisor or higher (or Admin) can cancel a row with a required reason. This writes a `void` row with `supersedes_id`; the cancelled row stays and is left out of every count. A row can be voided once; a `void` row cannot be voided. Audit event `UNIFORM.VOIDED`.
5. Stock may go below zero; it shows red instead of blocking, because deliveries are sometimes recorded late.
6. Every write writes `audit_log` (`UNIFORM.ISSUED`, `UNIFORM.RETURNED`, `UNIFORM.RECEIVED`) and shows in TL History.

## 6. API and permissions

| Method | Roles | Note |
| --- | --- | --- |
| `tl.uniform.log` | all five roles | Transactions and holding for one enrollment |
| `tl.uniform.issue`, `tl.uniform.return` | all five roles | Same as other TL writes (plan section 3) |
| `uniform.stock`, `uniform.notReturned` | all five roles | Read only |
| `uniform.receive` | all five roles | Record a delivery or opening count |
| `uniform.void` | Supervisor, Manager, Senior Manager, Admin | Section 5.4 |
| `uniform.formCheck` | all five roles | Reads the form result tab |
| `import.uniforms.validate`, `import.uniforms.commit` | Admin | Section 7 |

These new entries in the permission table are a halt path, so the build pull request gets `merge:leo`.

## 7. Legacy import

Runs after the TL import, so each row can link to a `tl_enrollments` record. It is a new batch kind `LEGACY_UNIFORM`: it reads the uniform cell kept in the committed `LEGACY_TL` import rows (`raw.uniform_release`, linked to the enrollment by `created_record_id`) and the UNIFORM_LOG tab of the legacy copy. Validate, the row list, skip and commit work like the TL import (chunked, each source part committed once).

1. **Source of truth: the MASTER_LOG cell** (choice A below). Each part of the cell becomes one `issue` row (`source = LEGACY_IMPORT`). Sizes are normalised: `XL` to XLARGE; `XXL` and `2XLARGE` to XXLARGE. A part with no space between the quantity and the size (`2XL`, `2LARGE`) is read as quantity and size (2 XLARGE, 2 LARGE) and stays ready with the note `NO_SPACE`; Admin skips it if the reading is wrong. `(DR#)` with no number keeps a blank DR number.
2. **UNIFORM_LOG only adds detail.** A log row that matches a cell part (same TL, size and quantity) gives that part its date, DR number and issuer. A log row with no matching part is a not-ready import row `UNIFORM_LOG_NOT_IN_CELL`: Admin skips it, and records it in the app by hand if it is a real issue. It is never added on top of the cell. A cell part that cannot be read is handled the same way.
3. **Dates:** a part with no log match is dated with the entry date and marked `date estimated` in remarks.
4. **Issuer:** from the log or MASTER_LOG `ENTRY BY` through the officer name mapping; if none, the Admin who runs the import, with remarks `issuer unknown`.
5. Reconciliation: pieces imported per size must equal the pieces in the cells, less rows Admin skipped.

## 8. Form confirmations

The form and its script stay as they are. The app reads the `TL_UNIFORM_RESULT` tab of the form's response sheet, whose ID goes in a new Script Property `UNIFORM_FORM_SHEET_ID`. It matches each answer to a TL by name and store through the person name mapping. It writes nothing to the response sheet. When a TL's answer differs from the app, an officer decides: record an issue or return in the app, or leave it.

## 9. Choices for Leo

**A. Legacy uniform import source** (decided: 1)

1. MASTER_LOG cell is the count; UNIFORM_LOG only adds dates and DR numbers; mismatches go to review. No double counting.
2. Import both as separate rows. Simple, but most log rows would be counted twice.
3. Import nothing old; each TL starts from the form answer. Loses the DR history.

**B. Form confirmations** (decided: 1)

1. Read only "Form check" tab; officers fix differences by hand. No new table.
2. Save each answer as a record in a new TLMI-only table. Keeps it after the form closes, but adds a table TDMS does not have.

**C. Starting stock** (decided: 2)

1. Import the beginning stock and six deliveries from the UNIFORMS tab (1,070 pieces). On hand then depends on the legacy issue counts, which do not match the hand count.
2. On go-live day an officer counts the shelf and records one opening count per size. Stock counts from that day. Legacy issues stay as TL history only.

**Also approved with the picks:** one item, `TL polo shirt`, with room for more in the list; sizes XSMALL to XXLARGE; any officer can record a delivery; voids need Supervisor or higher.

## 10. Build order (after approval)

1. Schema, lookups seed, repository and rules, with unit tests first.
2. Issue, return, void and the TL record section, with Playwright tests.
3. Uniforms page: stock, delivery, not returned.
4. Legacy uniform import.
5. Form check.

Each slice is a pull request with tests; nothing is pasted into TLMI TEST until Leo says so.
