import type { UIField } from 'payload'

export interface EmailPreviewFieldOptions {
  /** Path of the field with the HTML body. Defaults to `html`. */
  htmlField?: string
  /** Name of the preview field itself. Defaults to `htmlPreview`. */
  name?: string
  /** Path of the field with the plain-text body, shown when the HTML is empty. Defaults to `text`. */
  textField?: string
}

/** Name of the preview field the plugin adds to the emails collection. */
export const EMAIL_PREVIEW_FIELD_NAME = 'htmlPreview'

/**
 * Import-map path of the preview component. A host that uses the field has
 * this entry in its import map after `payload generate:importmap`.
 */
export const EMAIL_PREVIEW_COMPONENT = '@xtr-dev/payload-mailing/client#EmailPreview'

/**
 * A `ui` field that shows the rendered HTML body of the open document in a
 * sandboxed frame, for any collection that stores mail. The plugin puts it on
 * its own emails collection. A `ui` field stores nothing, so adding it needs
 * no migration.
 *
 * @example
 * // A collection of captured mail whose body fields are `body` and `plain`
 * fields: [
 *   emailPreviewField({ htmlField: 'body', textField: 'plain' }),
 *   { name: 'body', type: 'textarea' },
 *   { name: 'plain', type: 'textarea' },
 * ]
 */
export const emailPreviewField = (options: EmailPreviewFieldOptions = {}): UIField => {
  const clientProps: Record<string, string> = {}
  if (options.htmlField) {
    clientProps.htmlField = options.htmlField
  }
  if (options.textField) {
    clientProps.textField = options.textField
  }
  return {
    name: options.name || EMAIL_PREVIEW_FIELD_NAME,
    type: 'ui',
    admin: {
      components: {
        Field: Object.keys(clientProps).length > 0
          ? { clientProps, path: EMAIL_PREVIEW_COMPONENT }
          : EMAIL_PREVIEW_COMPONENT,
      },
      // The list view has no form to read the body from.
      disableListColumn: true,
    },
  }
}
