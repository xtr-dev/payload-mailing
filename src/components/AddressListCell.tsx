'use client'

import type { DefaultCellComponentProps } from 'payload'

import { Link, useConfig, useTranslation } from '@payloadcms/ui'
import React from 'react'

import { formatAddressList } from '../utils/formatAddressList.js'

/**
 * List-view cell for the address fields of an email (`to`, `cc`, `bcc`):
 * shows `ada@example.com, bob@example.com` where Payload's own cell prints
 * the stored array as JSON, because it has no cell for a text field that
 * holds several values.
 *
 * An empty value reads `<No To>`, the wording Payload uses for an empty cell.
 * When the column is the first one of the list, the cell is the link to the
 * document, as Payload's cell would be.
 */
export const AddressListCell: React.FC<DefaultCellComponentProps> = ({
  cellData,
  collectionSlug,
  field,
  link,
  linkURL,
  rowData,
  viewType,
}) => {
  const { config } = useConfig()
  const { i18n } = useTranslation()

  // A label can also be a function or a set of translations; the field's name
  // stands in for those.
  const { name, label: fieldLabel } = field as { label?: unknown; name?: string }
  const label = typeof fieldLabel === 'string' ? fieldLabel : (name ?? '')
  const text = formatAddressList(cellData) || i18n.t('general:noLabel', { label })

  if (!link) {
    return <span>{text}</span>
  }

  // `linkURL` is set when the host's `admin.formatDocURL` chose the address.
  const href =
    linkURL ||
    `${config.routes.admin}/collections/${collectionSlug}${viewType === 'trash' ? '/trash' : ''}/${encodeURIComponent(String(rowData?.id))}`

  return (
    <Link href={href} prefetch={false}>
      {text}
    </Link>
  )
}
