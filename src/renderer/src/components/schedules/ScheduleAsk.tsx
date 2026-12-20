import type { ReactElement } from 'react'
import { useId } from 'react'
import { Sparkles } from 'lucide-react'
import type { ScheduleTarget } from '@shared/types'
import { DRAFT_TEXT_MAX_CHARS } from '@shared/types'
import { draftKeyAction, targetFromValue, targetValue, type TargetProject } from '../../lib/scheduleDraft'
import { Button } from '../ui/Button'
import { Selector } from '../ui/Selector'
import { VoiceInput } from '../voice/VoiceInput'

/**
 * The ask box (pages/Schedules.md "Ask box"): describe a schedule, choose who runs it (the model never picks the target),
 * then Draft schedule (or Ctrl+Enter, first keydown only) or Write it myself. The hint says before the press that a draft
 * uses the model and that nothing is scheduled until Create. One draft at a time: the button is busy while one runs.
 */
export default function ScheduleAsk({
  text,
  onText,
  target,
  onTarget,
  projects,
  drafting,
  onDraft,
  onWrite
}: {
  text: string
  onText: (v: string) => void
  target: ScheduleTarget
  onTarget: (t: ScheduleTarget) => void
  projects: readonly TargetProject[]
  drafting: boolean
  onDraft: () => void
  onWrite: () => void
}): ReactElement {
  const uid = useId()
  const empty = text.trim().length === 0
  const groups = [
    { label: 'Chat', options: [{ value: 'ask', label: 'One assistant in Chat' }] },
    ...(projects.length > 0 ? [{ label: 'Team run', options: projects.map((p) => ({ value: `team:${p.id}`, label: `The ${p.name} team` })) }] : [])
  ]
  return (
    <div className="ui-composer sched-ask" data-testid="schedules-ask">
      <textarea
        rows={2}
        aria-label="Describe a schedule"
        aria-describedby={`${uid}-hint`}
        placeholder="Describe what should happen and when"
        value={text}
        maxLength={DRAFT_TEXT_MAX_CHARS}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          const a = draftKeyAction({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, repeat: e.repeat, isComposing: e.nativeEvent.isComposing })
          if (!a) return
          e.preventDefault()
          if (a === 'draft' && !empty && !drafting) onDraft()
        }}
        data-testid="schedules-ask-input"
      />
      <div className="sched-ask-foot">
        <p className="sched-hint" id={`${uid}-hint`} data-testid="schedules-ask-hint">
          Nothing is scheduled until you create it. Drafting asks the assistant, so it uses the model and costs a little.
        </p>
        <div className="ui-line sched-ask-actions">
          <VoiceInput key={targetValue(target)} value={text} onChange={onText} disabled={drafting} maxLength={DRAFT_TEXT_MAX_CHARS} />
          <Selector label="Runs as" value={targetValue(target)} groups={groups} onChange={(v) => {
            const t = targetFromValue(v)
            if (t) onTarget(t)
          }} compact testId="schedules-ask-target" menuTestId="schedules-ask-target-menu" disabled={drafting} />
          <Button onClick={onWrite} testId="schedules-write">
            Write it myself
          </Button>
          <Button variant="primary" icon={Sparkles} disabled={empty} inert={drafting} onClick={onDraft} testId="schedules-draft" className="sched-spends" title="Uses the model: it costs a little. Ctrl+Enter in the box does the same.">
            {drafting ? 'Drafting…' : 'Draft schedule'}
          </Button>
        </div>
      </div>
    </div>
  )
}
