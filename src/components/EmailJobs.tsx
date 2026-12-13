'use client'

import type { DefaultCellComponentProps, RelationshipFieldClientProps } from 'payload'

import { DefaultCell, RelationshipField, TextInput, useAuth, useFormFields } from '@payloadcms/ui'
import React from 'react'

import { formatJobIds } from '../utils/formatJobIds.js'
import { CellText } from './CellText.js'

/**
 * Whether the logged-in user can read the collection a relationship field
 * points to, which is the jobs collection for the `jobs` field of an email.
 *
 * Payload's own cell and field for a relationship fetch the related
 * documents from the REST API to show their titles. Payload's jobs
 * collection lets nobody read it unless the host says otherwise, so for most
 * users that request is refused: a 403 in the browser console and the server
 * log, and "Untitled - ID: 12" where the job should be. The components below
 * ask this first and only hand over to Payload's when the request will be
 * answered.
 *
 * The permissions are the ones the admin panel already holds for the user,
 * so asking costs no request. An access function that returns a query counts
 * as access, as it does for Payload.
 */
const useCanRead = (field: { relationTo?: unknown }): boolean => {
  const { permissions } = useAuth()
  if (typeof field.relationTo !== 'string') {
    return false
  }
  const read: unknown = permissions?.collections?.[field.relationTo]?.read
  // `true` in the permissions as the admin panel holds them today, and
  // `{ permission: true }` in the form older Payload 3 releases passed on.
  return read === true || (read as { permission?: unknown } | undefined)?.permission === true
}

/**
 * List-view cell for the `jobs` field of an email.
 *
 * For a user who cannot read the jobs collection it shows the ids of the
 * email's jobs, `12` or `15, 12`, taken from the email itself. That tells
 * the reader that the email is queued without asking the server for
 * documents it would refuse. A user who can read the jobs gets Payload's own
 * relationship cell, which shows each job by the title its collection is
 * configured with.
 */
export const EmailJobsCell: React.FC<DefaultCellComponentProps> = (props) => {
  if (useCanRead(props.field as { relationTo?: unknown })) {
    return <DefaultCell {...props} />
  }
  return <CellText {...props} text={formatJobIds(props.cellData)} />
}

/**
 * Form field for the `jobs` field of an email.
 *
 * For a user who cannot read the jobs collection it is a read-only text
 * input with the ids of the email's jobs, read from the form. A user who can
 * read the jobs gets Payload's own relationship field, from which a job can
 * be opened. See `useCanRead` for why the two differ.
 */
export const EmailJobsField: React.FC<RelationshipFieldClientProps> = (props) => {
  const { field, path } = props
  const jobs: unknown = useFormFields(([fields]) => fields?.[path]?.value)

  if (useCanRead(field)) {
    return <RelationshipField {...props} />
  }
  return (
    <TextInput
      description={field.admin?.description}
      label={field.label}
      path={path}
      // The field only reports: the jobs are looked up when the email is
      // read, and a value written to it is ignored.
      readOnly
      value={formatJobIds(jobs)}
    />
  )
}
