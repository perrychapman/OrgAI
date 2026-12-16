import type { CSSProperties, ReactElement } from 'react'
import { boardMark, kindSeries } from '../../lib/knowledgeBoard'
import '../../styles/knowledge-mark.css'

/**
 * A kind's colour and shape as a 10 px decorative mark (the kit's `.og-kdot`, FOUNDATIONS 2.4): list rows, the details
 * card head, "Linked to" rows, the graph's kind chips and hover card, the run Knowledge tab. The five drawn kinds take
 * the chart series (lib/knowledgeBoard.ts `kindSeries`); a kind that shares a colour keeps its ring or ring-and-dot
 * shape. Decorative: the kind's name always sits beside it.
 */
export function KindMark({ kind }: { kind: string }): ReactElement {
  return <span className="knowledge-kind-mark" data-testid="knowledge-kind-mark" data-mark={boardMark(kind)} aria-hidden="true" style={{ '--kind-color': kindSeries(kind) } as CSSProperties} />
}
