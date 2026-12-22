'use strict';
// Phase 3 uniforms (spec 2026-12-21 section 4). Invented data from tools/dev-env.js ("today" in the fake clock is 2026-10-20):
// TLE-2026-0001 Ana Reyes (Entry, entry 2026-10-15, no uniforms), TLE-2026-0004 Dino Lim (Certified, 3 LARGE),
// TLE-2026-0007 Gina Ramos (Quit, 2 MEDIUM not returned). Opening counts: MEDIUM 40, LARGE 30 (2026-08-01); SMALL delivery 25.
const { test, expect } = require('@playwright/test');
const { WIDTHS, fresh, signInAs, nav, apiFromPage, noHorizontalScroll } = require('./helpers');

const ID = { reyes: 'TLE-2026-0001', lim: 'TLE-2026-0004', ramos: 'TLE-2026-0007' };

function widthly(name, fn) {
  for (const width of WIDTHS) {
    test('width ' + width + ': ' + name, async ({ page }) => {
      const problems = await fresh(page, { width });
      await fn(page, width);
      await noHorizontalScroll(page);
      expect(problems.console).toEqual([]);
      expect(problems.requests).toEqual([]);
    });
  }
}

async function openRecord(page, who, id) {
  await signInAs(page, who);
  await nav(page, 'tl');
  await expect(page.locator('[data-view="tl-list"] tbody tr').first()).toBeVisible();
  await page.click('[data-open="' + id + '"]');
  await expect(page.locator('[data-slot="uniform-held"]')).toBeVisible();
}

async function fill(page, form, values) {
  for (const [name, value] of Object.entries(values)) {
    const el = page.locator('[data-form="' + form + '"] [name="' + name + '"]');
    if ((await el.evaluate((n) => n.tagName)) === 'SELECT') await el.selectOption(value); else await el.fill(String(value));
  }
}

widthly('officer issues 2 MEDIUM from the TL record and sees it held', async (page) => {
  await openRecord(page, 'officer', ID.reyes);
  await expect(page.locator('[data-slot="uniform-held"]')).toHaveText('Uniforms held: None');
  await page.click('[data-action="uniform.issue"]');
  await fill(page, 'tl.uniform.issue', { size: 'MEDIUM', qty: 2, txn_date: '2026-10-20', dr_no: 'DR-TEST-200' });
  await page.click('[data-form="tl.uniform.issue"] button[type="submit"]');
  await expect(page.locator('[data-slot="uniform-held"]')).toHaveText('Uniforms held: 2 MEDIUM');
  await expect(page.locator('[data-slot="uniform-message"]')).toContainText('Uniforms issued.');
  await expect(page.locator('[data-slot="uniform-rows"] tbody tr')).toHaveCount(1);
});

widthly('return more than held shows the error message', async (page) => {
  await openRecord(page, 'officer', ID.lim);
  await expect(page.locator('[data-slot="uniform-held"]')).toHaveText('Uniforms held: 3 LARGE');
  await page.click('[data-action="uniform.return"]');
  await fill(page, 'tl.uniform.return', { size: 'LARGE', qty: 4, txn_date: '2026-10-20' });
  await page.click('[data-form="tl.uniform.return"] button[type="submit"]');
  await expect(page.locator('[data-form="tl.uniform.return"] [data-slot="form-message"]')).toBeVisible();
  await expect(page.locator('[data-form="tl.uniform.return"] [data-field="qty"] .error-text')).toContainText('holds only 3');
  await expect(page.locator('[data-slot="uniform-held"]')).toHaveText('Uniforms held: 3 LARGE');
});

widthly('supervisor voids a row and the count drops', async (page) => {
  await openRecord(page, 'supervisor', ID.lim);
  await page.click('[data-action="uniform.void"]');
  await fill(page, 'uniform.void', { correction_reason: 'Entered on the wrong record' });
  await page.click('[data-form="uniform.void"] button[type="submit"]');
  await expect(page.locator('[data-slot="uniform-held"]')).toHaveText('Uniforms held: None');
  await expect(page.locator('[data-slot="uniform-rows"]')).toContainText('(cancelled)');
  await expect(page.locator('[data-action="uniform.void"]')).toHaveCount(0);
});

widthly('officer sees no Void button', async (page) => {
  await openRecord(page, 'officer', ID.lim);
  await expect(page.locator('[data-slot="uniform-rows"] tbody tr')).toHaveCount(1);
  await expect(page.locator('[data-action="uniform.void"]')).toHaveCount(0);
  const rows = (await apiFromPage(page, 'tl.uniform.log', { id: ID.lim })).data.rows;
  const denied = await apiFromPage(page, 'uniform.void', { uniform_id: rows[0].id, correction_reason: 'x' });
  expect(denied.error.code).toBe('FORBIDDEN');
});

widthly('delivery with opening count shows on hand', async (page) => {
  await signInAs(page, 'officer');
  await nav(page, 'uniforms');
  await expect(page.locator('[data-size="MEDIUM"]')).toHaveText('38');
  await page.click('[data-slot="receive"]');
  await fill(page, 'uniform.receive', { size: 'MEDIUM', qty: 25, txn_date: '2026-10-20' });
  await page.check('[data-form="uniform.receive"] [name="opening"]');
  await page.click('[data-form="uniform.receive"] button[type="submit"]');
  await expect(page.locator('[data-size="MEDIUM"]')).toHaveText('25');
  await expect(page.locator('[data-slot="stock"]')).toContainText('2026-10-20');
  await expect(page.locator('[data-size="SMALL"]')).toHaveText('25');
});

widthly('not returned lists the quit invented TL', async (page) => {
  await signInAs(page, 'officer');
  await nav(page, 'uniforms');
  await page.click('[data-utab="not-returned"]');
  const table = page.locator('[data-slot="not-returned"]');
  await expect(table).toContainText('Ramos');
  await expect(table).toContainText('2 MEDIUM');
  await expect(table).not.toContainText('Lim');
});

widthly('uniform import is Admin only and says when the TL import is not committed', async (page) => {
  await signInAs(page, 'officer');
  await expect(page.locator('[data-nav="uniform-import"]')).toHaveCount(0);
  await page.click('#signout');
  await signInAs(page, 'admin');
  await nav(page, 'uniform-import');
  await page.click('[data-view="uniform-import"] [data-slot="validate"]');
  await expect(page.locator('[data-view="uniform-import"] [data-slot="message"]')).toContainText('committed Team Leader import');
});

widthly('form check shows the server message when the form sheet is not set', async (page) => {
  await signInAs(page, 'officer');
  await nav(page, 'uniforms');
  await page.click('[data-utab="form-check"]');
  await expect(page.locator('[data-slot="form-check-message"]')).toContainText('UNIFORM_FORM_SHEET_ID');
});
