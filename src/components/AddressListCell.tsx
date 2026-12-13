'use client'

import type { DefaultCellComponentProps } from 'payload'

import React from 'react'

import { formatAddressList } from '../utils/formatAddressList.js'
import { CellText } from './CellText.js'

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
export const AddressListCell: React.FC<DefaultCellComponentProps> = (props) => (
  <CellText {...props} text={formatAddressList(props.cellData)} />
)
