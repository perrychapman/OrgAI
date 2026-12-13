import type { ReactElement, Ref } from 'react'
import { useId, useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { ScheduleDraftResult, ScheduleSaveInput, ScheduleUse } from '@shared/types'
import { SCHEDULE_NAME_MAX_CHARS } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../../lib/settingsTarget'
import { showHidden } from '../../lib/hiddenChars'
import { permissionModeName } from '../../lib/runSettings'
import {
  DAY_OPTIONS,
  LIMIT_CHOICES,
  dayChoice,
  dayWords,
  draftCallCost,
  draftModeKey,
  estimateLine,
  limitWords,
  nextRuns,
  runChipText,
  runsPerWeek,
  targetFromValue,
  targetValue,
  targetWords,
  timingWords,
  withDay,
  withLimit,
  withTarget,
  withTime,
  type EstimateState,
  type TargetProject
} from '../../lib/scheduleDraft'
import { CHAT_NO_USES, inTargetProject, useLabels, type LibraryItem } from '../../lib/scheduleLibrary'
import { costFrameText } from '@shared/view/costFormat'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Sentence, SentenceButton } from '../ui/SentenceButton'
import LibraryDialog from './LibraryDialog'
import { UsesChips } from './UsesChips'

/**
 * "Drafted for you" (pages/Schedules.md "Draft card"): the assistant's draft, which is NOT a schedule until Create. Every
 * changeable part shows the value that will be saved: the name, the day / time / runs-as / limit buttons, the uses (from
 * the library pop-up) and, read-only, the permission mode as it will be stored. The summary, notes and prompt are model
 * or main text: plain text only. Create saves through the same schedules.save (and its checks) as a hand-made schedule.
 */
export default function DraftCard({
  draft,
  result,
  original,
  projects,
  items,
  libFailed,
  estimate,
  now,
  creating,
  drafting,
  saveError,
  nameRef,
  onChange,
  onCreate,
  onAgain,
  onEdit,
  onDiscard,
  announce
}: {
  draft: ScheduleSaveInput
  result: Pick<ScheduleDraftResult, 'summary' | 'notes' | 'costUsd' | 'model'>
  /** The draft as main returned it, to tell whether the user changed the timing or the target. */
  original: Pick<ScheduleSaveInput, 'timing' | 'target'>
  projects: readonly TargetProject[]
  items: LibraryItem[] | null
  libFailed: boolean
  estimate: EstimateState
  now: number
  creating: boolean
  /** Draft again is running (the card stays until the new draft replaces it). */
  drafting: boolean
  saveError: string | null
  nameRef: Ref<HTMLInputElement>
  onChange: (next: ScheduleSaveInput) => void
  onCreate: () => void
  onAgain: () => void
  onEdit: () => void
  onDiscard: () => void
  announce: (text: string) => void
}): ReactElement {
  const uid = useId()
  const [libOpen, setLibOpen] = useState(false)
  const team = draft.target.kind === 'team'
  const uses: ScheduleUse[] = draft.uses ?? []
  const day = dayChoice(draft.timing)
  const time = draft.timing.kind === 'daily' ? draft.timing.time : ''
  const runs = nextRuns(draft.timing, now)
  const perWeek = runsPerWeek(draft.timing, now)
  const cost = estimateLine(estimate, perWeek)
  const project = draft.target.kind === 'team' ? projects.find((p) => p.id === (draft.target as { projectId: string }).projectId) : undefined
  const mode = draftModeKey(draft)
  const modeText = mode ? permissionModeName(mode) : team ? `The project's mode${project?.permissionMode ? ` (${permissionModeName(project.permissionMode)})` : ''}` : 'Chat default'
  const notConnected = useLabels(uses, items).filter((l) => l.notConnected)
  // The summary sentence is the model's, written for the drafted day, time and target.
  const changed = JSON.stringify(draft.timing) !== JSON.stringify(original.timing) || targetValue(draft.target) !== targetValue(original.target)
  // L3: uses the target project does not give to its team are left out when it runs; say so on the card too.
  const leftOut = team ? (items ?? []).filter((i) => uses.some((u) => u.kind === i.use.kind && u.libraryId === i.use.libraryId) && inTargetProject(i, draft.target) === false) : []
  const busy = creating || drafting
  const targetGroups = [
    {
      label: 'Chat',
      options: [{ value: 'ask', label: 'One assistant in Chat', disabled: uses.length > 0, description: uses.length > 0 ? 'Remove the library items first: a Chat schedule cannot use them.' : undefined }]
    },
    {
      label: 'Team run',
      options: [
        ...projects.map((p) => ({ value: `team:${p.id}`, label: `The ${p.name} team` })),
        ...(draft.target.kind === 'team' && draft.target.team === 'single' ? [{ value: targetValue(draft.target), label: targetWords(draft.target, projects) }] : [])
      ]
    }
  ]
  const limitGroups = [
    {
      options: [
        { value: '', label: team ? "The project's own limit" : 'No limit of its own' },
        ...LIMIT_CHOICES.map((n) => ({ value: String(n), label: `Stop at ${costFrameText(n)} a run` }))
      ]
    }
  ]
  const connect = (): void => {
    requestAppSettingsSection(APP_SETTINGS_SECTIONS.mcpLibrary)
    useAppStore.getState().setView('appSettings')
    window.dispatchEvent(new Event('orgai:settings-section'))
  }

  return (
    <section className="ui-card is-hero sched-draft motion-enter-lg" aria-labelledby={`${uid}-h`} data-testid="schedules-draft-card">
      <div className="ui-card-h">
        <h2 id={`${uid}-h`}>Drafted for you</h2>
        <span className="ui-card-act sched-draft-by" data-testid="schedules-draft-cost" title={result.model ? `Drafted by ${result.model}` : undefined}>
          by the assistant · {draftCallCost(result.costUsd)}
        </span>
      </div>
      <div className="ui-card-b sched-draft-b">
        <p className="sched-draft-note">This is a draft. Nothing is scheduled until you press Create schedule.</p>
        <input
          ref={nameRef}
          className="input is-title sched-draft-name"
          aria-label="Name"
          value={draft.name}
          maxLength={SCHEDULE_NAME_MAX_CHARS}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
          data-testid="schedules-draft-name"
          autoComplete="off"
        />
        <Sentence label="When and who" testId="schedules-draft-sentence">
          {day !== null ? (
            <>
              Every{' '}
              <SentenceButton slot="Day" value={day} valueLabel={dayWords(day)} groups={[{ options: DAY_OPTIONS.map((o) => ({ value: o.value, label: o.label })) }]} onChange={(v) => onChange({ ...draft, timing: withDay(draft.timing, v as typeof day) })} testId="schedules-draft-day" disabled={busy} />{' '}
              at{' '}
              <SentenceButton
                slot="Time"
                valueLabel={time}
                testId="schedules-draft-time"
                disabled={busy}
                width={200}
                menu={({ close }) => (
                  <label className="sched-time-pop">
                    <span>Time</span>
                    <input
                      type="time"
                      className="input"
                      defaultValue={time}
                      data-testid="schedules-draft-time-input"
                      onChange={(e) => {
                        const next = withTime(draft.timing, e.target.value)
                        if (next !== draft.timing) onChange({ ...draft, timing: next })
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          close()
                        }
                      }}
                    />
                  </label>
                )}
              />
              ,{' '}
            </>
          ) : (
            <>
              <span data-testid="schedules-draft-timing">{timingWords(draft.timing)}</span>,{' '}
            </>
          )}
          <SentenceButton
            slot="Runs as"
            value={targetValue(draft.target)}
            valueLabel={targetWords(draft.target, projects)}
            groups={targetGroups}
            onChange={(v) => {
              const t = targetFromValue(v, draft.target)
              if (!t) return
              const next = withTarget(draft, t, projects)
              onChange(next)
              if (next !== draft) {
                const p = t.kind === 'team' ? projects.find((x) => x.id === t.projectId) : undefined
                const m = draftModeKey(next)
                const words = m ? permissionModeName(m) : t.kind === 'team' ? `the project's own${p?.permissionMode ? ` (${permissionModeName(p.permissionMode)})` : ''}` : 'the Chat default'
                announce(`Runs as ${targetWords(t, projects)}. Permission mode: ${words}.`)
              }
            }}
            testId="schedules-draft-target"
            disabled={busy}
          />{' '}
          <span className={`sched-draft-summary${changed ? ' is-stale' : ''}`} data-testid="schedules-draft-summary">
            {showHidden(result.summary)}
          </span>
          {changed && <span className="sched-hint sched-draft-stale"> (the assistant wrote this before your changes; the buttons show what is saved)</span>}
        </Sentence>
        {day === null && <p className="sched-hint">Change the timing with Edit details.</p>}
        <div className="sched-draft-facts">
          <div>
            <span className="sched-label">Next runs</span>
            <span className="ui-line" data-testid="schedules-draft-next">
              {runs.length === 0 ? (
                <span className="muted">No upcoming runs</span>
              ) : (
                runs.map((at, i) => (
                  <Chip as="span" key={at} tone={i === 0 ? 'accent' : 'neutral'}>
                    {runChipText(at)}
                  </Chip>
                ))
              )}
            </span>
          </div>
          <div>
            <span className="sched-label">Uses</span>
            {team ? (
              <>
                <UsesChips uses={uses} items={items} icons empty="Nothing from your library" testId="schedules-draft-uses" />
                {leftOut.length > 0 && (
                  <span className="sched-hint sched-left-out" data-testid="schedules-draft-left-out">
                    {leftOut.length === uses.length ? 'None of these is' : `${leftOut.length} of these ${leftOut.length === 1 ? 'is' : 'are'}`} in {project ? showHidden(project.name) : 'this project'}, so {leftOut.length === 1 ? 'it is' : 'they are'} left out when it runs.
                  </span>
                )}
                <span>
                  <Button size="sm" onClick={() => setLibOpen(true)} testId="schedules-draft-add" inert={busy}>
                    Add from library
                  </Button>
                </span>
              </>
            ) : (
              <span className="sched-hint" data-testid="schedules-draft-uses-chat">
                {CHAT_NO_USES}
              </span>
            )}
          </div>
          <div>
            <span className="sched-label">Cost</span>
            <span className={cost.known ? 'sched-strong' : 'sched-strong is-unknown'} data-testid="schedules-draft-estimate" title={cost.note || undefined}>
              {cost.text}
            </span>
            {cost.note && !cost.known && <span className="sched-hint">{cost.note}</span>}
            <span>
              <SentenceButton slot="Spending limit" value={typeof draft.budgetUsd === 'number' ? String(draft.budgetUsd) : ''} valueLabel={limitWords(draft.budgetUsd, team)} groups={limitGroups} onChange={(v) => onChange(withLimit(draft, v))} testId="schedules-draft-limit" disabled={busy} />
            </span>
            <span className="sched-hint">Each run spends tokens.</span>
          </div>
          <div>
            <span className="sched-label">Permission mode</span>
            <span data-testid="schedules-draft-mode">{modeText}</span>
            <span className="sched-hint">If a step needs your approval the run waits for you.</span>
          </div>
        </div>
        {notConnected.map((l) => (
          <div key={l.key} className="ui-tile sched-warn" data-testid="schedules-draft-warn">
            <div className="ui-line">
              <strong>{showHidden(l.name)} is not connected yet</strong>
              <span className="sched-gap" />
              <Button size="sm" onClick={connect} testId="schedules-draft-connect">
                Connect {showHidden(l.name)}
              </Button>
            </div>
            <p className="sched-hint">You can create the schedule now. Until {showHidden(l.name)} is connected, its runs cannot use it.</p>
          </div>
        ))}
        {result.notes.length > 0 && (
          <ul className="sched-draft-notes" data-testid="schedules-draft-notes" aria-label="Notes about this draft">
            {result.notes.map((n, i) => (
              <li key={i}>{showHidden(n)}</li>
            ))}
          </ul>
        )}
        <details className="ui-det" data-testid="schedules-draft-prompt">
          <summary>What the assistant will be told</summary>
          <p className="sched-prompt">{showHidden(draft.prompt)}</p>
        </details>
        {saveError && (
          <p className="field-error" role="alert" data-testid="schedules-draft-save-error">
            {saveError}
          </p>
        )}
        <div className="ui-line sched-draft-actions">
          <Button variant="primary" inert={busy} onClick={onCreate} testId="schedules-draft-create" className="sched-spends">
            {creating ? 'Creating…' : 'Create schedule'}
          </Button>
          <Button icon={Sparkles} inert={busy} onClick={onAgain} testId="schedules-draft-again" className="sched-spends" ariaDescribedBy={`${uid}-again`}>
            Draft again
          </Button>
          <span id={`${uid}-again`} className="sr-only">
            Asks the assistant again with the same sentence. It uses the model, and the new draft replaces your changes.
          </span>
          <Button inert={busy} onClick={onEdit} testId="schedules-draft-edit">
            Edit details
          </Button>
          <span className="sched-gap" />
          <Button variant="ghost" inert={creating} onClick={onDiscard} testId="schedules-draft-discard">
            Discard
          </Button>
        </div>
      </div>
      <LibraryDialog
        open={libOpen}
        onClose={() => setLibOpen(false)}
        scheduleName={draft.name}
        target={draft.target}
        projectName={project?.name}
        items={items}
        failed={libFailed}
        uses={uses}
        onChange={(next) => onChange({ ...draft, uses: next })}
      />
    </section>
  )
}

