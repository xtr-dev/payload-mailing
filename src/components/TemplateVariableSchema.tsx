'use client'

import { toast, useAllFormFields, useConfig, useDocumentInfo } from '@payloadcms/ui'
import React, { useEffect, useMemo, useRef, useState } from 'react'

import type { TemplateSchemas, TemplateSchemaWarning, TemplateVariableSchema as VariableSchema } from '../utils/variableSchema.js'

export interface TemplateVariableSchemaProps {
  /** `skipped` when the app's template engine is not LiquidJS. */
  checks: 'liquidjs' | 'skipped'
  /** The engine the app uses, named in the note when checks are skipped. */
  engine: string
  mode: 'block' | 'warn'
  schemas: TemplateSchemas
}

type FormFields = Record<string, { value?: unknown } | undefined>

type CheckResult =
  | { error: string; status: 'error' }
  | { status: 'checked' | 'none' | 'skipped'; warnings: TemplateSchemaWarning[] }

interface Row {
  description?: string
  path: string
  required: boolean
  type: string
}

// The same rule as the slug field's hook, so the panel finds the schema while
// the slug is still being typed.
const normalizeSlug = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')

const typeLabel = (schema: VariableSchema): string =>
  schema.type === 'array' ? `array of ${typeLabel(schema.items)}` : schema.type

/** One row per variable, with the fields of objects (also inside arrays) below their parent. */
const toRows = (variables: { [name: string]: VariableSchema }, prefix = ''): Row[] =>
  Object.entries(variables).flatMap(([name, schema]) => {
    const path = `${prefix}${name}`
    const row: Row = { type: typeLabel(schema), description: schema.description, path, required: Boolean(schema.required) }
    if (schema.type === 'object') {
      return [row, ...toRows(schema.fields, `${path}.`)]
    }
    if (schema.type === 'array' && schema.items.type === 'object') {
      return [row, ...toRows(schema.items.fields, `${path}[].`)]
    }
    return [row]
  })

const cell: React.CSSProperties = {
  borderBottom: '1px solid var(--theme-elevation-100, #eee)',
  padding: '0.4rem 0.6rem',
  textAlign: 'left',
  verticalAlign: 'top',
}

/**
 * The template editor's panel for a slug with a code schema (the plugin's
 * `templates` option): the variables a send provides, with their types and
 * descriptions, and the warnings of the schema check, which the server makes
 * with LiquidJS's analysis as the template is edited. After a save that left
 * warnings, a toast points at them.
 *
 * Renders nothing for a slug without a schema, so such templates look as
 * they did before.
 */
export const TemplateVariableSchema: React.FC<TemplateVariableSchemaProps> = ({ checks, engine, mode, schemas }) => {
  const [fields] = useAllFormFields() as unknown as [FormFields, unknown]
  const { config } = useConfig()
  const { savedDocumentData } = useDocumentInfo() as { savedDocumentData?: unknown }

  const slugValue = fields?.slug?.value
  const slug = typeof slugValue === 'string' ? normalizeSlug(slugValue) : ''
  const schema = slug && Object.prototype.hasOwnProperty.call(schemas ?? {}, slug) ? schemas[slug] : undefined

  const content = fields?.content?.value
  const subject = fields?.subject?.value
  const layout = fields?.layout?.value

  const [result, setResult] = useState<CheckResult | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const apiBase = `${config?.serverURL || ''}${config?.routes?.api || '/api'}`
  const inputKey = useMemo(() => JSON.stringify({ slug, content, layout, subject }), [content, layout, slug, subject])

  useEffect(() => {
    if (!schema || checks !== 'liquidjs') {
      setResult(null)
      return
    }
    const timer = setTimeout(() => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      fetch(`${apiBase}/mailing/check-template-variables`, {
        body: JSON.stringify({ slug, content, layout, subject }),
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
        signal: controller.signal,
      })
        .then(async (response) => {
          // A user who may only read templates gets no check, just the list.
          if (response.status === 403) {
            setResult(null)
            return
          }
          if (!response.ok) {
            const body = (await response.json().catch(() => ({}))) as { error?: string }
            setResult({ error: body.error || `Check failed (${response.status})`, status: 'error' })
            return
          }
          setResult((await response.json()) as CheckResult)
        })
        .catch((error: Error) => {
          if (error.name !== 'AbortError') {
            setResult({ error: error.message, status: 'error' })
          }
        })
    }, 400)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputKey, checks, Boolean(schema)])

  useEffect(() => () => abortRef.current?.abort(), [])

  const warnings = result && 'warnings' in result ? result.warnings : []

  // Tell the editor once per save when the saved template has warnings. The
  // saved document is checked itself, because the live check above can lag
  // behind a quick fix followed by a save.
  const firstSave = useRef(true)
  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false
      return
    }
    const saved = savedDocumentData as Record<string, unknown> | undefined
    if (!saved || !schema || checks !== 'liquidjs') {
      return
    }
    fetch(`${apiBase}/mailing/check-template-variables`, {
      body: JSON.stringify({ slug: saved.slug, content: saved.content, layout: saved.layout, subject: saved.subject }),
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    })
      .then((response) => (response.ok ? (response.json() as Promise<CheckResult>) : null))
      .then((saved) => {
        const found = saved && 'warnings' in saved ? saved.warnings : []
        if (found.length > 0) {
          toast.warning(`Saved with variable warnings: ${found.map((warning) => warning.message).join(' ')}`)
        }
      })
      .catch(() => {
        // The panel shows the live check; a failed recheck only skips the toast.
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedDocumentData])

  if (!schema) {
    return null
  }

  const rows = toRows(schema.variables)

  return (
    <div className="field-type" data-testid="template-variable-schema" style={{ marginBottom: '1.5rem' }}>
      <h4 style={{ margin: '0 0 0.25rem' }}>Variables from code</h4>
      <p style={{ fontSize: '0.85rem', margin: '0 0 0.75rem', opacity: 0.8 }}>
        Every send of &quot;{slug}&quot; provides these variables, and a send without the required ones is refused. The
        Variables list below is not used for this slug.
      </p>

      <table style={{ borderCollapse: 'collapse', fontSize: '0.85rem', width: '100%' }}>
        <thead>
          <tr>
            <th style={cell}>Variable</th>
            <th style={cell}>Type</th>
            <th style={cell}>Required</th>
            <th style={cell}>Description</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.path}>
              <td style={cell}>
                <code>{row.path}</code>
              </td>
              <td style={cell}>{row.type}</td>
              <td style={cell}>{row.required ? 'Yes' : 'No'}</td>
              <td style={cell}>{row.description || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {checks === 'skipped' && (
        <p data-testid="template-variable-schema-skipped" style={{ fontSize: '0.85rem', margin: '0.75rem 0 0', opacity: 0.8 }}>
          This app renders templates with {engine}, so the template is not checked against these variables. The checks
          need the default LiquidJS engine. Sends are still checked.
        </p>
      )}

      {result?.status === 'error' && (
        <p style={{ fontSize: '0.85rem', margin: '0.75rem 0 0', opacity: 0.8 }}>
          The template could not be checked: {result.error}
        </p>
      )}

      {warnings.length > 0 && (
        <div
          data-testid="template-variable-schema-warnings"
          role="status"
          style={{
            background: 'var(--theme-warning-100, #fff8e1)',
            border: '1px solid var(--theme-warning-250, #f0d58c)',
            borderRadius: 4,
            fontSize: '0.85rem',
            marginTop: '0.75rem',
            padding: '0.5rem 0.75rem',
          }}
        >
          <strong>
            {mode === 'block'
              ? 'Fix these before saving. The template cannot be saved while they remain:'
              : 'Check these. The template can still be saved:'}
          </strong>
          <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.25rem' }}>
            {warnings.map((warning) => (
              <li key={`${warning.kind}:${warning.path}`}>{warning.message}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
