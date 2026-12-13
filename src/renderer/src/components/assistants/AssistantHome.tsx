import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { ChevronRight } from 'lucide-react'
import type { VirtualProjectId } from '@shared/types'
import { ASSISTANT_SCREEN_COPY, recentSessions } from '../../lib/assistantHome'
import { useAppStore } from '../../store/useAppStore'
import { Card } from '../ui/Card'
import { Row } from '../ui/Row'
import { Status } from '../ui/Status'
import { Cost } from '../ui/Cost'
import { Icon } from '../ui/Icon'
import { buttonClass } from '../ui/Button'
import HelperStrip from './HelperStrip'
import mark from '../../assets/brand/mark.svg'

/**
 * The middle of the new-session screen (Chat.md 3 "Home", Helpers.md 2): the greeting, the helpers' strip of what exists,
 * and the recent sessions card. A row opens that conversation in place (openRun: no navigation, the box stays). "All
 * chats" / "All sessions" opens History for this assistant. Titles come from runs: plain text.
 */
export default function AssistantHome({ id, fresh }: { id: VirtualProjectId; fresh: string | null }): ReactElement {
  const copy = ASSISTANT_SCREEN_COPY[id]
  const history = useAppStore((s) => s.historyByProject[id])
  const runs = useAppStore((s) => s.runs)
  const openRun = useAppStore((s) => s.openRun)
  const setView = useAppStore((s) => s.setView)
  const focusComposer = useAppStore((s) => s.focusComposer)
  const { rows, total } = useMemo(() => {
    const byId = new Map((history ?? []).map((h) => [h.id, h]))
    for (const r of Object.values(runs)) if (r.summary.projectId === id) byId.set(r.summary.id, r.summary)
    return recentSessions([...byId.values()], runs, id)
  }, [history, runs, id])

  return (
    <div className="chat-col chat-home-col">
      <div className="chat-hero">
        <img className="chat-mark" src={mark} alt="" width={36} height={36} />
        <h2 className="chat-hi">{copy.greeting}</h2>
        <p className="chat-sentence">{copy.sentence}</p>
      </div>
      {id !== 'quick' && <HelperStrip id={id} />}
      {total > 0 && (
        <Card
          title={copy.recentTitle}
          count={total}
          testId="assistant-recent"
          action={
            <button type="button" className={buttonClass('link', 'sm')} data-testid="assistant-all-sessions" onClick={() => setView('history')}>
              {copy.allLink}
            </button>
          }
        >
          <div className="chat-recent-list">
            {rows.map((row) => (
              <Row
                key={row.key}
                as="button"
                title={row.title}
                meta={row.meta}
                tone={fresh === row.runId ? 'new' : undefined}
                className={fresh === row.runId ? 'chat-recent-new' : undefined}
                testId="assistant-recent-row"
                label={`${row.title}, ${row.word}, ${row.meta}`}
                onClick={() => void openRun(row.runId).then(() => focusComposer())}
                end={
                  <>
                    <Status state={row.state}>{row.word}</Status>
                    <Cost value={row.cost} className="chat-recent-cost" />
                    <Icon icon={ChevronRight} size="sm" />
                  </>
                }
              />
            ))}
          </div>
        </Card>
      )}
    </div>
  )
}
