import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { LearningSnapshot } from '@shared/learning'
import { memoryReview } from '../../lib/projectMemoryView'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Disclosure } from '../ui/Disclosure'

type Change = 'correct'|'forget'

/** Optional, local feedback on this session only. Never fetch the learning
 * ledger when simply visiting History or scrolling through conversations. */
export function HistoryLearning({ projectId, runId, latest }: {
  projectId:string
  runId:string
  latest:boolean
}): ReactElement {
  const [open,setOpen]=useState(false)
  const [snapshot,setSnapshot]=useState<LearningSnapshot>()
  const [message,setMessage]=useState('')
  const [change,setChange]=useState<Change>()
  const [busy,setBusy]=useState(false)
  const epoch=useRef(0)
  const holder=useRef<HTMLDivElement>(null)
  const reload=async (action:'read'|Change) => {
    const version=++epoch.current
    setBusy(true)
    setMessage('')
    try {
      const response=await window.orgai.runs.learning(action==='read' ? {action,projectId} : {action,projectId,runId})
      if (version!==epoch.current) return
      setSnapshot(response)
      const rows=response.entries.filter(e=>e.runId===runId)
      if (action==='correct') setMessage(rows.some(e=>e.outcome==='corrected') ? 'Marked corrected.' : 'Couldn’t save feedback.')
      if (action==='forget') setMessage(rows.length ? 'Couldn’t remove feedback.' : 'Forgot this run’s learning.')
    } catch {
      if (version===epoch.current) setMessage('Couldn’t access run learning. Reopen to retry.')
    } finally {
      if (version===epoch.current) {
        setBusy(false)
        if (action!=='read') requestAnimationFrame(()=>holder.current?.querySelector('button')?.focus())
      }
    }
  }
  useEffect(()=>()=>{ epoch.current++ },[])
  const rows=snapshot?.entries.filter(row=>row.runId===runId && row.memory) ?? []
  const corrected=rows.some(row=>row.outcome==='corrected')
  const toggle=(next:boolean) => {
    if (busy) return
    setOpen(next)
    setSnapshot(undefined)
    if (next) void reload('read')
  }
  return (
    <div ref={holder} className="hist-learning">
      <Disclosure label={latest ? 'Latest session feedback' : 'Run feedback'} open={open}
        onToggle={toggle} headTestId="history-learning-open">
        <div className="hist-learning-body" data-testid="history-learning">
          <div role="status" className="hist-hint">{busy ? 'Loading…' : message ||
            (corrected ? 'Marked corrected.' : !rows.length ? 'No saved checks.' : '')}</div>
          {!!rows.length && (
            <>
              <p className="hist-hint" data-testid="history-learning-check">{memoryReview(rows.flatMap(row=>row.memory ?? []))}</p>
              <div className="hist-learning-actions">
                {!corrected && <Button size="sm" inert={busy} testId="history-learning-correct"
                  onClick={()=>setChange('correct')}>Mark corrected</Button>}
                <Button size="sm" inert={busy} testId="history-learning-forget"
                  onClick={()=>setChange('forget')}>Forget learning</Button>
              </div>
            </>
          )}
        </div>
      </Disclosure>
      <ConfirmDialog open={!!change} title={change==='forget' ? 'Forget this run’s learning?' : 'Mark this run as corrected?'}
        body={<p>{change==='forget' ? 'Removes its checks and performance data. The session stays in History.'
          : 'The lead will revise these checks on similar tasks.'}</p>}
        confirmLabel={change==='forget' ? 'Forget learning' : 'Mark corrected'} danger={change==='forget'}
        confirmTestId="history-learning-confirm" onCancel={()=>setChange(undefined)}
        onConfirm={()=>{ if (change) void reload(change); setChange(undefined) }} />
    </div>
  )
}
