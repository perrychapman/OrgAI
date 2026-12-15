import type { ReactElement } from 'react'
import type { RunOutput } from '@shared/types'
import { extBadgeText } from '../../../lib/outputs'
import { rowMetaLine } from '../../../lib/outputsList'
import '../../../styles/file-card.css'

export function FileCard({ output, showing = false, testId, onOpen }: {
  output: RunOutput
  showing?: boolean
  testId?: string
  onOpen(keyboard: boolean): void
}): ReactElement {
  return (
    <button type="button" className="output-file-card" data-testid={testId} data-output-id={output.id} aria-current={showing || undefined} onClick={(e) => onOpen(e.detail === 0)}>
      <span aria-hidden="true" className="output-file-ext">{extBadgeText(output.fileName).replace(/^\./, '').toUpperCase() || 'File'}</span>
      <span className="output-file-card-copy"><strong>{output.title}</strong><span>{rowMetaLine(output)}</span></span>
      <span className="output-file-card-state">{showing ? 'Showing' : 'Open'}</span>
    </button>
  )
}
