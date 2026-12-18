import type { TaskHandler } from 'payload'

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import type { TestApp } from './helpers.js'

import { retryFailedEmails, sendEmail } from '../src/index.js'
import { ScheduleEmailTask } from '../src/tasks/index.js'
import { startApp } from './helpers.js'

/**
 * An emails document can be created without `sendEmail`: through REST, GraphQL
 * or the admin form by whoever the host gave `emails.create`, and through the
 * Local API by host code. Such a document is queued and sent like any other,
 * so the collection itself has to refuse the addresses `sendEmail` refuses.
 */
describe('addresses of an emails document that is created or changed directly', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await startApp({ name: 'direct-create-addresses', plugin: { retryDelay: 0 } })
  })

  beforeEach(() => {
    app.sent.length = 0
    app.setSendError(undefined)
  })

  afterAll(async () => {
    await app.payload.destroy()
  })

  const content = { html: '<p>Hi</p>', subject: 'Direct' }

  /**
   * Deliveries of the email with this subject. Other tests leave pending
   * emails behind, and a job run sends those as well.
   */
  const sentWithSubject = (subject: string) => app.sent.filter((message) => message.subject === subject)

  const countEmails = async () => (await app.payload.count({ collection: 'emails' })).totalDocs

  test.each([
    ['the Name <address> form', ['QA Name <qa@example.org>']],
    ['a domain without a dot', ['qa@localhost']],
    ['a string without an @', ['not-an-address']],
    ['one bad address among good ones', ['ada@example.com', 'not-an-address']],
    ['a string that holds only separators', ' , '],
  ])('to: %s is refused and nothing is stored', async (_label, to) => {
    const before = await countEmails()
    await expect(
      app.payload.create({ collection: 'emails', data: { ...content, to } as never }),
    ).rejects.toMatchObject({ data: { errors: [expect.objectContaining({ path: 'to' })] }, name: 'ValidationError' })
    expect(await countEmails()).toBe(before)
  })

  test.each(['cc', 'bcc', 'from', 'replyTo'] as const)('%s: an address that is not plain is refused', async (field) => {
    for (const value of ['Name <ada@example.com>', 'ada@localhost', 'not-an-address']) {
      await expect(
        app.payload.create({
          collection: 'emails',
          data: { ...content, [field]: field === 'cc' || field === 'bcc' ? [value] : value, to: ['ada@example.com'] },
        }),
      ).rejects.toMatchObject({ data: { errors: [expect.objectContaining({ path: field })] }, name: 'ValidationError' })
    }
  })

  test('the error names the address and the form that is accepted', async () => {
    await expect(
      app.payload.create({ collection: 'emails', data: { ...content, to: ['QA Name <qa@example.org>'] } }),
    ).rejects.toMatchObject({
      data: {
        errors: [
          {
            message: expect.stringMatching(/QA Name <qa@example\.org>.*plain address.*ada@example\.com/),
            path: 'to',
          },
        ],
      },
    })
  })

  test('a comma-separated string for to, cc and bcc is stored as a list, as sendEmail stores it', async () => {
    const email = await app.payload.create({
      collection: 'emails',
      data: {
        ...content,
        bcc: 'audit@example.com',
        cc: 'cc-one@example.com,cc-two@example.com',
        subject: 'Split',
        to: 'one@example.com, two@example.com',
      } as never,
    })
    const stored = await app.payload.findByID({ id: email.id, collection: 'emails' })
    expect(stored.to).toEqual(['one@example.com', 'two@example.com'])
    expect(stored.cc).toEqual(['cc-one@example.com', 'cc-two@example.com'])
    expect(stored.bcc).toEqual(['audit@example.com'])

    await app.payload.jobs.run({ limit: 10 })
    expect(sentWithSubject('Split')).toHaveLength(1)
    expect(sentWithSubject('Split')[0].to).toEqual(['one@example.com', 'two@example.com'])
  })

  test('plain addresses are accepted, and an empty optional field is too', async () => {
    const email = await app.payload.create({
      collection: 'emails',
      data: {
        ...content,
        bcc: [],
        cc: null,
        from: '',
        replyTo: 'replies@example.com',
        to: ['ada@example.com'],
      } as never,
    })
    expect(email.status).toBe('pending')
    expect(email.to).toEqual(['ada@example.com'])
  })

  test('an update that changes an address is checked, one that leaves it alone is not', async () => {
    const email = await app.payload.create({
      collection: 'emails',
      data: { ...content, scheduledAt: new Date(Date.now() + 3_600_000).toISOString(), to: ['ada@example.com'] },
    })

    await expect(
      app.payload.update({ id: email.id, collection: 'emails', data: { to: ['Ada <ada@example.com>'] } }),
    ).rejects.toMatchObject({ name: 'ValidationError' })
    await expect(
      app.payload.update({ id: email.id, collection: 'emails', data: { replyTo: 'nobody' } }),
    ).rejects.toMatchObject({ name: 'ValidationError' })

    const updated = await app.payload.update({
      id: email.id,
      collection: 'emails',
      data: { subject: 'Changed', to: ['ada@example.com'] },
    })
    expect(updated.subject).toBe('Changed')
  })

  /**
   * An email stored by an earlier version of the plugin, with addresses the
   * collection now refuses. The plugin's own status writes, and a host's
   * update that leaves the addresses as they are, must keep working on it:
   * otherwise it could neither be sent nor marked as failed.
   */
  const storeLegacyEmail = async (subject: string) => {
    const row = await app.payload.db.create({
      collection: 'emails',
      data: {
        attempts: 0,
        cc: ['Carl <carl@example.com>'],
        from: 'sender@localhost',
        html: '<p>Hi</p>',
        priority: 5,
        replyTo: 'Replies <replies@example.com>',
        status: 'failed',
        subject,
        to: ['Ada <ada@example.com>'],
      },
    })
    return row.id as number | string
  }

  test('an email stored before the check existed is still sent', async () => {
    const id = await storeLegacyEmail('Legacy sent')

    // The host puts it back in the queue without touching the addresses.
    await app.payload.update({ id, collection: 'emails', data: { status: 'pending' } })
    await app.payload.jobs.run({ limit: 10 })

    const email = await app.payload.findByID({ id, collection: 'emails' })
    expect(email.status).toBe('sent')
    expect(sentWithSubject('Legacy sent')).toHaveLength(1)
    expect(sentWithSubject('Legacy sent')[0].to).toEqual(['Ada <ada@example.com>'])
  })

  test('an email stored before the check existed still has its failure recorded and is retried', async () => {
    const id = await storeLegacyEmail('Legacy retried')
    app.setSendError(new Error('SMTP is down'))

    await app.payload.update({ id, collection: 'emails', data: { status: 'pending' } })
    await app.payload.jobs.run({ limit: 10 })

    let email = await app.payload.findByID({ id, collection: 'emails' })
    expect(email).toMatchObject({ attempts: 1, error: expect.stringContaining('SMTP is down'), status: 'pending' })

    app.setSendError(undefined)
    await retryFailedEmails(app.payload)
    await app.payload.jobs.run({ limit: 10 })

    email = await app.payload.findByID({ id, collection: 'emails' })
    expect(email.status).toBe('sent')
    expect(sentWithSubject('Legacy retried')).toHaveLength(1)
  })

  test('sendEmail keeps accepting what it accepted and refusing what it refused', async () => {
    const email = await sendEmail(app.payload, {
      data: {
        ...content,
        bcc: ['audit@example.com'],
        cc: 'cc-one@example.com, cc-two@example.com',
        from: 'sender@example.com',
        replyTo: 'replies@example.com',
        to: 'one@example.com, two@example.com',
      },
    })
    expect(email).toMatchObject({
      bcc: ['audit@example.com'],
      cc: ['cc-one@example.com', 'cc-two@example.com'],
      from: 'sender@example.com',
      replyTo: 'replies@example.com',
      to: ['one@example.com', 'two@example.com'],
    })

    // Its own error, thrown before the collection is asked to store anything.
    await expect(
      sendEmail(app.payload, { data: { ...content, to: 'Ada <ada@example.com>' } }),
    ).rejects.toThrow('Invalid email addresses: Ada <ada@example.com>')
  })

  test('the schedule-email task splits comma-separated to, cc and bcc like sendEmail does', async () => {
    const handler = ScheduleEmailTask.handler as TaskHandler<'schedule-email'>
    const result = await handler({
      input: {
        bcc: 'bcc-one@example.com, bcc-two@example.com',
        cc: 'cc-one@example.com, cc-two@example.com',
        html: '<p>Hi</p>',
        subject: 'Task with comma-separated recipients',
        to: 'one@example.com, two@example.com',
      },
      req: { payload: app.payload },
    } as never)

    const output = (result as { output?: unknown }).output as { errorMessage?: string }
    expect(output.errorMessage).toBeUndefined()

    const { docs } = await app.payload.find({
      collection: 'emails',
      where: { subject: { equals: 'Task with comma-separated recipients' } },
    })
    expect(docs).toHaveLength(1)
    expect(docs[0]).toMatchObject({
      bcc: ['bcc-one@example.com', 'bcc-two@example.com'],
      cc: ['cc-one@example.com', 'cc-two@example.com'],
      to: ['one@example.com', 'two@example.com'],
    })
  })

  test('the schedule-email task still creates its email', async () => {
    const handler = ScheduleEmailTask.handler as TaskHandler<'schedule-email'>
    const result = await handler({
      input: { cc: ['cc@example.com'], html: '<p>Hi</p>', subject: 'From the task', to: 'ada@example.com' },
      req: { payload: app.payload },
    } as never)

    const output = (result as { output?: unknown }).output as { emailId?: string; errorMessage?: string; status?: string }
    expect(output.errorMessage).toBeUndefined()
    expect(output.status).toBe('pending')

    const { docs } = await app.payload.find({
      collection: 'emails',
      where: { subject: { equals: 'From the task' } },
    })
    expect(docs).toHaveLength(1)
    expect(docs[0]).toMatchObject({ cc: ['cc@example.com'], to: ['ada@example.com'] })
  })
})
