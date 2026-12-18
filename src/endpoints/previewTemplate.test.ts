import type { PayloadRequest } from 'payload'

import { describe, expect, test, vi } from 'vitest'

// The handler parses the JSON body with Payload's helper; the stub request
// already carries `data`, so the helper is replaced with a no-op.
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  addDataAndFileToRequest: vi.fn(() => Promise.resolve()),
}))

const { previewTemplateHandler } = await import('./previewTemplate.js')

const render = vi.fn(() => Promise.resolve({ html: '<p>x</p>', subject: 's', text: 'x' }))

// Payload's logger API as used by createContextLogger (child() + level methods).
const stubLogger = { child: () => stubLogger, debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }

// Stands in for Payload's findByID with access control: resolves with the
// saved template, or rejects the way Payload does for a document the user may
// not read.
const findByID = vi.fn()

const savedTemplate = {
  id: 7,
  name: 'Welcome',
  slug: 'welcome',
  content: { root: { children: [] } },
  sampleVariables: { firstName: 'Ada' },
  subject: 'Saved subject',
}

const makeReq = (opts: {
  access?: Record<string, (args: { req: PayloadRequest }) => unknown>
  data?: Record<string, unknown>
  templatesSlug?: string
  user?: unknown
}) => {
  const slug = opts.templatesSlug || 'email-templates'
  return {
    data: opts.data || { content: {}, subject: 's', variables: {} },
    payload: {
      collections: { [slug]: { config: { access: opts.access || {} } } },
      findByID,
      logger: stubLogger,
      mailing: { collections: { templates: slug }, service: { renderTemplateDocument: render } },
    },
    user: opts.user,
  } as unknown as PayloadRequest
}

describe('previewTemplateHandler access', () => {
  test('rejects anonymous requests with 401', async () => {
    const res = await previewTemplateHandler(makeReq({ access: { update: () => true } }))
    expect(res.status).toBe(401)
  })

  test('rejects a logged-in user without template update/create access with 403', async () => {
    const res = await previewTemplateHandler(
      makeReq({ access: { create: () => false, update: () => false }, user: { id: 1 } }),
    )
    expect(res.status).toBe(403)
    expect(render).not.toHaveBeenCalled()
  })

  test('allows a user who passes the templates update access', async () => {
    const update = vi.fn(({ req }: { req: PayloadRequest }) => (req.user as { role?: string })?.role === 'admin')
    const res = await previewTemplateHandler(
      makeReq({ access: { create: () => false, update }, user: { id: 1, role: 'admin' } }),
    )
    expect(res.status).toBe(200)
    expect(update).toHaveBeenCalled()
    expect(await res.json()).toEqual({ html: '<p>x</p>', subject: 's', text: 'x' })
  })

  test('treats a query-constraint (Where) access result as allowed', async () => {
    const res = await previewTemplateHandler(
      makeReq({ access: { update: () => ({ owner: { equals: 1 } }) }, user: { id: 1 } }),
    )
    expect(res.status).toBe(200)
  })

  test('checks the access of a renamed templates collection', async () => {
    const res = await previewTemplateHandler(
      makeReq({ access: { create: () => Promise.resolve(true) }, templatesSlug: 'my-templates', user: { id: 1 } }),
    )
    expect(res.status).toBe(200)
  })

  test('answers 403 when the access function throws', async () => {
    const res = await previewTemplateHandler(
      makeReq({
        access: {
          update: () => {
            throw new Error('access blew up')
          },
        },
        user: { id: 1 },
      }),
    )
    expect(res.status).toBe(403)
  })
})

describe('previewTemplateHandler for a user who can only read templates', () => {
  const readOnly = { create: () => false, read: () => true, update: () => false }
  // What a reader might send to get source of their own rendered.
  const injected = { content: { root: { injected: true } }, layout: 'none', subject: '{{ x | raw }}', variables: { x: '<b>' } }

  test('renders the saved template with its saved sample variables and ignores the rest of the body', async () => {
    render.mockClear()
    findByID.mockReset().mockResolvedValue(savedTemplate)

    const req = makeReq({ access: readOnly, data: { id: 7, ...injected }, user: { id: 1 } })
    const res = await previewTemplateHandler(req)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ html: '<p>x</p>', saved: true, subject: 's', text: 'x' })
    expect(findByID).toHaveBeenCalledWith({ id: 7, collection: 'email-templates', depth: 0, overrideAccess: false, req })
    expect(render).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenCalledWith(savedTemplate, { firstName: 'Ada' })
  })

  test('reads from a renamed templates collection', async () => {
    findByID.mockReset().mockResolvedValue(savedTemplate)

    const res = await previewTemplateHandler(
      makeReq({ access: readOnly, data: { id: 'abc' }, templatesSlug: 'my-templates', user: { id: 1 } }),
    )

    expect(res.status).toBe(200)
    expect(findByID.mock.calls[0][0]).toMatchObject({ id: 'abc', collection: 'my-templates', overrideAccess: false })
  })

  test('answers 403 without an id, and never renders the draft in the body', async () => {
    render.mockClear()
    findByID.mockReset()

    const res = await previewTemplateHandler(makeReq({ access: readOnly, data: injected, user: { id: 1 } }))

    expect(res.status).toBe(403)
    expect(findByID).not.toHaveBeenCalled()
    expect(render).not.toHaveBeenCalled()
  })

  test('answers 403 for a template the user may not read', async () => {
    render.mockClear()
    findByID.mockReset().mockRejectedValue(new Error('Not Found'))

    const res = await previewTemplateHandler(makeReq({ access: readOnly, data: { id: 8 }, user: { id: 1 } }))

    expect(res.status).toBe(403)
    expect(render).not.toHaveBeenCalled()
  })

  test('answers 403 when the user may not read the content field', async () => {
    findByID.mockReset().mockResolvedValue({ ...savedTemplate, content: undefined })

    const res = await previewTemplateHandler(makeReq({ access: readOnly, data: { id: 7 }, user: { id: 1 } }))

    expect(res.status).toBe(403)
  })

  test('an editor still gets the draft rendered, also when the body has an id', async () => {
    render.mockClear()
    findByID.mockReset()

    const res = await previewTemplateHandler(
      makeReq({ access: { update: () => true }, data: { id: 7, ...injected }, user: { id: 1 } }),
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ html: '<p>x</p>', subject: 's', text: 'x' })
    expect(findByID).not.toHaveBeenCalled()
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ id: 'preview', subject: '{{ x | raw }}' }), { x: '<b>' })
  })
})
