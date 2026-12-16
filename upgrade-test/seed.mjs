// Runs with the old version installed: stores templates and emails in every state the
// plugin knows, and records them as the old version reads them.
import { sendEmail } from '@xtr-dev/payload-mailing'

import { snapshotOf } from './shared.mjs'

/** A rich text value with one heading and one paragraph, as the Lexical editor stores it. */
export const richText = (heading, paragraph) => ({
  root: {
    type: 'root',
    children: [
      { type: 'heading', children: [{ type: 'text', detail: 0, format: 0, mode: 'normal', style: '', text: heading, version: 1 }], direction: 'ltr', format: '', indent: 0, tag: 'h1', version: 1 },
      { type: 'paragraph', children: [{ type: 'text', detail: 0, format: 0, mode: 'normal', style: '', text: paragraph, version: 1 }], direction: 'ltr', format: '', indent: 0, textFormat: 0, version: 1 },
    ],
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
  },
})

export default async ({ payload, state }) => {
  // A template with a layout, declared variables (required and optional) and sample values.
  const welcome = await payload.create({
    collection: 'email-templates',
    data: {
      name: 'Welcome',
      slug: 'welcome',
      content: richText('Welcome {{ firstName }}', 'Good to have you at {{ siteName }}.'),
      layout: 'branded',
      sampleVariables: { firstName: 'Ada', siteName: 'Example' },
      subject: 'Welcome to {{ siteName }}, {{ firstName }}',
      variables: [
        { name: 'firstName', description: 'Given name of the recipient', required: true },
        { name: 'siteName', required: false },
      ],
    },
  })
  // A template with nothing optional set.
  await payload.create({
    collection: 'email-templates',
    data: { name: 'Plain notice', slug: 'plain-notice', content: richText('Notice', 'Nothing to fill in.'), subject: 'A notice' },
  })

  // Queued from a template, with every address field set.
  await sendEmail(payload, {
    data: { bcc: ['audit@example.com'], cc: ['team@example.com', 'lead@example.com'], fromName: 'The team', priority: 1, replyTo: 'support@example.com', to: ['ada@example.com'] },
    template: { slug: 'welcome', variables: { firstName: 'Ada', siteName: 'Example' } },
  })
  // Scheduled for later, without a template.
  await sendEmail(payload, {
    data: { html: '<p>See you next year</p>', scheduledAt: '2031-01-01T09:00:00.000Z', subject: 'Scheduled', text: 'See you next year', to: 'later@example.com' },
  })
  // Sent right away.
  await sendEmail(payload, {
    data: { to: 'grace@example.com' },
    processImmediately: true,
    template: { slug: 'welcome', variables: { firstName: 'Grace', siteName: 'Example' } },
  })
  // One that gave up after its attempts, and one a worker had picked up, as they are stored.
  await payload.create({
    collection: 'emails',
    data: {
      attempts: 3, error: 'Connection refused', html: '<p>Lost</p>', lastAttemptAt: '2026-11-30T08:00:00.000Z',
      status: 'failed', subject: 'Failed', template: welcome.id, to: ['nobody@example.com'], variables: { firstName: 'Nobody' },
    },
  })
  await payload.create({
    collection: 'emails',
    data: { attempts: 1, html: '<p>Underway</p>', lastAttemptAt: '2026-12-01T08:00:00.000Z', status: 'processing', subject: 'Processing', to: ['busy@example.com'] },
  })

  state.snapshot = await snapshotOf(payload, ['email-templates', 'emails'])
  state.statuses = state.snapshot.emails.map((email) => email.status).sort()
  console.log(`Seeded ${state.snapshot['email-templates'].length} templates and ${state.snapshot.emails.length} emails (${state.statuses.join(', ')})`)
}
