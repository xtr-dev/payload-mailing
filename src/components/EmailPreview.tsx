'use client'

import { useFormFields } from '@payloadcms/ui'
import React from 'react'

import { hasSendTimePlaceholder, toPreviewDocument } from '../utils/emailPreview.js'

export interface EmailPreviewProps {
  /**
   * Path in the form of the field that holds the HTML body. Defaults to
   * `html`. For a field inside a group, give the whole path (`mail.html`).
   */
  htmlField?: string
  /**
   * Path in the form of the field that holds the plain-text body, shown when
   * the HTML body is empty. Defaults to `text`.
   */
  textField?: string
}

const frameStyle: React.CSSProperties = {
  background: 'var(--theme-elevation-50, #fff)',
  border: '1px solid var(--theme-elevation-150, #ddd)',
  borderRadius: 4,
  overflow: 'hidden',
}

const noteStyle: React.CSSProperties = { fontSize: '0.8rem', margin: '0.5rem 0 0', opacity: 0.75 }

const asText = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * Shows the HTML body of the document that is open in the admin panel, the
 * way a mail client would render it. Used by the plugin on the emails
 * collection, and usable on any collection with an HTML and a text field
 * (see `emailPreviewField`).
 *
 * The body is read from the form, so the component needs no endpoint and
 * works for every user who can open the document. Nothing is rendered or
 * filled in: a stored email still has its send-time placeholders, and they
 * are shown as stored, with a hint below the frame.
 *
 * The HTML goes into an iframe with an empty `sandbox`, which gives it an
 * origin of its own and no scripts, forms, popups or navigation of the admin
 * panel. Remote images and stylesheets are loaded, as a mail client would.
 *
 * With an empty HTML body the plain-text body is shown instead, and a short
 * note when both are empty.
 */
export const EmailPreview: React.FC<EmailPreviewProps> = ({ htmlField = 'html', textField = 'text' }) => {
  const html = asText(useFormFields(([fields]) => fields?.[htmlField]?.value))
  const text = asText(useFormFields(([fields]) => fields?.[textField]?.value))

  let body: React.ReactNode
  if (html.trim()) {
    body = (
      <div style={frameStyle}>
        <iframe
          // Empty sandbox: the markup is rendered without scripts, forms,
          // popups, top navigation or access to the admin panel's origin.
          sandbox=""
          srcDoc={toPreviewDocument(html)}
          style={{ border: 0, display: 'block', height: 480, width: '100%' }}
          title="Email HTML preview"
        />
      </div>
    )
  } else if (text.trim()) {
    body = (
      <div style={frameStyle}>
        <pre
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: '0.8rem',
            margin: 0,
            maxHeight: 480,
            overflow: 'auto',
            padding: '0.75rem',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {text}
        </pre>
      </div>
    )
  } else {
    body = <p style={{ ...noteStyle, marginTop: 0 }}>This email has no HTML or text body.</p>
  }

  return (
    <div className="field-type" style={{ marginBottom: '1.5rem' }}>
      <h4 style={{ margin: '0 0 0.5rem' }}>Preview</h4>
      {body}
      {hasSendTimePlaceholder(html.trim() ? html : text) && (
        <p style={noteStyle}>
          <code>~~send-time.name.…~~</code> stands for a send-time variable. Its value is filled in when the email
          is sent and is not stored.
        </p>
      )}
    </div>
  )
}

export default EmailPreview
