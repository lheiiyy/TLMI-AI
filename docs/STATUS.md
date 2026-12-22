# STATUS

**Phase:** 2, Team Leader workflow (Phase 1 gate G1 checks are Leo's, on TEST). Gate G0 is passed.
**Last updated:** 2026-12-21

## Done

- Phase 1 pull requests A to D merged (#4 to #7, last merge `ec4753a`): data layer, API, master data, settings, users, seed, import review, setup, screens, deploy tool, CI.
- Phase 2 spec, plan and working agreement merged (#9 `b4fbf88`); automation prompts (#10 `45ae807`); STATUS (#8 `78ab694`); #18 `d632749`.
- Phase 2 pull request E merged (#20 `31ebec0`): Employee ID and password sign-in. Spec §4 amendment merged (#21 `ea9b15b`).
- Phase 2 pull request F merged (#24 `513a6fd`): Team Leader tables, rules, `tl.*` and `persons.*` methods.
- PR #39 (docs: standalone app) merged on Leo's word, merge commit `79e9202`; branch `claude/standalone-stopgap` left for Leo to delete.
- Docs pull request #25 merged (`39a7072`): the hourly Code task.
- Phase 2 pull request G merged (#30 `5e0f136`): Team Leader screens, `App.registerNav`, invented records in the dev environment, browser tests. Its two open questions were decided by the Reviewer on #30: no deadline preview (the deadline is shown after saving), and the signed-in user is the one certifying officer.
- Phase 2 pull request H merged (#33 `8e13842`; issue #31, plan Tasks 15 to 18): proposed name parts and decision words in the import review; `import.validate`, `import.get`, `import.rows.list`, `import.rows.skip`, `import.commit` (Admin only) with chunked, idempotent commit and reconciliation; the Legacy import screen; [docs/G2-CHECKLIST.md](G2-CHECKLIST.md); the rehearsal and LIVE steps in [docs/SETUP.md](SETUP.md) section 9. A certification grade with no DATE CERTIFIED is not imported and gives the warning `CERT_GRADE_NO_DATE` (spec §10.5, Reviewer's decision on #33).
- Issue #36 in review: `tools/deploy.js` starts `npm` and `clasp` through a shell on Windows and reports a command that could not start (pull request `fix/deploy-windows-shell`, `merge:leo`).

- Docs pull request #39 merged (`79e9202`): TLMI-AI stands alone, separate from TDMS.
- TEST setup (2026-12-21): the built files of `79e9202` were copied into the TLMI TEST project through the Apps Script editor (Leo's choice, no clasp). `setup`, `initSecrets` and `measureHash` ran on TEST. measureHash: 1,000 iterations 438 ms, 10,000 iterations 5,309 ms, so `Hasher.DEFAULT_ITERATIONS` is 4000 (this change). Next on TEST: copy the new `Platform.gs`, then `initFirstAdmin`, `checkConfig`, the web app deployment and the smoke test.

## Open items

- Before deploying E: the `users` tab of an existing database needs four new columns ([docs/SETUP.md](SETUP.md) section 3).
- Admin sets the extension limit (CFG-047) and the quit reasons (CFG-018) in the app; until then Extend is not offered and Quit has no reasons.
- Gate G1 checks ([docs/G1-CHECKLIST.md](G1-CHECKLIST.md)) and the timing and number-format checks on TEST are Leo's. Nothing is deployed.
- Merged branches could not be deleted from the Code session; Leo can delete them on GitHub.

## Stopgap check (2026-12-21)

Leo wants TLMI-AI used as a temporary Team Leader app until the TDMS module exists, and asked for it to stand alone first (done in this change: docs only, no code tie to TDMS existed).

Checked in Node with the fake Google services, on an in-memory copy of the live MASTER_LOG (308 rows), UNIFORM_LOG (44 rows) and SETTINGS read on 2026-12-21. The original sheet was only read. No real data is in the repository.

- `npm test`: 492 pass, 0 fail. Browser tests (`npm run e2e`) not run: they need Playwright installed.
- Seed and import review run. Review sheet: 305 persons to confirm, 1 possible duplicate, 131 name mappings, 73 bad values, 396 uniform split rows.
- The copy's SETTINGS lists 35 NCR stores; MASTER_LOG and UNIFORM_LOG use 73 more. They must be added to the store list before the import, or those rows stay unmapped.
- With every proposal accepted (test only): 306 rows READY, 2 NOT READY (one blank mother store, one person not confirmed). Commit in 4 rounds; reconciliation counts agree: 166 Certified, 35 Promoted, 47 Probationary, 32 Quit, 13 Extended, 13 Failed (4 of them Disqualified).
- Flows on the imported data work: enroll, five entry grades (deadline = entry + 3 months), certification check, certify, promote (Supervisor only), extend after a failing check, quit, history.
- Blocked until Admin sets them, as designed: quit reasons (CFG-018) and extension limit (CFG-047).
- Not in the app yet: uniform transactions (no `uniform_transactions` table; UNIFORM_LOG and the "Uniform Release" column are not imported), dashboard and reports.

## Before going live (owner steps)

1. SETUP.md sections 1 to 3 on TEST, with a fresh dated copy of the legacy sheet and the added stores.
2. Gate G1 and G2 checks, import rehearsal on TEST, then the LIVE script project by hand.
3. After the LIVE import, new Team Leaders go into the app only; MASTER_LOG becomes read-only.

## Next

- Phase 3 uniforms: Leo approved the design choices on 2026-12-22 (A1, B1, C2). Design [specs/2026-12-21-phase-3-uniforms-design.md](../specs/2026-12-21-phase-3-uniforms-design.md) and build plan [plans/2026-12-22-phase-3-uniforms-build-plan.md](../plans/2026-12-22-phase-3-uniforms-build-plan.md) wait for Leo's merge; then pull requests I to L.
- The rehearsal on TEST and gate G2 ([docs/G2-CHECKLIST.md](G2-CHECKLIST.md)). Deployment and the LIVE run are the owner's. The import runs before anybody enrolls a Team Leader in the app on that environment.
