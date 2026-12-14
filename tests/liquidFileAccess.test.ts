import type { Payload } from 'payload'

import { createLocalReq } from 'payload'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { previewTemplateHandler } from '../src/endpoints/previewTemplate.js'
import { templateSchemaCheckHandler } from '../src/endpoints/templateSchemaCheck.js'
import { sendEmail } from '../src/index.js'
import { startApp } from './helpers.js'

/**
 * A template is written by an editor in the admin panel, so LiquidJS must not
 * read files: `{% render %}`, `{% include %}` and `{% layout %}` would
 * otherwise put any file under the server's working directory (README.md
 * here, .env in a real app) into a preview or a sent email.
 */

// The first line of README.md, which sits in the working directory of the tests.
const FILE_TEXT = '# Payload Mailing'

const lexical = (text: string) => ({
  root: {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [{ type: 'text', detail: 0, format: 0, mode: 'normal', style: '', text, version: 1 }],
        direction: 'ltr',
        format: '',
        indent: 0,
        version: 1,
      },
    ],
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
  },
})

const TAGS = ["{% render 'README.md' %}", "{% include 'README.md' %}", "{% layout 'README.md' %}x{% endlayout %}"]

for (const strictTemplates of [false, true]) {
  describe(`file tags in templates (strictTemplates: ${strictTemplates})`, () => {
    let payload: Payload

    beforeAll(async () => {
      ;({ payload } = await startApp({
        name: `liquid_fs_${strictTemplates ? 'strict' : 'loose'}`,
        plugin: {
          collections: { templates: { access: { create: () => true, read: () => true, update: () => true } } },
          strictTemplates,
          templates: { leak: { variables: {} } },
        },
      }))
    })

    afterAll(async () => {
      await payload?.destroy()
    })

    test.each(TAGS)('%s does not read the file in a send', async (tag) => {
      const slug = `t${TAGS.indexOf(tag)}`
      await payload.create({ collection: 'email-templates', data: { name: slug, slug, content: lexical(tag), subject: tag } })
      const attempt = sendEmail(payload, { data: { to: 'ada@example.com' }, template: { slug } })
      if (strictTemplates) {
        await expect(attempt).rejects.toThrow(/not available in email templates/)
      } else {
        const email = await attempt
        expect(`${email.subject}${email.html}${email.text}`).not.toContain(FILE_TEXT)
      }
    })

    test.each(TAGS)('%s does not read the file in the preview', async (tag) => {
      const req = await createLocalReq({ user: { id: 1, collection: 'users' } as never }, payload)
      req.data = { content: lexical(tag), subject: tag, variables: {} }
      const response = await previewTemplateHandler(req)
      const body = await response.text()
      expect(body).not.toContain(FILE_TEXT)
      if (strictTemplates) {
        expect(response.status).toBe(422)
        expect(body).toMatch(/not available in email templates/)
      }
    })

    test.each(TAGS)('%s is reported by the check endpoint without reading the file', async (tag) => {
      const req = await createLocalReq({ user: { id: 1, collection: 'users' } as never }, payload)
      req.data = { slug: 'leak', content: lexical(tag), subject: '' }
      const response = await templateSchemaCheckHandler(req)
      const body = (await response.json()) as { error?: string; status: string }
      expect(body.status).toBe('error')
      expect(body.error).toMatch(/not available in email templates/)
      expect(body.error).not.toMatch(/README|ENOENT|lookup/)
    })
  })
}
