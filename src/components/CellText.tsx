'use client'

import type { DefaultCellComponentProps } from 'payload'

import { Link, useConfig, useTranslation } from '@payloadcms/ui'
import React from 'react'

/**
 * The content of a list-view cell that shows one line of text, shared by the
 * plugin's cells.
 *
 * An empty text reads `<No To>` for a field labelled "To", the wording
 * Payload uses for an empty cell. When the column is the first one of the
 * list, the text is the link to the document, as it is in Payload's own cell.
 */
export const CellText: React.FC<
  { text: string } & Pick<DefaultCellComponentProps, 'collectionSlug' | 'field' | 'link' | 'linkURL' | 'rowData' | 'viewType'>
> = ({ collectionSlug, field, link, linkURL, rowData, text, viewType }) => {
  const { config } = useConfig()
  const { i18n } = useTranslation()

  // A label can also be a function or a set of translations; the field's name
  // stands in for those.
  const { name, label: fieldLabel } = field as { label?: unknown; name?: string }
  const label = typeof fieldLabel === 'string' ? fieldLabel : (name ?? '')
  const shown = text || i18n.t('general:noLabel', { label })

  if (!link) {
    return <span>{shown}</span>
  }

  // `linkURL` is set when the host's `admin.formatDocURL` chose the address.
  const href =
    linkURL ||
    `${config.routes.admin}/collections/${collectionSlug}${viewType === 'trash' ? '/trash' : ''}/${encodeURIComponent(String(rowData?.id))}`

  return (
    <Link href={href} prefetch={false}>
      {shown}
    </Link>
  )
}
