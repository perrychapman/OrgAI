import type { ReactElement } from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { EngagementDocumentInfo, Project } from '@shared/types'
import { ENGAGEMENT_DOCUMENT_MAX_CHARS } from '@shared/types'
import { isRunLive, useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { planDateLabel, planRevisedLine, setupBlocksPlan } from '../../lib/engagementContext'
import { Markdown } from '../Markdown'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CopyButton } from '../ui/CopyButton'
import { useConfirm } from '../ui/ConfirmDialog'
import { Textarea } from '../ui/Textarea'
import { SettingRow } from '../ui/SettingRow'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { PROJECT_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { focusLaterUnlessMoved } from '../../lib/laterFocus'

const REVIEW_PROMPT = 'Review the engagement plan with me and propose changes.'

function focusLater(selector: string): void {
  focusLaterUnlessMoved(() => document.querySelector<HTMLElement>(selector), 2)
}

/**
 * Project settings > General > Engagement plan (engagements only; engagement-2 spec 5). The plan is read in a capped
 * region, edited in a text field, and saved against the `updatedAt` the edit started from: a plan that changed
 * meanwhile (an approved interview proposal) is never overwritten silently.
 */
export function EngagementPlanSection({ project }: { project: Project }): ReactElement {
  const uid = useId()
  const startSetup = useAppStore((s) => s.startSetup)
  const setView = useAppStore((s) => s.setView)
  const setupLive = useAppStore((s) =>
    setupBlocksPlan(
      Object.values(s.runs)
        .filter((r) => r.summary.projectId === project.id && r.summary.kind === 'setup' && isRunLive(r))
        .map((r) => ({ status: r.summary.status, proposals: r.proposals.length })),
    ),
  )
  const { confirm, dialog } = useConfirm()
  const [info, setInfo] = useState<EngagementDocumentInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mode, setMode] = useState<'view' | 'edit'>('view')
  const [draft, setDraft] = useState('')
  const [orig, setOrig] = useState('')
  const [base, setBase] = useState(0)
  const [stale, setStale] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(async (): Promise<EngagementDocumentInfo | null> => {
    try {
      const next = await window.orgai.engagement.document(project.id)
      setInfo(next)
      setLoadError(null)
      return next
    } catch (e) {
      setLoadError(cleanIpcError(e))
      return null
    }
  }, [project.id])

  useEffect(() => {
    setInfo(null)
    setMode('view')
    setStale(false)
    setSaveError(null)
    setStatus('')
    void load()
    const off = window.orgai.onEngagementChanged((ev) => {
      if (ev.projectId === project.id && ev.what === 'document') void load()
    })
    return off
  }, [project.id, load])

  const startEdit = (): void => {
    const text = info?.text ?? ''
    setDraft(text)
    setOrig(text)
    setBase(info?.updatedAt ?? 0)
    setStale(false)
    setSaveError(null)
    setStatus('')
    setMode('edit')
    focusLater(`#${CSS.escape(`${uid}-editor`)}`)
  }

  const dirty = mode === 'edit' && draft !== orig
  const cancel = async (): Promise<void> => {
    if (dirty && !(await confirm({ title: 'Discard your changes to the plan?', body: 'Your edits are not saved.', confirmLabel: 'Discard', danger: true }))) return
    setMode('view')
    setStale(false)
    setSaveError(null)
    focusLater('[data-testid=engagement-plan-edit], [data-testid=engagement-plan-write]')
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setSaveError(null)
    try {
      const next = await window.orgai.engagement.updateDocument({ projectId: project.id, text: draft, expectedUpdatedAt: base })
      setInfo(next)
      setMode('view')
      setStale(false)
      setStatus('Plan saved.')
      focusLater('[data-testid=engagement-plan-edit], [data-testid=engagement-plan-write]')
    } catch (e) {
      const current = await load()
      if (current && (current.updatedAt ?? 0) !== base) setStale(true)
      else setSaveError(cleanIpcError(e))
    } finally {
      setSaving(false)
    }
  }

  const loadNew = async (): Promise<void> => {
    if (draft !== orig && !(await confirm({ title: 'Replace your text with the new plan?', body: 'Copy your text first if you want to keep it.', confirmLabel: 'Load the new plan', danger: true }))) return
    const text = info?.text ?? ''
    setDraft(text)
    setOrig(text)
    setBase(info?.updatedAt ?? 0)
    setStale(false)
    focusLater(`#${CSS.escape(`${uid}-editor`)}`)
  }

  const interview = (prompt?: string): void => {
    setStarting(true)
    setStartError(null)
    startSetup(prompt)
      .then(() => setView('run'))
      .catch((e: unknown) => setStartError(cleanIpcError(e)))
      .finally(() => setStarting(false))
  }

  const review = async (): Promise<void> => {
    if (setupLive || starting) return
    if (info?.updatedBy === 'user') {
      const when = planDateLabel(info.updatedAt)
      const ok = await confirm({
        title: 'Review replaces your edits',
        body: `The interview proposes a new plan from scratch. Your edits${when ? ` of ${when}` : ''} are replaced if you approve it.`,
        confirmLabel: 'Continue',
      })
      if (!ok) return
    }
    interview(REVIEW_PROMPT)
  }

  const has = !!info && info.text !== ''
  const over = draft.length > ENGAGEMENT_DOCUMENT_MAX_CHARS
  const count = `${draft.length.toLocaleString()} of ${ENGAGEMENT_DOCUMENT_MAX_CHARS.toLocaleString()}`
  const revised = info ? planRevisedLine(info) : null
  const busyId = `${uid}-busy`

  return (
    <SettingsRowsCard
      id={PROJECT_SETTINGS_SECTIONS.engagementPlan}
      title="Engagement plan"
      testId="engagement-plan-section"
      hint="Agents read it at the start of every run."
    >
      {loadError && (
        <Banner
          tone="danger"
          title="Could not read the plan"
          actions={
            <Button size="sm" onClick={() => void load()}>
              Retry
            </Button>
          }
        >
          {loadError}
        </Banner>
      )}
      {!loadError && info === null && <p className="settings-quiet">Looking…</p>}
      {info !== null && mode === 'view' && !has && (
        <div data-testid="engagement-plan-empty">
          <SettingRow
            title="No plan yet"
            control={
              <span className="settings-actions">
                <Button
                  variant="primary"
                  inert={setupLive || starting}
                  ariaDescribedBy={setupLive ? busyId : undefined}
                  testId="engagement-plan-interview"
                  onClick={() => {
                    if (!setupLive && !starting) interview()
                  }}
                >
                  {starting ? 'Starting…' : 'Start the setup interview'}
                </Button>
                <Button testId="engagement-plan-write" onClick={startEdit}>
                  Write it yourself
                </Button>
              </span>
            }
          />
        </div>
      )}
      {info !== null && mode === 'view' && has && (
        <>
          <SettingRow
            title="Plan"
            description={
              revised ? (
                <span data-testid="engagement-plan-revised" title={revised.title}>
                  {revised.text}
                </span>
              ) : undefined
            }
            control={
              <span className="settings-actions">
                <Button
                  inert={setupLive}
                  ariaDescribedBy={setupLive ? busyId : undefined}
                  testId="engagement-plan-edit"
                  onClick={() => {
                    if (!setupLive) startEdit()
                  }}
                >
                  Edit
                </Button>
                <Button
                  inert={setupLive || starting}
                  ariaDescribedBy={setupLive ? busyId : undefined}
                  testId="engagement-plan-review"
                  onClick={() => void review()}
                >
                  {starting ? 'Starting…' : 'Review in the setup interview'}
                </Button>
              </span>
            }
          />
          <div className="plan-view" role="region" aria-label="Engagement plan" tabIndex={0} data-testid="engagement-plan-view">
            <Markdown text={info.text} />
          </div>
        </>
      )}
      {mode === 'view' && setupLive && info !== null && (
        <p id={busyId} className="settings-quiet" data-testid="engagement-plan-busy">
          The setup interview is proposing a plan.
        </p>
      )}
      {startError && (
        <Banner tone="danger" title="Could not start the setup interview">
          {startError}
        </Banner>
      )}
      {mode === 'edit' && stale && (
        <Banner
          tone="warning"
          title="The plan changed while you were editing."
          testId="engagement-plan-stale"
          actions={
            <>
              <CopyButton text={draft} label="Copy my text" />
              <Button size="sm" onClick={() => void loadNew()}>
                Load the new plan
              </Button>
            </>
          }
        >
          Your text is still here.
        </Banner>
      )}
      {mode === 'edit' && (
        <div className="field plan-editor-field">
          <label htmlFor={`${uid}-editor`} className="plan-editor-label">
            Engagement plan
          </label>
          <Textarea
            id={`${uid}-editor`}
            rows={10}
            value={draft}
            invalid={over || !!saveError}
            aria-describedby={`${uid}-count`}
            data-testid="engagement-plan-editor"
            onChange={(v) => {
              setDraft(v)
              setSaveError(null)
            }}
          />
          <span id={`${uid}-count`} className={`field-msg${over || saveError ? ' error' : ''}`}>
            {saveError ?? (over ? `Too long: ${count} characters.` : `${count} characters`)}
          </span>
          <span className="settings-actions">
            <Button disabled={saving} onClick={() => void cancel()}>
              Cancel
            </Button>
            <Button variant="primary" disabled={over} loading={saving} testId="engagement-plan-save" onClick={() => void save()}>
              Save plan
            </Button>
          </span>
        </div>
      )}
      <span role="status" aria-live="polite" className="plan-status" data-testid="engagement-plan-status">
        {status}
      </span>
      {dialog}
    </SettingsRowsCard>
  )
}
