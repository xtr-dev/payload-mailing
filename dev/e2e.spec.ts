import type { Browser, Page } from '@playwright/test'

import { expect, test } from '@playwright/test'

import { devUser, editorUser, viewerUser } from './helpers/credentials.js'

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

// The template preview: the seeded welcome template uses the branded layout,
// whose footer has an Unsubscribe link. Clicking it must not load the link's
// target inside the preview frame, which would request the URL (for an
// unsubscribe or one-time sign-in link, the request is the action).
test('keeps a clicked link in the template preview from loading in the frame', async ({ page }) => {
  await page.goto('/admin')
  await page.fill('#field-email', 'dev@payloadcms.com')
  await page.fill('#field-password', 'test')
  await page.click('.form-submit button')
  await expect(page).toHaveTitle(/Dashboard/)

  // Requests leaving the admin origin are recorded and refused, so the test
  // neither depends on example.com nor misses a load that would reach it.
  const outbound: string[] = []
  await page.route('https://example.com/**', async (route) => {
    outbound.push(route.request().url())
    await route.abort()
  })

  await page.goto('/admin/collections/email-templates')
  await page.getByRole('link', { name: 'Welcome Email' }).first().click()
  const frame = page.frameLocator('iframe[title="Email HTML preview"]')
  const unsubscribe = frame.getByRole('link', { name: 'Unsubscribe' })
  await expect(unsubscribe).toBeVisible()

  await unsubscribe.click()
  await page.waitForTimeout(500)
  expect(outbound).toEqual([])
  await expect(frame.getByRole('link', { name: 'Unsubscribe' })).toBeVisible()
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

// The `jobs` field of an email is a relationship to `payload-jobs`, which
// nobody can read unless the host grants it. Payload's own relationship cell
// and field fetch the related documents, so for such a user every emails list
// and every page of a queued email ended in a refused request: a 403 in the
// console, a line in the server log and "Untitled - ID: 1" as the job. In the
// dev app the editor and the viewer cannot read `payload-jobs` and the admin
// can (see DevRole in helpers/credentials.ts).
test.describe('the jobs of an email in the admin panel', () => {
  const logIn = async (page: Page, email: string) => {
    await page.goto('/admin')
    await page.fill('#field-email', email)
    await page.fill('#field-password', 'test')
    await page.click('.form-submit button')
    await expect(page).toHaveTitle(/Dashboard/)
  }

  /**
   * Collects what must stay empty while a page is used: the responses the
   * server refused or failed, and the errors the browser console printed.
   */
  const watch = (page: Page): string[] => {
    const problems: string[] = []
    page.on('response', (response) => {
      if (response.status() >= 400) {
        problems.push(`${response.status()} ${response.request().method()} ${response.url()}`)
      }
    })
    page.on('console', (message) => {
      if (message.type() === 'error') {
        problems.push(`console: ${message.text()}`)
      }
    })
    return problems
  }

  /** A queued email that the dev app's job runner leaves alone for a day, made by the admin. */
  const queueEmail = async (browser: Browser, subject: string) => {
    const context = await browser.newContext()
    const login = await context.request.post('/api/users/login', { data: devUser })
    expect(login.status()).toBe(200)
    const created = await context.request.post('/api/emails', {
      data: {
        html: '<p>Hi</p>',
        scheduledAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
        subject,
        to: ['one@example.com'],
      },
    })
    expect(created.status()).toBe(201)
    // The admin can read the jobs, so the REST API may answer with the job
    // itself where another user gets its id.
    const { doc } = (await created.json()) as { doc: { id: number; jobs: ({ id: number } | number)[] } }
    expect(doc.jobs).toHaveLength(1)
    const [job] = doc.jobs
    return {
      id: doc.id,
      jobId: String(typeof job === 'object' ? job.id : job),
      remove: () => context.request.delete(`/api/emails/${doc.id}`).then(() => context.close()),
    }
  }

  for (const user of [editorUser, viewerUser]) {
    test(`shows the job id to the ${user.role}, who cannot read payload-jobs, without a refused request`, async ({
      browser,
      page,
    }) => {
      const subject = `Jobs e2e ${user.role} ${Date.now()}`
      const email = await queueEmail(browser, subject)
      await logIn(page, user.email)
      const problems = watch(page)

      await page.goto(`/admin/collections/emails?search=${encodeURIComponent(subject)}`)
      const row = page.locator('tbody tr', { hasText: subject })
      await expect(row.locator('td.cell-jobs')).toHaveText(email.jobId)
      await page.waitForLoadState('networkidle')

      await page.goto(`/admin/collections/emails/${email.id}`)
      await expect(page.locator('#field-jobs')).toHaveValue(email.jobId)
      await expect(page.locator('#field-jobs')).toBeDisabled()
      await page.waitForLoadState('networkidle')

      expect(problems).toEqual([])
      await email.remove()
    })
  }

  test('gives the admin, who can read payload-jobs, the relationship field of Payload', async ({ browser, page }) => {
    const subject = `Jobs e2e admin ${Date.now()}`
    const email = await queueEmail(browser, subject)
    await logIn(page, devUser.email)
    const problems = watch(page)

    await page.goto(`/admin/collections/emails?search=${encodeURIComponent(subject)}`)
    const row = page.locator('tbody tr', { hasText: subject })
    await expect(row.locator('td.cell-jobs')).toHaveText(email.jobId)
    await page.waitForLoadState('networkidle')

    // The job is a value of the relationship select, from which it can be opened.
    await page.goto(`/admin/collections/emails/${email.id}`)
    const value = page.locator('.field-type.relationship#field-jobs, .field-type.relationship:has(#field-jobs)').locator('.rs__multi-value')
    await expect(value).toContainText(email.jobId)
    await page.waitForLoadState('networkidle')

    expect(problems).toEqual([])
    await email.remove()
  })
})
