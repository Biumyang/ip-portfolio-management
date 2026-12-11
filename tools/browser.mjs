import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { browsers, desktop, phone } from './browser-base.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const getNow = () => new Date('2026-12-11T04:00:00Z')
const csv = Buffer.from([
  'Domain Name,Owner,Registrar,Expiry Date,Data Origin',
  'synthetic-browser.test,Virelune Circuit Studio,Nebuloom Registrar Lab,2027-03-02,Synthetic Demo Data',
  'synthetic-browser.test,Virelune Circuit Studio,Nebuloom Registrar Lab,2027-03-02,Synthetic Demo Data',
  'synthetic-invalid.test,,Nebuloom Registrar Lab,2027-03-02,Synthetic Demo Data',
].join('\n'))

async function enter(page) {
  await page.getByRole('button', { name: 'Enter demo workspace' }).click()
  await page.getByRole('heading', { name: 'Portfolio overview' }).waitFor()
}

await browsers(root, { port: 4312, getNow }, async (viewport) => {
  await viewport(desktop, async ({ page, context, origin, screenshot, fit }) => {
    await enter(page)
    await fit()
    await screenshot('dashboard')
    await page.getByRole('link', { name: /View deadlines/ }).click()
    await page.getByRole('heading', { name: 'Calendar', exact: true }).waitFor()
    await fit()
    await screenshot('calendar')
    await page.getByRole('button', { name: /New deadline/ }).click()
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Synthetic Demo Data · Calendar follow-up')
    await page.getByLabel('Due date', { exact: true }).fill('2026-12-12')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Changes saved.', { exact: true }).waitFor()
    await page.getByRole('button', { name: /Dec 12, 2026/ }).click()
    const task = page.getByRole('row', { name: /Calendar follow-up/ })
    await task.getByRole('button', { name: 'Complete', exact: true }).click()
    await task.getByRole('button', { name: 'Reopen', exact: true }).waitFor()

    await page.getByRole('link', { name: 'Import / Export' }).click()
    await page.getByRole('combobox', { name: 'Asset type' }).selectOption('domain')
    await page.locator('input[type=file]').setInputFiles({ name: 'synthetic.csv', mimeType: 'text/csv', buffer: csv })
    await page.getByRole('button', { name: 'Preview import' }).click()
    const preview = page.getByRole('dialog')
    for (const status of ['Ready', 'Duplicate', 'Invalid']) await preview.getByText(status, { exact: true }).waitFor()
    await preview.getByRole('button', { name: 'Import valid rows' }).click()
    await page.getByRole('link', { name: 'synthetic-browser.test', exact: true }).click()
    await page.getByRole('button', { name: 'Change status', exact: true }).click()
    await page.getByRole('dialog').getByRole('combobox', { name: 'Status', exact: true }).selectOption('Renewed')
    await page.getByRole('textbox', { name: 'Note (optional)' }).fill('Synthetic Demo Data. Status acceptance.')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Synthetic Demo Data. Status acceptance.', { exact: true }).waitFor()

    const exportResponse = await context.request.get(origin + '/api/export?kind=domain&format=xlsx')
    assert.equal(exportResponse.status(), 200)
    assert.match(exportResponse.headers()['content-disposition'], /domain-portfolio\.xlsx/)
    assert.equal((await exportResponse.body()).subarray(0, 2).toString('ascii'), 'PK')
    assert.equal((await context.request.get(origin + '/api/audit')).status(), 403)
    console.log('Desktop Chromium: calendar, CSV preview/import, status history, XLSX export and editor ACL passed.')
  })
  await viewport(phone, async ({ page, screenshot, fit }) => {
    await enter(page)
    await page.getByRole('combobox', { name: 'Language' }).selectOption('zh-CN')
    await page.getByRole('heading', { name: '资产组合概览' }).waitFor()
    await fit()
    await screenshot('mobile')
    await page.getByRole('link', { name: '查看期限 →' }).click()
    await page.getByRole('heading', { name: '日历', exact: true }).waitFor()
    await fit()
    console.log('Mobile Chromium 390×844: Simplified Chinese dashboard and deadline calendar passed.')
  })
})
