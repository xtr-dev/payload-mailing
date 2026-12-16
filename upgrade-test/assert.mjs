// Runs with the build installed, on the database the old version filled. Runs twice; the
// second time (`run` is 2) only reads.
import assert from 'node:assert/strict'

import { processEmailById, sendEmail } from '@xtr-dev/payload-mailing'

import { richText } from './seed.mjs'
import { assertSnapshotUnchanged } from './shared.mjs'

export default async ({ payload, run, state }) => {
  assert.deepEqual(state.statuses, ['failed', 'pending', 'pending', 'processing', 'sent'], 'the seed did not store an email in every state')
  if (run === 1) {
    // Every template and email of the old version reads as that version read it.
    const count = await assertSnapshotUnchanged(payload, state.snapshot)
    console.log(`${count} documents of the old version read the same with the build`)

    // An email the old version queued is sent by the build.
    const queued = state.snapshot.emails.find((email) => email.status === 'pending' && !email.scheduledAt)
    await processEmailById(payload, String(queued.id))
    const sent = await payload.findByID({ id: queued.id, collection: 'emails', depth: 0 })
    assert.equal(sent.status, 'sent')
    assert.ok(sent.sentAt, 'the email the old version queued has no send date after the build sent it')
    assert.deepEqual([sent.subject, sent.to, sent.cc, sent.bcc], [queued.subject, queued.to, queued.cc, queued.bcc])

    // A template of the old version still renders, and can be changed.
    const again = await sendEmail(payload, { data: { to: 'linus@example.com' }, processImmediately: true, template: { slug: 'welcome', variables: { firstName: 'Linus', siteName: 'Example' } } })
    assert.equal(again.subject, 'Welcome to Example, Linus')
    assert.match(again.html, /class="branded"[\s\S]*Welcome Linus/)
    const welcome = state.snapshot['email-templates'].find((template) => template.slug === 'welcome')
    const renamed = await payload.update({ id: welcome.id, collection: 'email-templates', data: { subject: 'Hello {{ firstName }}' } })
    assert.deepEqual([renamed.subject, renamed.layout, renamed.variables.length], ['Hello {{ firstName }}', 'branded', 2])

    // A write of each kind.
    const template = await payload.create({ collection: 'email-templates', data: { name: 'After the upgrade', slug: 'after-the-upgrade', content: richText('New', 'Written by the build.'), subject: 'New' } })
    const email = await sendEmail(payload, { data: { to: 'new@example.com' }, template: { slug: template.slug } })
    assert.equal(email.status, 'pending')
    const failed = state.snapshot.emails.find((candidate) => candidate.status === 'failed')
    const retried = await payload.update({ id: failed.id, collection: 'emails', data: { attempts: 0, error: null, status: 'pending' } })
    assert.equal(retried.status, 'pending')
    await payload.delete({ id: email.id, collection: 'emails' })
    state.created = { template: template.id }
    return
  }
  // What the first run wrote is still there, and the emails nobody touched are unchanged.
  assert.equal((await payload.findByID({ id: state.created.template, collection: 'email-templates', depth: 0 })).slug, 'after-the-upgrade')
  const untouched = { emails: state.snapshot.emails.filter((email) => email.status === 'processing' || email.scheduledAt || email.status === 'sent') }
  await assertSnapshotUnchanged(payload, untouched)
}
