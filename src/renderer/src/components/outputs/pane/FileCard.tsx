import type { ReactElement } from 'react'
import type { RunOutput } from '@shared/types'
import { extBadgeText, formatBytes, kindLabel } from '../../../lib/outputs'
import { factKey } from '../../../lib/outputViewTools'
import { showHidden } from '../../../lib/hiddenChars'
import { useOutputFact } from '../outputFacts'
import '../../../styles/file-card.css'

export function FileCard({ output, showing = false, testId, onOpen }: {
  output: RunOutput
  showing?: boolean
  testId?: string
  onOpen(keyboard: boolean): void
}): ReactElement {
  const fact = useOutputFact(factKey(output))
  return (
    <button type="button" className="output-file-card" data-testid={testId} data-output-id={output.id} aria-current={showing || undefined} onClick={(e) => onOpen(e.detail === 0)}>
      <span aria-hidden="true" className="output-file-ext">{extBadgeText(output.fileName).replace(/^\./, '').toUpperCase() || 'File'}</span>
      <span className="output-file-card-copy"><strong>{showHidden(output.title)}</strong><span>{kindLabel(output.kind)} · {fact ?? formatBytes(output.bytes)} · v{output.version ?? 1}</span></span>
      <span className="output-file-card-state">{showing ? 'Showing' : 'Open'}</span>
    </button>
  )
}
