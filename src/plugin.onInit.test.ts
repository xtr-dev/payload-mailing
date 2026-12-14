import type { Config } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { mailingPlugin } from './plugin.js'

// A stub Payload that satisfies MailingService's initialization checks (it
// throws if `.email` is missing) without needing a real Payload instance.
const stubPayload = () => ({ db: {}, email: {} }) as any

const buildPlugin = (pluginConfig: Record<string, any>, hostOnInit: (payload: any) => Promise<void> | void) =>
  mailingPlugin(pluginConfig as never)({ collections: [], onInit: hostOnInit } as unknown as Config)

describe('onInit ordering (initOrder)', () => {
  it('default (no initOrder): host onInit runs once, with payload.mailing already attached', async () => {
    const seenMailing: unknown[] = []
    const hostOnInit = vi.fn((payload: any) => {
      seenMailing.push(payload.mailing)
    })
    const built = buildPlugin({}, hostOnInit)
    const payload = stubPayload()

    await built.onInit!(payload)

    expect(hostOnInit).toHaveBeenCalledTimes(1)
    expect(seenMailing[0]).toBeDefined()
    expect(payload.mailing).toBeDefined()
  })

  it("initOrder: 'before' behaves the same as the default", async () => {
    const seenMailing: unknown[] = []
    const hostOnInit = vi.fn((payload: any) => {
      seenMailing.push(payload.mailing)
    })
    const built = buildPlugin({ initOrder: 'before' }, hostOnInit)
    const payload = stubPayload()

    await built.onInit!(payload)

    expect(hostOnInit).toHaveBeenCalledTimes(1)
    expect(seenMailing[0]).toBeDefined()
  })

  it("initOrder: 'after': host onInit runs once, before payload.mailing is attached", async () => {
    const seenMailing: unknown[] = []
    const hostOnInit = vi.fn((payload: any) => {
      seenMailing.push(payload.mailing)
    })
    const built = buildPlugin({ initOrder: 'after' }, hostOnInit)
    const payload = stubPayload()

    await built.onInit!(payload)

    expect(hostOnInit).toHaveBeenCalledTimes(1)
    expect(seenMailing[0]).toBeUndefined()
    // Attached after the host's onInit returns, so it's available afterward.
    expect(payload.mailing).toBeDefined()
  })

  it('does not throw when the host config has no onInit', async () => {
    const built = mailingPlugin({} as never)({ collections: [] } as unknown as Config)
    const payload = stubPayload()

    await expect(built.onInit!(payload)).resolves.not.toThrow()
    expect(payload.mailing).toBeDefined()
  })

  it('starts when the check for database transactions fails', async () => {
    const built = mailingPlugin({} as never)({ collections: [] } as unknown as Config)
    // What an unreachable database does to the check: opening a transaction rejects.
    const payload = {
      db: { beginTransaction: vi.fn().mockRejectedValue(new Error('connection refused')) },
      email: {},
    } as any

    await expect(built.onInit!(payload)).resolves.toBeUndefined()
    expect(payload.db.beginTransaction).toHaveBeenCalled()
    expect(payload.mailing).toBeDefined()
  })
})

describe('onInit with the templates option', () => {
  const withLogger = (find: ReturnType<typeof vi.fn>) => {
    const logged = { warn: [] as string[] }
    const child = {
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn((message: string) => logged.warn.push(message)),
    }
    return { logged, payload: { db: {}, email: {}, find, logger: { child: () => child } } as any }
  }

  it('logs the slugs that have a schema but no template, and starts', async () => {
    const find = vi.fn().mockResolvedValue({ docs: [{ slug: 'welcome' }] })
    const { logged, payload } = withLogger(find)
    const built = mailingPlugin({
      templates: { 'order-shipped': { variables: {} }, welcome: { variables: {} } },
    } as never)({ collections: [] } as unknown as Config)

    await expect(built.onInit!(payload)).resolves.toBeUndefined()
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'email-templates', where: { slug: { in: ['order-shipped', 'welcome'] } } }),
    )
    expect(logged.warn.some((message) => message.includes('"order-shipped"') && !message.includes('"welcome"'))).toBe(true)
  })

  it('starts when the lookup fails', async () => {
    const find = vi.fn().mockRejectedValue(new Error('no such table'))
    const { payload } = withLogger(find)
    const built = mailingPlugin({ templates: { welcome: { variables: {} } } } as never)({
      collections: [],
    } as unknown as Config)

    await expect(built.onInit!(payload)).resolves.toBeUndefined()
    expect(payload.mailing).toBeDefined()
  })

  it('does not look anything up without the option', async () => {
    const find = vi.fn()
    const { payload } = withLogger(find)
    await mailingPlugin({} as never)({ collections: [] } as unknown as Config).onInit!(payload)
    expect(find).not.toHaveBeenCalled()
  })
})
