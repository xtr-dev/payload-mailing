import type { Config, Plugin } from 'payload'

import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

import type { TestApp } from './helpers.js'

import { sendEmail } from '../src/index.js'
import { jobsOfEmail, startApp } from './helpers.js'

/** A `jobs` value as ids, whether Payload populated the jobs or not. */
const idsOf = (jobs: unknown): string[] =>
  (Array.isArray(jobs) ? jobs : []).map((job) =>
    String(typeof job === 'object' && job !== null ? (job as { id: unknown }).id : job),
  )

/** `jobs` of a document whose type does not declare the field. */
const jobsField = (doc: object): unknown => (doc as { jobs?: unknown }).jobs

describe("the emails collection's jobs field", () => {
  let app: TestApp

  beforeAll(async () => {
    app = await startApp({ name: 'email-jobs-field' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await app.payload.destroy()
  })

  const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString()

  test('a pending email lists its queued job when it is read', async () => {
    const email = await sendEmail(app.payload, {
      data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: 'Reminder', to: 'ada@example.com' },
    })
    const [job] = await jobsOfEmail(app.payload, email.id)
    expect(job).toBeDefined()

    const byId = await app.payload.findByID({ id: email.id, collection: 'emails', depth: 0 })
    expect(idsOf(byId.jobs)).toEqual([String(job.id)])

    const { docs } = await app.payload.find({
      collection: 'emails',
      depth: 0,
      where: { id: { equals: email.id } },
    })
    expect(idsOf(docs[0].jobs)).toEqual([String(job.id)])
  })

  test('the document returned by sendEmail and by a direct create names the job that was queued', async () => {
    const sent = await sendEmail(app.payload, {
      data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: 'From sendEmail', to: 'ada@example.com' },
    })
    expect(idsOf(jobsField(sent))).toEqual((await jobsOfEmail(app.payload, sent.id)).map((job) => String(job.id)))
    expect(idsOf(jobsField(sent))).toHaveLength(1)

    const created = await app.payload.create({
      collection: 'emails',
      data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: 'Direct', to: ['ada@example.com'] },
    })
    expect(idsOf(created.jobs)).toEqual((await jobsOfEmail(app.payload, created.id)).map((job) => String(job.id)))
    expect(idsOf(created.jobs)).toHaveLength(1)
  })

  test('with depth the jobs are populated', async () => {
    const email = await sendEmail(app.payload, {
      data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: 'Populated', to: 'ada@example.com' },
    })
    const read = await app.payload.findByID({ id: email.id, collection: 'emails', depth: 1 })
    expect(read.jobs).toHaveLength(1)
    expect(read.jobs[0]).toMatchObject({ input: { emailId: String(email.id) }, taskSlug: 'process-email' })
  })

  test('a create returns the job it queued in the shape its depth asks for', async () => {
    const data = { html: '<p>Hi</p>', scheduledAt: inAnHour(), to: ['ada@example.com'] }

    // With depth the job is a document, as it is when the email is read later.
    const populated = await app.payload.create({
      collection: 'emails',
      data: { ...data, subject: 'Create at depth 1' },
      depth: 1,
    })
    expect(populated.jobs).toHaveLength(1)
    expect(populated.jobs?.[0]).toMatchObject({ input: { emailId: String(populated.id) }, taskSlug: 'process-email' })

    // Without depth it is the id.
    const bare = await app.payload.create({
      collection: 'emails',
      data: { ...data, subject: 'Create at depth 0' },
      depth: 0,
    })
    const [job] = await jobsOfEmail(app.payload, bare.id)
    expect(bare.jobs).toEqual([job.id])
  })

  test('an email whose job has run and was removed lists no job', async () => {
    const email = await sendEmail(app.payload, {
      data: { html: '<p>Hi</p>', subject: 'Now', to: 'ada@example.com' },
      processImmediately: true,
    })
    expect(email.status).toBe('sent')
    const read = await app.payload.findByID({ id: email.id, collection: 'emails', depth: 0 })
    expect(read.jobs).toEqual([])
  })

  test('a page of emails gets its jobs from one query on payload-jobs', async () => {
    const emails = []
    for (let index = 0; index < 12; index++) {
      emails.push(
        await sendEmail(app.payload, {
          data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: `Page ${index}`, to: 'ada@example.com' },
        }),
      )
    }

    const dbFind = vi.spyOn(app.payload.db, 'find')
    const { docs } = await app.payload.find({
      collection: 'emails',
      depth: 0,
      limit: 50,
      where: { id: { in: emails.map((email) => email.id) } },
    })
    const jobQueries = dbFind.mock.calls.filter(([args]) => args.collection === 'payload-jobs')

    expect(docs).toHaveLength(12)
    for (const doc of docs) {
      const [job] = await jobsOfEmail(app.payload, doc.id)
      expect(idsOf(doc.jobs)).toEqual([String(job.id)])
    }
    expect(jobQueries).toHaveLength(1)
  })

  test('a read that leaves the field out does not query payload-jobs', async () => {
    const email = await sendEmail(app.payload, {
      data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: 'Selected', to: 'ada@example.com' },
    })
    const dbFind = vi.spyOn(app.payload.db, 'find')
    const read = await app.payload.findByID({
      id: email.id,
      collection: 'emails',
      select: { status: true, subject: true },
    })
    expect(read.subject).toBe('Selected')
    expect(jobsField(read)).toBeUndefined()
    expect(dbFind.mock.calls.filter(([args]) => args.collection === 'payload-jobs')).toHaveLength(0)
  })

  test('nothing is stored: a value written to the field is ignored', async () => {
    const email = await sendEmail(app.payload, {
      data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: 'Written', to: 'ada@example.com' },
    })
    const other = await sendEmail(app.payload, {
      data: { html: '<p>Hi</p>', scheduledAt: inAnHour(), subject: 'Other', to: 'ada@example.com' },
    })
    const [ownJob] = await jobsOfEmail(app.payload, email.id)
    const [otherJob] = await jobsOfEmail(app.payload, other.id)

    await app.payload.update({ id: email.id, collection: 'emails', data: { jobs: [otherJob.id] } })

    const read = await app.payload.findByID({ id: email.id, collection: 'emails', depth: 0 })
    expect(idsOf(read.jobs)).toEqual([String(ownJob.id)])
  })
})

describe("the jobs field for a user who may read emails but not payload-jobs", () => {
  let app: TestApp

  beforeAll(async () => {
    const denyJobs: Plugin = (config) => ({
      ...config,
      jobs: {
        ...config.jobs,
        jobsCollectionOverrides: ({ defaultJobsCollection }) => ({
          ...defaultJobsCollection,
          access: { ...defaultJobsCollection.access, read: () => false },
        }),
      } as Config['jobs'],
    })
    app = await startApp({
      name: 'email-jobs-field-access',
      plugin: { collections: { emails: { access: { read: () => true } } } },
      pluginsAfterMailing: [denyJobs],
    })
  })

  afterAll(async () => {
    await app.payload.destroy()
  })

  test('the ids are listed, and the jobs are not populated', async () => {
    const email = await sendEmail(app.payload, {
      data: {
        html: '<p>Hi</p>',
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
        subject: 'Restricted',
        to: 'ada@example.com',
      },
    })
    const [job] = await jobsOfEmail(app.payload, email.id)

    const read = await app.payload.findByID({
      id: email.id,
      collection: 'emails',
      depth: 1,
      overrideAccess: false,
      user: { id: 1, collection: 'users', email: 'reader@example.com' } as never,
    })

    expect(read.jobs).toEqual([job.id])
  })
})
