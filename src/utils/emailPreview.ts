/**
 * Helpers of the stored-email preview (`EmailPreview`) that do not need a
 * browser, kept apart from the component so they can be unit-tested and
 * imported by server code. Nothing here may import a Node module: the file is
 * part of the client bundle.
 */

/**
 * The shape of a send-time placeholder, `~~send-time.<name>.<32 hex>~~`, as
 * `sendTimePlaceholder` in `sendTimeVariables.ts` writes it. Whether the hex
 * part is a valid signature cannot be checked in the browser, which does not
 * have Payload's secret, so text that only looks like a placeholder matches
 * too. That is acceptable for its one use here, deciding whether to show a
 * hint.
 */
const SEND_TIME_PLACEHOLDER = /~~send-time\.[A-Z_]\w*\.[0-9a-f]{32}~~/i

/** Whether `content` contains something of the shape of a send-time placeholder. */
export const hasSendTimePlaceholder = (content: unknown): boolean =>
  typeof content === 'string' && SEND_TIME_PLACEHOLDER.test(content)

const BASE_TARGET = '<base target="_blank">'

/**
 * A leading doctype, with the whitespace and comments that may come before
 * it. `\s` also matches a byte order mark. Anything else in front of a
 * doctype makes the browser ignore it.
 */
const LEADING_DOCTYPE = /^(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i

/** The start tag of an element whose `target` attribute decides where a click or submit loads. */
const TAG_WITH_TARGET = /<(?:a|area|form)\b[^>]*>/gi

const SELF_TARGET = /\btarget\s*=\s*(["']?)_self\1/gi

/**
 * Returns `html` with `<base target="_blank">` added, the document that the
 * preview frame shows.
 *
 * The frame's sandbox stops a link from navigating the admin panel or opening
 * a window, but not from loading its target inside the frame itself, which
 * would replace the preview and request the URL: for an unsubscribe or
 * one-time sign-in link, that request is the action. With the base element,
 * every link and form without a `target` of its own asks for a new window,
 * which the sandbox refuses, so a click does nothing. A `target="_self"`
 * written on a link or form would override the base element, so it is
 * rewritten to `_blank`. Every other target names another window or the
 * admin panel itself, and the sandbox refuses both.
 *
 * The element goes right after the doctype when the email has one, and at the
 * very start otherwise. Putting it before a doctype would make the browser
 * ignore the doctype and render the email in quirks mode. The parser moves
 * the element into the document's head either way, and it is the first base
 * element with a target, which is the one browsers use.
 */
export const toPreviewDocument = (source: string): string => {
  const html = source.replace(TAG_WITH_TARGET, (tag) => tag.replace(SELF_TARGET, 'target="_blank"'))
  const doctype = LEADING_DOCTYPE.exec(html)
  if (!doctype) {
    return BASE_TARGET + html
  }
  return html.slice(0, doctype[0].length) + BASE_TARGET + html.slice(doctype[0].length)
}
