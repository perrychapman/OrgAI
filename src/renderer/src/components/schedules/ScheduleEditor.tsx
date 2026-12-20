import type { ReactElement } from 'react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PermissionMode, Schedule, ScheduleSaveInput, ScheduleUse } from '@shared/types'
import { SCHEDULE_NAME_MAX_CHARS, SCHEDULE_PROMPT_MAX_CHARS, isVirtualProjectId } from '@shared/types'
import { describeScheduleTiming } from '@shared/schedule'
import { formatDateTime, formatFullDateTime } from '@shared/view/dates'
import {
  SCHEDULE_APPROVAL_NOTE,
  SCHEDULE_UNATTENDED_NOTE,
  TIMING_PRESETS,
  formNextRuns,
  formProblems,
  formTiming,
  formToSaveInput,
  newScheduleForm,
  schedulePermissionChoices,
  scheduleToForm,
  type FormField,
  type ScheduleForm,
  type TimingPreset
} from '@shared/view/schedules'
import { useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { scrollWithin } from '../../lib/scrollWithin'
import { CHAT_CHANGES_SWITCH, chatChangesHint } from '../../lib/chatPermissions'
import { adapterOfModel, isWideningMode, permissionModeHelp, permissionModeName, scheduleWideningConfirmOptions, type RunModel } from '../../lib/runSettings'
import { shortScheduleName, type ScheduleSeed } from '../newRun/newRunData'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Textarea } from '../ui/Textarea'
import { Checkbox } from '../ui/Checkbox'
import { Switch } from '../ui/Switch'
import { useConfirm } from '../ui/ConfirmDialog'
import { StartModelControl } from '../runSettings/StartModelControl'
import { CHAT_NO_USES, USES_LEFT_OUT_NOTE } from '../../lib/scheduleLibrary'
import LibraryDialog from './LibraryDialog'
import { UsesChips } from './UsesChips'
import { useScheduleLibrary } from './useScheduleLibrary'
import '../../styles/schedules.css'

/** Weekday checkboxes, Monday first like a work week (values are Date.getDay()). */
const WEEKDAYS: readonly { value: number; label: string }[] = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' }
]
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const sameUses = (a: readonly ScheduleUse[] | undefined, b: readonly ScheduleUse[]): boolean =>
  (a ?? []).length === b.length && (a ?? []).every((u, i) => u.kind === b[i].kind && u.libraryId === b[i].libraryId)

/** A drafted save input as a stored schedule's shape, so the editor reads it with the same scheduleToForm as Edit. */
function draftAsSchedule(d: ScheduleSaveInput, now: number): Schedule {
  return {
    id: '',
    name: d.name,
    prompt: d.prompt,
    target: d.target,
    timing: d.timing,
    enabled: true,
    missed: d.missed ?? 'run-once',
    ...(d.modelSelection ? { modelSelection: d.modelSelection } : {}),
    ...(d.permissionMode ? { permissionMode: d.permissionMode } : {}),
    ...(typeof d.budgetUsd === 'number' ? { budgetUsd: d.budgetUsd } : {}),
    state: 'active',
    createdAt: now,
    updatedAt: now,
    createdBy: 'user',
    consecutiveFailures: 0,
    unread: 0
  }
}

const FIELD_TEST_ID: Record<FormField, string> = {
  name: 'schedule-field-name',
  prompt: 'schedule-field-prompt',
  project: 'schedule-field-project',
  folder: 'schedule-field-folder',
  timing: 'schedule-field-preset',
  permission: 'schedule-field-permission',
  budget: 'schedule-field-budget'
}

/** The input a timing problem is about, per preset (M3): the time, count, date or cron field, else Repeat. */
const TIMING_FIELD: Record<TimingPreset, string> = {
  daily: 'schedule-field-time',
  weekdays: 'schedule-field-time',
  weekly: 'schedule-field-day-1',
  every: 'schedule-field-every',
  once: 'schedule-field-once-date',
  custom: 'schedule-field-cron'
}

/**
 * Create or edit one schedule (docs/design/schedules.md section 5) in the shared Dialog. Problems show after the first
 * Save attempt (timing problems show at once, the next runs depend on them); Save focuses the first invalid field.
 * A permission mode wider than the target's own mode is confirmed first, like the New run page. Saving never runs it.
 */
export default function ScheduleEditor({
  open,
  editing,
  initial,
  draft,
  onClose,
  onSaved
}: {
  open: boolean
  /** The schedule being edited; null = a new one. */
  editing: Schedule | null
  /** A new schedule's starting values (the New run page's "Save as a schedule instead"). Ignored when editing. */
  initial?: ScheduleSeed
  /** A new schedule from the Schedules page's draft card ("Edit details"); wins over `initial`. Ignored when editing. */
  draft?: ScheduleSaveInput
  onClose: () => void
  onSaved: (saved: Schedule, created: boolean) => void
}): ReactElement {
  const allProjects = useAppStore((s) => s.projects)
  const projects = useMemo(() => allProjects.filter((p) => !isVirtualProjectId(p.id)), [allProjects])
  const selected = useAppStore((s) => s.selectedProjectId)
  const [form, setForm] = useState<ScheduleForm>(() => newScheduleForm({ now: Date.now() }))
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [uses, setUses] = useState<ScheduleUse[]>([])
  const [libOpen, setLibOpen] = useState(false)
  const library = useScheduleLibrary()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const bodyRef = useRef<HTMLDivElement>(null)
  const uid = useId()
  const id = (name: string): string => `${uid}-${name}`

  // A fresh form each time the dialog opens. A layout effect: the form is filled before the browser paints the opened
  // dialog, so no frame (and no read by a script or a screen reader) ever sees it empty before the seed from New run lands.
  useLayoutEffect(() => {
    if (!open) return
    const t = Date.now()
    setNow(t)
    const pid = selected && !isVirtualProjectId(selected) && projects.some((p) => p.id === selected) ? selected : projects[0]?.id
    const start = initial?.projectId && projects.some((p) => p.id === initial.projectId) ? initial.projectId : pid
    const prompt = initial?.prompt?.slice(0, SCHEDULE_PROMPT_MAX_CHARS) ?? ''
    if (!editing && draft) {
      const { id: _id, loadedUpdatedAt: _loaded, ...fromDraft } = scheduleToForm(draftAsSchedule(draft, t), t)
      setForm(fromDraft)
    } else
    setForm(
      editing
        ? scheduleToForm(editing, t)
        : {
            ...newScheduleForm({ projectId: start, now: t }),
            ...(prompt ? { prompt, name: (initial?.name?.trim() || shortScheduleName(prompt)).slice(0, SCHEDULE_NAME_MAX_CHARS) } : {}),
            ...(initial?.single ? { single: true } : {}),
            // New run's settings a schedule can hold ride along (never Bypass: the seed already dropped it).
            ...(initial?.model ? { model: initial.model } : {}),
            ...(initial?.permissionMode ? { permissionMode: initial.permissionMode } : {}),
            ...(typeof initial?.budgetUsd === 'number' ? { budget: String(initial.budgetUsd) } : {})
          }
    )
    setUses([...(editing ? (editing.uses ?? []) : (draft?.uses ?? []))])
    setTried(false)
    setSaveError(null)
    setPickError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, draft])

  // A save refusal sits under the last field: bring it into view inside the dialog body (small windows).
  useEffect(() => {
    if (!saveError) return
    const el = bodyRef.current?.querySelector<HTMLElement>('[data-testid="schedule-save-error"]')
    if (el) scrollWithin(el, 'nearest')
  }, [saveError])

  // The next runs stay current while the dialog is open.
  useEffect(() => {
    if (!open) return undefined
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [open])

  const set = <K extends keyof ScheduleForm>(key: K, value: ScheduleForm[K]): void => setForm((f) => ({ ...f, [key]: value }))
  const problems = formProblems(form, now)
  const shown = (field: FormField): string | undefined => (tried || field === 'timing' ? problems[field] : undefined)
  const timing = formTiming(form)
  const nextRuns = formNextRuns(form, now)
  const project = form.targetKind === 'team' ? projects.find((p) => p.id === form.projectId) : undefined
  const baselineMode: PermissionMode = project?.permissionMode ?? 'default'
  const modeChoices = schedulePermissionChoices(form.targetKind)
  // Switching the target drops a mode the new target does not accept (Chat runs take fewer modes than team runs).
  const setTarget = (kind: ScheduleForm['targetKind']): void =>
    setForm((f) => ({ ...f, targetKind: kind, permissionMode: f.permissionMode && !schedulePermissionChoices(kind).includes(f.permissionMode) ? '' : f.permissionMode }))
  const mockProject = project?.provider.id === 'mock'
  const picked: RunModel | null = form.model
    ? { model: form.model.model, connection: form.model.connection, adapter: adapterOfModel(form.model.model, form.model.connection, undefined, mockProject), label: form.model.model }
    : null

  const browse = async (): Promise<void> => {
    setPickError(null)
    try {
      const dir = await window.orgai.projects.pickDirectory()
      if (dir) set('folder', dir)
    } catch (e) {
      setPickError(cleanIpcError(e, 'Could not open the folder chooser.'))
    }
  }

  /** Focus the field a problem is about; with nothing to focus (no projects yet) the problem is shown as the save error. */
  const focusField = (field: FormField, problem: string): void => {
    const q = (tid: string): HTMLElement | null | undefined => bodyRef.current?.querySelector<HTMLElement>(`[data-testid="${tid}"]`)
    const el = (field === 'timing' ? q(TIMING_FIELD[form.preset]) : null) ?? q(FIELD_TEST_ID[field])
    if (el) requestAnimationFrame(() => el.focus())
    else setSaveError(problem)
  }

  const save = async (): Promise<void> => {
    setTried(true)
    setSaveError(null)
    const t = Date.now()
    setNow(t)
    const result = formToSaveInput(form, t, editing ?? undefined)
    if (!result.ok) {
      if (result.field) focusField(result.field, result.problem)
      else setSaveError(result.problem)
      return
    }
    // Uses (library skills and tools) are a team schedule's only: main refuses them on a Chat schedule.
    if (form.targetKind === 'team') {
      if (!editing) {
        if (uses.length > 0) result.value.uses = uses
      } else if (!sameUses(editing.uses, uses)) result.value.uses = uses.length > 0 ? uses : null
    } else if (editing && (editing.uses ?? []).length > 0) result.value.uses = null
    // A mode that asks less than the target's own is standing consent: confirm it unless nothing about it changed
    // (same mode on the same target as the stored schedule).
    const mode = form.permissionMode
    const sameTarget = !!editing && JSON.stringify(editing.target) === JSON.stringify(result.value.target)
    if (mode && !(sameTarget && mode === editing?.permissionMode) && isWideningMode(baselineMode, mode)) {
      const ok = await confirm(scheduleWideningConfirmOptions(baselineMode, mode, form.targetKind === 'team'))
      if (!ok) return
    }
    setSaving(true)
    try {
      const saved = await window.orgai.schedules.save(result.value)
      onSaved(saved, !editing)
    } catch (e) {
      setSaveError(cleanIpcError(e, 'The schedule could not be saved.'))
    } finally {
      setSaving(false)
    }
  }

  const err = (field: FormField): { invalid: boolean; describedBy?: string } => {
    const p = shown(field)
    return p ? { invalid: true, describedBy: id(`${field}-error`) } : { invalid: false }
  }
  const errorText = (field: FormField): ReactElement | null => {
    const p = shown(field)
    return p ? (
      <p className="field-error" id={id(`${field}-error`)} data-testid={`schedule-error-${field}`}>
        {p}
      </p>
    ) : null
  }

  const timingDesc = problems.timing ? id('timing-error') : id('next-runs')
  const describedTiming = typeof timing === 'string' || problems.timing ? null : describeScheduleTiming(timing)

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title={editing ? 'Edit schedule' : 'New schedule'}
        size="lg"
        testId="schedule-editor"
        footer={
          <>
            <Button onClick={onClose} testId="schedule-cancel">
              Cancel
            </Button>
            <Button variant="primary" loading={saving} disabled={saving} onClick={() => void save()} testId="schedule-save">
              {editing ? 'Save changes' : 'Save schedule'}
            </Button>
          </>
        }
      >
        <div className="sched-form" ref={bodyRef}>
          <div className="field">
            <label htmlFor={id('name')}>Name</label>
            <Input id={id('name')} data-testid="schedule-field-name" value={form.name} maxLength={SCHEDULE_NAME_MAX_CHARS} onChange={(v) => set('name', v)} invalid={err('name').invalid} aria-describedby={err('name').describedBy} data-autofocus="" autoComplete="off" />
            {errorText('name')}
          </div>

          <div className="field">
            <label htmlFor={id('prompt')}>What to do</label>
            <Textarea dictate
              id={id('prompt')}
              data-testid="schedule-field-prompt"
              rows={4}
              value={form.prompt}
              maxLength={SCHEDULE_PROMPT_MAX_CHARS}
              placeholder="For example: Review new pull requests and merge the ones that pass checks."
              onChange={(v) => set('prompt', v)}
              invalid={err('prompt').invalid}
              aria-describedby={err('prompt').describedBy ?? id('prompt-hint')}
            />
            <span className="hint" id={id('prompt-hint')}>
              Each run starts fresh with these instructions.
            </span>
            {errorText('prompt')}
          </div>

          <fieldset className="sched-fieldset">
            <legend>Run as</legend>
            <div className="sched-radios">
              <label className="sched-radio">
                <input type="radio" name={id('target')} data-testid="schedule-field-target-team" checked={form.targetKind === 'team'} onChange={() => setTarget('team')} />
                Team run on a project
              </label>
              <label className="sched-radio">
                <input type="radio" name={id('target')} data-testid="schedule-field-target-ask" checked={form.targetKind === 'ask'} onChange={() => setTarget('ask')} />
                Chat
              </label>
            </div>
            {form.targetKind === 'team' ? (
              <>
                <div className="field">
                  <label htmlFor={id('project')}>Project</label>
                  {projects.length === 0 ? (
                    <p className="hint" data-testid="schedule-no-projects">
                      No projects yet. Choose Chat, or create a project.
                    </p>
                  ) : (
                    <select
                      id={id('project')}
                      className={`select${err('project').invalid ? ' is-invalid' : ''}`}
                      data-testid="schedule-field-project"
                      value={form.projectId}
                      aria-invalid={err('project').invalid || undefined}
                      aria-describedby={err('project').describedBy}
                      onChange={(e) => set('projectId', e.target.value)}
                    >
                      {!form.projectId && <option value="">Choose a project</option>}
                      {form.projectId && !projects.some((p) => p.id === form.projectId) && <option value={form.projectId}>A project that no longer exists</option>}
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {errorText('project')}
                </div>
                <Checkbox checked={form.single} onChange={(v) => set('single', v)} label="Run one assistant instead of the whole team" testId="schedule-field-single" />
              </>
            ) : (
              <>
                <div className="field">
                  <label htmlFor={id('folder')}>Work in a folder (optional)</label>
                  <div className="sched-folder">
                    <Input id={id('folder')} mono data-testid="schedule-field-folder" value={form.folder} placeholder="No folder (a scratch area per run)" title={form.folder || undefined} spellCheck={false} autoComplete="off" onChange={(v) => set('folder', v)} />
                    <Button size="sm" testId="schedule-field-folder-browse" onClick={() => void browse()}>
                      Browse
                    </Button>
                    {form.folder && (
                      <Button size="sm" variant="ghost" testId="schedule-field-folder-clear" onClick={() => set('folder', '')}>
                        Clear
                      </Button>
                    )}
                  </div>
                  {pickError && (
                    <p className="field-error" role="alert">
                      {pickError}
                    </p>
                  )}
                </div>
                <div className="sched-switch-row">
                  <Switch checked={form.allowEdits} onChange={(v) => set('allowEdits', v)} label={CHAT_CHANGES_SWITCH} describedBy={id('edits-hint')} testId="schedule-field-allow-edits" />
                  <span aria-hidden="true">{CHAT_CHANGES_SWITCH}</span>
                </div>
                <p className="hint schedule-edits-hint" id={id('edits-hint')}>
                  {chatChangesHint(!form.folder.trim(), form.folder.trim() || undefined)}
                </p>
              </>
            )}
          </fieldset>

          <fieldset className="sched-fieldset" data-testid="schedule-field-uses">
            <legend>Skills and tools it uses</legend>
            {form.targetKind === 'team' ? (
              <>
                <div className="ui-line">
                  <UsesChips uses={uses} items={library.items} icons empty="Nothing from your library" testId="schedule-editor-uses" />
                  <Button size="sm" onClick={() => setLibOpen(true)} testId="schedule-field-uses-add">
                    Add from library
                  </Button>
                </div>
                <p className="hint">{USES_LEFT_OUT_NOTE}</p>
              </>
            ) : (
              <p className="hint" data-testid="schedule-field-uses-chat">
                {CHAT_NO_USES}
                {uses.length > 0 ? ' The ones chosen are not saved with a Chat schedule.' : ''}
              </p>
            )}
          </fieldset>

          <fieldset className="sched-fieldset">
            <legend>When</legend>
            <div className="sched-when">
              <div className="field">
                <label htmlFor={id('preset')}>Repeat</label>
                <select
                  id={id('preset')}
                  className={`select${problems.timing ? ' is-invalid' : ''}`}
                  data-testid="schedule-field-preset"
                  value={form.preset}
                  aria-invalid={!!problems.timing || undefined}
                  aria-describedby={problems.timing ? id('timing-error') : id('next-runs')}
                  onChange={(e) => set('preset', e.target.value as TimingPreset)}
                >
                  {TIMING_PRESETS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              {(form.preset === 'daily' || form.preset === 'weekdays' || form.preset === 'weekly') && (
                <div className="field">
                  <label htmlFor={id('time')}>At</label>
                  <Input id={id('time')} type="time" data-testid="schedule-field-time" value={form.time} onChange={(v) => set('time', v)} invalid={!!problems.timing} aria-describedby={timingDesc} />
                </div>
              )}
              {form.preset === 'every' && (
                <>
                  <div className="field">
                    <label htmlFor={id('every')}>Every</label>
                    <Input id={id('every')} type="number" min={1} step={1} inputMode="numeric" data-testid="schedule-field-every" value={form.everyCount} onChange={(v) => set('everyCount', v)} invalid={!!problems.timing} aria-describedby={timingDesc} />
                  </div>
                  <div className="field">
                    <label htmlFor={id('every-unit')}>Unit</label>
                    <select id={id('every-unit')} className="select" data-testid="schedule-field-every-unit" value={form.everyUnit} onChange={(e) => set('everyUnit', e.target.value as ScheduleForm['everyUnit'])}>
                      <option value="hours">hours</option>
                      <option value="minutes">minutes</option>
                    </select>
                  </div>
                </>
              )}
              {form.preset === 'once' && (
                <>
                  <div className="field">
                    <label htmlFor={id('once-date')}>On</label>
                    <Input id={id('once-date')} type="date" data-testid="schedule-field-once-date" value={form.onceDate} onChange={(v) => set('onceDate', v)} invalid={!!problems.timing} aria-describedby={timingDesc} />
                  </div>
                  <div className="field">
                    <label htmlFor={id('once-time')}>At</label>
                    <Input id={id('once-time')} type="time" data-testid="schedule-field-once-time" value={form.onceTime} onChange={(v) => set('onceTime', v)} invalid={!!problems.timing} aria-describedby={timingDesc} />
                  </div>
                </>
              )}
              {form.preset === 'custom' && (
                <div className="field sched-cron">
                  <label htmlFor={id('cron')}>Cron expression</label>
                  <Input id={id('cron')} mono data-testid="schedule-field-cron" value={form.cron} spellCheck={false} autoComplete="off" onChange={(v) => set('cron', v)} invalid={!!problems.timing} aria-describedby={`${id('cron-hint')} ${timingDesc}`} />
                  <span className="hint" id={id('cron-hint')}>
                    Minute, hour, day of month, month, day of week. Local time, at least 15 minutes apart.
                  </span>
                </div>
              )}
            </div>
            {form.preset === 'weekly' && (
              <fieldset className="sched-days" data-testid="schedule-field-days">
                <legend>On these days</legend>
                {WEEKDAYS.map((d) => (
                  <label key={d.value} className="sched-day">
                    <input
                      type="checkbox"
                      data-testid={`schedule-field-day-${d.value}`}
                      aria-label={WEEKDAY_NAMES[d.value]}
                      checked={form.days.includes(d.value)}
                      onChange={(e) => set('days', e.target.checked ? [...form.days, d.value] : form.days.filter((x) => x !== d.value))}
                    />
                    <span aria-hidden="true">{d.label}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {problems.timing ? (
              <p className="field-error" id={id('timing-error')} data-testid="schedule-error-timing">
                {problems.timing}
              </p>
            ) : (
              <div className="sched-next" id={id('next-runs')} data-testid="schedule-next-runs">
                <p className="sched-next-desc">{describedTiming}</p>
                {nextRuns.length > 0 ? (
                  <p className="hint">
                    Next runs:{' '}
                    {nextRuns.map((t, i) => (
                      <span key={t} title={formatFullDateTime(t)} data-testid="schedule-next-run">
                        {formatDateTime(t)}
                        {i < nextRuns.length - 1 ? ', ' : ''}
                      </span>
                    ))}
                  </p>
                ) : (
                  <p className="hint">No upcoming runs.</p>
                )}
              </div>
            )}
          </fieldset>

          <fieldset className="sched-fieldset">
            <legend>If OrgAI was closed at the time</legend>
            <div className="sched-radios">
              <label className="sched-radio">
                <input type="radio" name={id('missed')} data-testid="schedule-field-missed-run-once" checked={form.missed === 'run-once'} onChange={() => set('missed', 'run-once')} />
                Run once when OrgAI is next open
              </label>
              <label className="sched-radio">
                <input type="radio" name={id('missed')} data-testid="schedule-field-missed-skip" checked={form.missed === 'skip'} onChange={() => set('missed', 'skip')} />
                Skip it
              </label>
            </div>
          </fieldset>

          <div className="sched-grid-fields">
            <div className="field" data-testid="schedule-field-model">
              <span className="field-label" id={id('model-label')}>
                Model (optional)
              </span>
              <div aria-labelledby={id('model-label')} role="group">
                <StartModelControl
                  picked={picked}
                  defaultModel={null}
                  ask={form.targetKind === 'ask'}
                  mockProject={mockProject}
                  onChange={(m) => set('model', m ? { model: m.model, connection: m.connection } : null)}
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor={id('permission')}>Permission mode</label>
              <select
                id={id('permission')}
                className="select"
                data-testid="schedule-field-permission"
                value={form.permissionMode}
                aria-describedby={err('permission').describedBy ? `${err('permission').describedBy} ${id('permission-hint')}` : id('permission-hint')}
                aria-invalid={err('permission').invalid || undefined}
                onChange={(e) => set('permissionMode', e.target.value as PermissionMode | '')}
              >
                <option value="">{form.targetKind === 'team' ? "The project's mode" : 'Chat default'}</option>
                {modeChoices.map((m) => (
                  <option key={m} value={m}>
                    {permissionModeName(m)}
                  </option>
                ))}
              </select>
              <span className="hint" id={id('permission-hint')}>
                {form.permissionMode ? `${permissionModeHelp(form.permissionMode)} ` : ''}
                {SCHEDULE_APPROVAL_NOTE}
              </span>
              {errorText('permission')}
            </div>
            <div className="field">
              <label htmlFor={id('budget')}>Spend cap per run, USD (optional)</label>
              <Input
                id={id('budget')}
                type="number"
                min={0}
                step={0.5}
                inputMode="decimal"
                data-testid="schedule-field-budget"
                value={form.budget}
                placeholder="No cap of its own"
                onChange={(v) => set('budget', v)}
                invalid={err('budget').invalid}
                aria-describedby={err('budget').describedBy ?? id('budget-hint')}
              />
              <span className="hint" id={id('budget-hint')}>
                {form.targetKind === 'team' ? "Empty uses the project's own cap, if any." : 'Empty means no cap of its own.'}
              </span>
              {errorText('budget')}
            </div>
          </div>

          {!editing && initial?.notKept && (
            <p className="sched-unattended" data-testid="schedule-not-kept-note">
              {initial.notKept.length > 0 ? `Not carried over from New run: ${initial.notKept.join(', ')}. ` : ''}
              {initial.single ? 'A schedule cannot hold effort or goal.' : 'A schedule always starts with the whole team and the project’s own effort and goal.'}
            </p>
          )}
          <p className="sched-unattended" data-testid="schedule-unattended-note">
            {SCHEDULE_UNATTENDED_NOTE}
          </p>
          {saveError && (
            <p className="field-error" role="alert" data-testid="schedule-save-error">
              {saveError}
            </p>
          )}
        </div>
      </Dialog>
      <LibraryDialog
        open={libOpen}
        onClose={() => setLibOpen(false)}
        scheduleName={form.name}
        target={form.targetKind === 'team' ? { kind: 'team', projectId: form.projectId } : { kind: 'ask' }}
        projectName={project?.name}
        items={library.items}
        failed={library.failed}
        uses={uses}
        onChange={setUses}
        canManage={false}
      />
      {confirmDialog}
    </>
  )
}
