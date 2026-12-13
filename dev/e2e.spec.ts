import { expect, test } from '@playwright/test'

// this is an example Playwright e2e test
test('should render admin panel logo', async ({ page }) => {
  await page.goto('/admin')

  // login
  await page.fill('#field-email', 'dev@payloadcms.com')
  await page.fill('#field-password', 'test')
  await page.click('.form-submit button')

  // should show dashboard
  await expect(page).toHaveTitle(/Dashboard/)
  await expect(page.locator('.graphic-icon')).toBeVisible()
})

// The stored-email preview: an email whose HTML has a link, a script and a
// send-time placeholder is created through the REST API, then opened in the
// admin panel. The preview must show the body in a frame that runs no script
// and whose links do nothing.
test('shows a stored email in a sandboxed preview', async ({ page }) => {
  await page.goto('/admin')
  await page.fill('#field-email', 'dev@payloadcms.com')
  await page.fill('#field-password', 'test')
  await page.click('.form-submit button')
  await expect(page).toHaveTitle(/Dashboard/)

  const created = await page.request.post('/api/emails', {
    data: {
      html: `<!doctype html><html><body>
        <h1 id="heading">Order A-1001</h1>
        <a id="link" href="/admin/collections/email-templates">Templates</a>
        <p>https://shop.example.com/o?t=~~send-time.orderToken.0123456789abcdef0123456789abcdef~~</p>
        <script>document.getElementById('heading').textContent = 'SCRIPT RAN'</script>
      </body></html>`,
      // Not `pending`, so the dev app's job runner leaves the email alone.
      status: 'sent',
      subject: 'Preview e2e',
      to: ['customer@example.com'],
    },
  })
  const { doc } = (await created.json()) as { doc: { id: number } }

  await page.goto(`/admin/collections/emails/${doc.id}`)
  const iframe = page.locator('iframe[title="Email HTML preview"]')
  await expect(iframe).toHaveAttribute('sandbox', '')

  const frame = page.frameLocator('iframe[title="Email HTML preview"]')
  await expect(frame.locator('#heading')).toHaveText('Order A-1001')
  await expect(page.getByText('stands for a send-time variable')).toBeVisible()

  // Neither the admin panel nor the frame goes anywhere on a click.
  await frame.locator('#link').click()
  await page.waitForTimeout(500)
  expect(new URL(page.url()).pathname).toBe(`/admin/collections/emails/${doc.id}`)
  await expect(frame.locator('#heading')).toHaveText('Order A-1001')
})

// The emails list: recipients are stored as a list, which Payload's own cell
// would print as JSON (`["one@example.com","two@example.com"]`). The plugin's
// cell shows the addresses. The Jobs column shows the job of an email that
// waits for its send time.
test('lists the recipients of an email as addresses and its queued job', async ({ page }) => {
  await page.goto('/admin')
  await page.fill('#field-email', 'dev@payloadcms.com')
  await page.fill('#field-password', 'test')
  await page.click('.form-submit button')
  await expect(page).toHaveTitle(/Dashboard/)

  const subject = `List e2e ${Date.now()}`
  const created = await page.request.post('/api/emails', {
    data: {
      html: '<p>Hi</p>',
      // Far enough ahead that the dev app's job runner leaves the job queued.
      scheduledAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
      subject,
      to: ['one@example.com', 'two@example.com'],
    },
  })
  expect(created.status()).toBe(201)
  const { doc } = (await created.json()) as { doc: { id: number; jobs: number[] } }
  expect(doc.jobs).toHaveLength(1)

  await page.goto(`/admin/collections/emails?search=${encodeURIComponent(subject)}`)
  const row = page.locator('tbody tr', { hasText: subject })
  await expect(row.locator('td.cell-to')).toHaveText('one@example.com, two@example.com')
  await expect(row.locator('td.cell-jobs')).not.toContainText('No Jobs')

  // An address the collection refuses is answered with 400, not queued.
  const refused = await page.request.post('/api/emails', {
    data: { html: '<p>Hi</p>', subject, to: ['Name <one@example.com>'] },
  })
  expect(refused.status()).toBe(400)

  await page.request.delete(`/api/emails/${doc.id}`)
})
