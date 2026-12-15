// The shown output (docs/design/outputs.md section 4, outputs-2.md sections 7 and 9-12): head with the version select,
// tabs Preview / Versions / Notes, the action toolbar and the body. It owns the shared state (version, mode, tab, dirty
// guard, selection, live text) and provides it to everything below and to the Larger view (OutputViewer).
// Shared by the run side tab and the project tab.
import type { ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Maximize2, MessageSquareQuote, Pencil, SquarePen } from 'lucide-react'
import type { OutputNote, OutputReviseResult, RunOutput } from '@shared/types'
import { useAppStore, useRunIndexes } from '../../store/useAppStore'
import { canOpenOutput, canReviseFallback, currentProvenance, editBlockedReason, externalAppName, isEditableKind, outputMetaLine, provenanceLine } from '../../lib/outputs'
import { cleanIpcError } from '../../lib/ipcError'
import { hasRegionTool } from '../../lib/outputNotes'
import { hasHidden, showHidden } from '../../lib/hiddenChars'
import { HIDDEN_SHOWN_TITLE } from '../../lib/teamFound'
import { runTag } from '../../lib/runLabels'
import { oldVersionText, versionOptionLabel } from '../../lib/outputVersions'
import { SENT_ANNOUNCEMENT } from '../../lib/outputRevise'
import { hasPreviewKind, headButtons, primaryAction, type PrimaryAction } from '../../lib/outputToolbar'
import { kindLabel } from '../../lib/outputs'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Popover } from '../ui/Popover'
import { Tabs, panelDomId, tabDomId, type TabItem } from '../ui/Tabs'
import ExtBadge from './ExtBadge'
import OutputKindIcon from './OutputKindIcon'
import { ClampText } from '../proposals/ClampText'
import OutputActions from './OutputActions'
import OutputPreview from './OutputPreview'
import type { CompactFileBar, FileSheetLayout } from './fileSheetLayout'
import OutputViewer from './OutputViewer'
import OutputEditor from './OutputEditor'
import ComparePanel from './ComparePanel'
import VersionsPanel, { restoreVersion } from './VersionsPanel'
import NotesPanel from './NotesPanel'
import NoteTools from './NoteTools'
import RevisionStatus from './RevisionStatus'
import ReviseDialog from './ReviseDialog'
import ExternalEditStatus, { useExternalEdit, type ExternalEdit } from './ExternalEditStatus'
import { useOutputNotes, useOutputVersions } from './useOutputData'
import {
  OutputDetailContext,
  useOutputDetail,
  type OutputDetailMode,
  type OutputDetailTab,
  type OutputDetailValue,
  type MarkDraftValue,
  type MarkMode,
  type OutputSelection,
  type RegionTool,
  type ReviseInit
} from './outputDetailContext'
import '../../styles/outputs.css'
import '../../styles/outputs-versions.css'

export interface OutputDetailProps {
  output: RunOutput
  /** Called after Remove from list / Delete file succeeded (the surface moves focus to the next row). */
  onRemoved?: (id: string) => void
  /** Notice line text (open / reveal refusals, save, remove); the surface renders it in its polite region. */
  onNotice?: (text: string) => void
  /** Focus the heading on mount (the default). */
  autoFocus?: boolean
  /** The run side tab's panel is narrower than the wide split: say once ever (a saved flag) how to get more room. */
  narrowHint?: boolean
  /** 'pane' = inside the output pane beside the chat (docs/design/outputs-viewer.md); default 'detail'. */
  surface?: 'detail' | 'pane'
  /**
   * Pane only. Elements rendered inside this detail's context (they may call useOutputDetail): `headEnd` at the end of
   * the title row (Close), `toolsStart` at the start of the action row (the stepper), `markTools` in place of the
   * Add note menu (the mark-up strip), `banners` under the status lines, `footer` under the body (the marks bar).
   */
  pane?: FileSheetLayout | { headEnd?: ReactNode; toolsStart?: ReactNode; markTools?: ReactNode; banners?: ReactNode; footer?: ReactNode }
  /** Pane only: speak through the pane's own live region instead of this detail's `output-live` (which is then not mounted). */
  announceTo?: (text: string) => void
  /** Called with the context value whenever it changes (the pane reads draft, tool and version for its rules). */
  onContext?: (value: OutputDetailValue) => void
  /**
   * Pane only (outputs-viewer.md 5.4): asked when an agent's new version arrives while the current one is shown. True
   * keeps the view on the version that was shown (decided in the same render, so marks and drafts never move to the new
   * version), and `onHeld(arrived, viewed)` is called once after it.
   */
  holdOnUpdate?: () => boolean
  onHeld?: (arrived: number, viewed: number) => void
}

/** localStorage flag: the narrow-panel hint was shown once (it never comes back). */
export const WIDE_HINT_KEY = 'orgai.outputsWideHint'
export const WIDE_HINT_TEXT = 'Drag the panel edge or use Larger view'

/** True the first time only (the flag is saved when the hint is first shown, so it never nags). */
export function takeWideHint(): boolean {
  try {
    if (localStorage.getItem(WIDE_HINT_KEY)) return false
    localStorage.setItem(WIDE_HINT_KEY, '1')
    return true
  } catch {
    return false
  }
}

/** After a run link opened the run (the surface may unmount): land focus on the composer, else the selected run tab, else the topbar h1. */
export function settleRunFocus(): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active && active !== document.body) return
      const composer = document.querySelector<HTMLTextAreaElement>('.composer textarea')
      if (composer && !composer.disabled) {
        composer.focus({ preventScroll: true })
        return
      }
      const tab = document.querySelector<HTMLElement>('.run-tab[aria-selected=true]')
      if (tab) {
        tab.focus({ preventScroll: true })
        return
      }
      const h = document.querySelector<HTMLElement>('main .topbar h1')
      if (!h) return
      h.tabIndex = -1
      h.focus({ preventScroll: true })
    })
  )
}

const REVISE_SENT_TEXT = SENT_ANNOUNCEMENT
/** Set for a moment after a revise request was sent, so a detail remounted by the run switch returns focus to Revise. */
let reviseReturn: { id: string; until: number } | null = null

/** The shown output's unsaved-changes guard, for a surface that is about to move away (selection, prev / next). True = fine to leave. */
let activeGuard: (() => Promise<boolean>) | null = null
export function confirmLeaveOutput(): Promise<boolean> {
  return activeGuard ? activeGuard() : Promise.resolve(true)
}

const OPEN_TITLE = 'Opens in the app your computer uses for this kind of file'

/** "Save your changes to <title> first?" with Save / Don't save / Cancel. */
function GuardDialog({ title, onChoose }: { title: string; onChoose(choice: 'save' | 'discard' | 'cancel'): void }): ReactElement {
  return (
    <Dialog
      open
      onClose={() => onChoose('cancel')}
      title={`Save your changes to ${title} first?`}
      size="sm"
      testId="output-guard-dialog"
      footer={
        <>
          <Button autoFocusDialog testId="output-guard-cancel" onClick={() => onChoose('cancel')}>
            Cancel
          </Button>
          <Button variant="danger" testId="output-guard-discard" onClick={() => onChoose('discard')}>
            Don't save
          </Button>
          <Button variant="primary" testId="output-guard-save" onClick={() => onChoose('save')}>
            Save
          </Button>
        </>
      }
    >
      <p>Your changes are not saved yet.</p>
    </Dialog>
  )
}

/** "Keep this mark?" with Keep mark / Discard / Cancel (outputs-viewer.md 5.5). */
function KeepDraftDialog({ description, onChoose }: { description: string; onChoose(choice: 'keep' | 'discard' | 'cancel'): void }): ReactElement {
  return (
    <Dialog
      open
      onClose={() => onChoose('cancel')}
      title="Keep this mark?"
      size="sm"
      testId="mark-keep-dialog"
      footer={
        <>
          <Button autoFocusDialog testId="mark-keep-cancel" onClick={() => onChoose('cancel')}>
            Cancel
          </Button>
          <Button variant="danger" testId="mark-keep-discard" onClick={() => onChoose('discard')}>
            Discard
          </Button>
          <Button variant="primary" testId="mark-keep-keep" onClick={() => onChoose('keep')}>
            Keep mark
          </Button>
        </>
      }
    >
      <p>{description}. It has not been kept yet.</p>
    </Dialog>
  )
}

const retainedMarks = new Map<string, MarkDraftValue>()
const pendingMarks = new WeakMap<MarkDraftValue, Promise<OutputNote>>()
const savingMarks = new WeakSet<MarkDraftValue>()

export function isMarkDraftSaving(draft: MarkDraftValue): boolean {
  return savingMarks.has(draft)
}

function markKey(output: Pick<RunOutput, 'projectId' | 'id'>): string {
  return JSON.stringify([output.projectId, output.id])
}

/** Keeps a draft as a note (outputs:noteAdd). A concurrent navigation save shares the same request. */
export function keepDraft(output: Pick<RunOutput, 'projectId' | 'id'>, version: number, draft: MarkDraftValue): Promise<OutputNote> {
  const pending = pendingMarks.get(draft)
  if (pending) return pending
  const key = markKey(output)
  savingMarks.add(draft)
  const request = Promise.resolve().then(() => window.orgai.outputs.noteAdd({
    projectId: output.projectId, outputId: output.id, version: draft.originVersion ?? version, anchor: draft.anchor, text: draft.text.trim()
  })).then((note) => {
    if (retainedMarks.get(key) === draft) retainedMarks.delete(key)
    return note
  }).catch((error) => {
    pendingMarks.delete(draft)
    throw error
  }).finally(() => savingMarks.delete(draft))
  pendingMarks.set(draft, request)
  return request
}

/** The version beside the title. The panel shows it as text (switching is on the Versions tab); the Larger view has the select. */
function VersionSelect(): ReactElement | null {
  const ctx = useOutputDetail()
  if (!ctx) return null
  const list = ctx.versions
  const total = ctx.output.versionCount ?? list?.length ?? 1
  if (ctx.surface !== 'viewer' || !list || list.length < 2) {
    return (
      <span className="output-version-solo" data-testid="output-version-solo">
        {total > 1 ? `v${ctx.version} of ${total}` : `v${ctx.version}`}
      </span>
    )
  }
  return (
    <>
      <label className="sr-only" htmlFor={`output-version-select-${ctx.surface}`}>
        Version
      </label>
      <select
        id={`output-version-select-${ctx.surface}`}
        className="select output-version-select"
        data-testid="output-version-select"
        value={ctx.version}
        onChange={(e) => ctx.setVersion(Number(e.target.value))}
      >
        {list.map((v) => (
          <option key={v.n} value={v.n}>
            {versionOptionLabel(v, ctx.currentVersion)}
          </option>
        ))}
      </select>
    </>
  )
}

function SheetVersions(): ReactElement | null {
  const detail = useOutputDetail()
  if (!detail) return null
  return (
    <Popover trigger={`v${detail.version}`} triggerClassName="btn ghost sm output-sheet-version" label="Versions" role="dialog" placement="bottom-start" triggerTestId="output-pane-versions">
      {({ close }) => (
        <div className="output-sheet-version-pop">
          <strong>Versions</strong>
          <p>An older version opens read only.</p>
          {detail.versions?.map((item) => (
            <Button key={item.n} size="sm" variant="ghost" pressed={item.n === detail.version} onClick={() => {
              void detail.guard().then((leave) => {
                if (!leave) return
                detail.setVersion(item.n === detail.currentVersion ? null : item.n)
                close()
              })
            }}>{versionOptionLabel(item, detail.currentVersion)}</Button>
          ))}
        </div>
      )}
    </Popover>
  )
}

/** Banner for an older version: back to the current one, or restore it. */
function OldVersionBanner(): ReactElement | null {
  const ctx = useOutputDetail()
  if (!ctx || ctx.isCurrent || ctx.mode === 'compare') return null
  return (
    <div className="output-old-version" data-testid="output-old-version" role="group" aria-label="Older version">
      <p>{oldVersionText(ctx.version, ctx.currentVersion)}</p>
      <div className="output-old-version-actions">
        <Button size="sm" testId="output-back-current" onClick={() => ctx.setVersion(null)}>
          Back to current
        </Button>
        <Button size="sm" variant="primary" testId="output-restore" onClick={() => void restoreVersion(ctx, ctx.version)}>
          Restore this version
        </Button>
      </div>
    </div>
  )
}

/** The action toolbar (section 7). While the Larger view is open the panel keeps only its Larger view button (the focus return). */
function Toolbar({ edit, onOpenLarger, collapsed, onNotice, onRemoved, toolsStart, markTools }: { edit: ExternalEdit; onOpenLarger(): void; collapsed: boolean; onNotice?: (t: string) => void; onRemoved?: (id: string) => void; toolsStart?: ReactNode; markTools?: ReactNode }): ReactElement | null {
  const ctx = useOutputDetail()
  if (!ctx) return null
  const { output } = ctx
  const missing = output.missing === true
  const viewer = ctx.surface === 'viewer'
  const external = externalAppName(output.kind)
  const prefix = viewer ? 'output-dialog' : 'output-detail'
  // One route per message. In the panel the surface's notice line (role=status, it outlives a removal) shows and speaks
  // it; in the modal viewer the page behind is inert, so the viewer's output-live speaks it and the line only shows it.
  const say = (t: string): void => {
    onNotice?.(t)
    if (viewer) ctx.announce(t)
  }
  const open = async (): Promise<void> => {
    try {
      const answer = await window.orgai.outputs.open({ projectId: output.projectId, outputId: output.id })
      if (answer) say(answer)
    } catch (e) {
      say(cleanIpcError(e))
    }
  }
  // Kinds with no preview (pdf, other) have nothing to enlarge: no Larger view button, the primary is Open.
  const expand = !viewer && !missing && hasPreviewKind(output.kind) && (
    <Button
      key="expand"
      variant={output.kind === 'mermaid' || output.kind === 'pptx' ? 'primary' : 'secondary'}
      size="sm"
      icon={Maximize2}
      className="output-icon-only"
      ariaLabel="Larger view"
      title="Larger view (opens the output in a large window)"
      testId={ctx.surface === 'pane' ? 'output-pane-expand' : 'output-detail-expand'}
      onClick={onOpenLarger}
    >
      {null}
    </Button>
  )
  if (collapsed) {
    return (
      <div className="output-detail-toolbar" role="group" aria-label="Output actions">
        {toolsStart}
        {expand}
      </div>
    )
  }
  const blocked = editBlockedReason(output, ctx.isCurrent)
  const editing = ctx.mode === 'edit'
  const canEdit = isEditableKind(output.kind) && blocked === null && !editing
  const canRevise = canReviseFallback(output)
  const editExternalApp = external && !missing && ctx.isCurrent && !editing ? external : null
  const primary = primaryAction({ kind: output.kind, missing, isCurrent: ctx.isCurrent, canEdit, external, canOpen: canOpenOutput(output), canRevise, editing })
  const reviseLabel = ctx.isCurrent ? 'Ask the team to revise…' : 'Ask the team to revise the current version…'
  const editExternalTitle = external
    ? `Opens the file in the app your computer uses for ${external === 'Excel' ? 'spreadsheet' : external === 'PowerPoint' ? 'presentation' : 'document'} files. When you save there, OrgAI keeps the change as a new version.`
    : undefined
  const startExternal = (): void => {
    void edit.start().then((refusal) => {
      if (refusal) say(refusal)
    })
  }
  if (ctx.surface === 'detail') {
    // The Files page header (pages/Files.md section 3): Edit or Edit in {app}, Ask the team to revise and Open together,
    // each when it applies; the one primaryAction picks is the filled button. Add note, Larger view and More follow.
    const shown = headButtons({ kind: output.kind, missing, isCurrent: ctx.isCurrent, canEdit, external, canOpen: canOpenOutput(output), canRevise, editing })
    const fill = (a: PrimaryAction): 'primary' | 'secondary' => (primary === a ? 'primary' : 'secondary')
    return (
      <div className="output-detail-toolbar" role="group" aria-label="Output actions" data-testid="output-detail-toolbar">
        {shown.edit && (
          <Button variant={fill('edit')} size="sm" testId="output-edit" onClick={() => void ctx.setMode('edit')}>
            Edit
          </Button>
        )}
        {shown.editExternal && (
          <Button variant={fill('edit-external')} size="sm" testId="output-edit-external" title={editExternalTitle} onClick={startExternal}>
            Edit in {external}
          </Button>
        )}
        {shown.revise && (
          <Button variant={fill('revise')} size="sm" testId="output-revise" onClick={() => ctx.openRevise()}>
            {reviseLabel}
          </Button>
        )}
        {shown.open && (
          <Button variant="ghost" size="sm" testId={`${prefix}-open`} title={OPEN_TITLE} onClick={() => void open()}>
            Open
          </Button>
        )}
        <NoteTools />
        {expand}
        <OutputActions
          output={output}
          onRemoved={onRemoved}
          onNotice={say}
          lead={{ primary, canEdit, editExternalApp, editExternalTitle, onEdit: () => void ctx.setMode('edit'), onEditExternal: startExternal, shown }}
        />
      </div>
    )
  }
  return (
    <div className="output-detail-toolbar" role="group" aria-label="Output actions">
      {toolsStart}
      {primary === 'edit' && (
        <Button variant="secondary" size="sm" icon={Pencil} testId="output-edit" title="Edit" onClick={() => void ctx.setMode('edit')}>
          <span className="output-primary-label">Edit</span>
        </Button>
      )}
      {primary === 'edit-external' && (
        <Button variant="secondary" size="sm" icon={SquarePen} testId="output-edit-external" title={editExternalTitle} onClick={startExternal}>
          <span className="output-primary-label">Edit in {external}</span>
        </Button>
      )}
      {primary === 'open' && (
        <Button variant="secondary" size="sm" icon={ExternalLink} testId={`${prefix}-open`} title={OPEN_TITLE} onClick={() => void open()}>
          <span className="output-primary-label">Open</span>
        </Button>
      )}
      {primary === 'revise' && (
        <Button variant="secondary" size="sm" icon={MessageSquareQuote} testId="output-revise" title={reviseLabel} onClick={() => ctx.openRevise()}>
          <span className="output-primary-label">{reviseLabel}</span>
        </Button>
      )}
      {/* In the pane the mark-up strip replaces the "Mark an area" group; Add note stays for a text, cell or block selection. */}
      {ctx.surface === 'pane' && markTools !== undefined ? (
        <>
          {!hasRegionTool(output.kind) && <NoteTools />}
          {markTools}
        </>
      ) : (
        <NoteTools />
      )}
      {expand}
      <OutputActions
        output={output}
        onRemoved={onRemoved}
        onNotice={say}
        lead={{ primary, canEdit, editExternalApp, editExternalTitle, onEdit: () => void ctx.setMode('edit'), onEditExternal: startExternal }}
      />
    </div>
  )
}

/** Why Edit is not offered (an older version, a file too large, a missing file): visible text, never just a missing button. */
function EditReason(): ReactElement | null {
  const ctx = useOutputDetail()
  if (!ctx) return null
  const blocked = editBlockedReason(ctx.output, ctx.isCurrent)
  if (!blocked) return null
  return (
    <p className="output-edit-reason" data-testid="output-edit-reason">
      {blocked}
    </p>
  )
}

/** Tabs on the left, the action toolbar on the right: one row, wrapping only when it must. */
function BarRow({ tabs, reason, children }: { tabs: ReactElement | false; reason: boolean; children: ReactElement }): ReactElement {
  return (
    <div className="output-detail-controls" data-testid="output-detail-controls">
      <div className="output-detail-bar">
        {tabs}
        {children}
      </div>
      {reason && <EditReason />}
    </div>
  )
}

/** The body: compare, the editor, or the chosen tab. */
function Body({ onCloseCompare, onCloseEditor, full, onToggleFull, onOpenLarge, context, compactBar }: { onCloseCompare(): void; onCloseEditor(): void; full: boolean; onToggleFull(): void; onOpenLarge?: () => void; context: 'detail' | 'dialog'; compactBar?: CompactFileBar }): ReactElement | null {
  const ctx = useOutputDetail()
  if (!ctx) return null
  const { output } = ctx
  if (ctx.mode === 'compare') return <ComparePanel onClose={onCloseCompare} />
  if (ctx.mode === 'edit') return <OutputEditor onClose={onCloseEditor} />
  if (ctx.tab === 'versions') return <VersionsPanel />
  if (ctx.tab === 'notes' && ctx.surface !== 'viewer') return <NotesPanel variant="tab" />
  if (output.missing === true) return null
  return (
    <OutputPreview
      output={output}
      labelledBy="output-detail-heading"
      context={context}
      onOpenLarge={onOpenLarge}
      full={full}
      onToggleFull={onToggleFull}
      version={ctx.isCurrent ? null : ctx.version}
      compactBar={compactBar}
    />
  )
}

function DetailTabs({ idPrefix }: { idPrefix: string }): ReactElement | null {
  const ctx = useOutputDetail()
  if (!ctx) return null
  const versions = ctx.output.versionCount ?? ctx.versions?.length ?? 1
  const open = ctx.output.openNoteCount ?? 0
  const tabs: TabItem[] = [
    { id: 'preview', label: 'Preview', testId: 'output-tab-preview' },
    { id: 'versions', label: 'Versions', count: versions, countLabel: `${versions} ${versions === 1 ? 'version' : 'versions'}`, testId: 'output-tab-versions' }
  ]
  if (ctx.surface !== 'viewer') tabs.push({ id: 'notes', label: 'Notes', count: open, countLabel: `${open} open ${open === 1 ? 'note' : 'notes'}`, testId: 'output-tab-notes' })
  return (
    <div className="output-detail-tabs" data-testid="output-detail-tabs">
      <Tabs tabs={tabs} value={ctx.tab === 'notes' && ctx.surface === 'viewer' ? 'preview' : ctx.tab} onChange={(id) => ctx.setTab(id as OutputDetailTab)} label="Output views" idPrefix={idPrefix} compact={ctx.surface !== 'detail'} variant={ctx.surface === 'detail' ? 'inset' : undefined} />
    </div>
  )
}

export default function OutputDetail({ output, onRemoved, onNotice, autoFocus, narrowHint, surface = 'detail', pane, announceTo, onContext, holdOnUpdate, onHeld }: OutputDetailProps): ReactElement {
  const [barHost, setBarHost] = useState<HTMLDivElement | null>(null)
  const sheet = pane && 'marking' in pane ? pane : undefined
  const oldPane = pane && !('marking' in pane) ? pane : undefined
  const heading = useRef<HTMLHeadingElement>(null)
  const [larger, setLarger] = useState(false)
  const [full, setFull] = useState(false)
  const toggleFull = useCallback(() => setFull((f) => !f), [])
  const closeLarger = (): void => {
    setLarger(false)
    setFull(false)
  }
  const [notice, setNotice] = useState('')

  const current = output.version ?? 1
  const ref = useMemo(() => ({ projectId: output.projectId, outputId: output.id }), [output.projectId, output.id])
  const versionsRead = useOutputVersions(ref)
  const notesRead = useOutputNotes(ref)

  // ---- shared state ----
  const [viewing, setViewing] = useState<number | null>(() => sheet ? retainedMarks.get(markKey(output))?.originVersion ?? null : null)
  // A new agent version while the current one is shown: the pane may hold the view on the shown version (5.4). Decided
  // during render (a state update React applies before committing), so no effect ever sees the new version as viewed.
  const holdRef = useRef(holdOnUpdate)
  holdRef.current = holdOnUpdate
  // React's "adjust state when a prop changes" pattern (state, not a ref, so StrictMode's double render is safe).
  const [prevCurrent, setPrevCurrent] = useState(current)
  const [held, setHeld] = useState<{ arrived: number; viewed: number } | null>(null)
  if (prevCurrent !== current) {
    const was = prevCurrent
    setPrevCurrent(current)
    const byAgent = !output.current || output.current.source === 'agent'
    if (current > was && viewing === null && byAgent && holdRef.current?.()) {
      setViewing(was)
      setHeld({ arrived: current, viewed: was })
    }
  }
  const onHeldRef = useRef(onHeld)
  onHeldRef.current = onHeld
  useEffect(() => {
    if (held) onHeldRef.current?.(held.arrived, held.viewed)
  }, [held])
  const version = viewing !== null && viewing !== current ? viewing : current
  const [tab, setTabState] = useState<OutputDetailTab>('preview')
  const [mode, setModeState] = useState<OutputDetailMode>('preview')
  const [compare, setCompare] = useState<{ a: number; b: number } | null>(null)
  const [dirty, setDirtyState] = useState(false)
  const [selection, setSelection] = useState<OutputSelection | null>(null)
  const [regionTool, setRegionTool] = useState<RegionTool>('off')
  const [markMode, setMarkMode] = useState<MarkMode>('select')
  const [draft, setDraftState] = useState<MarkDraftValue | null>(() => sheet ? retainedMarks.get(markKey(output)) ?? null : null)
  const draftRef = useRef<MarkDraftValue | null>(draft)
  const draftKey = sheet ? markKey(output) : null
  const setDraft = useCallback((d: MarkDraftValue | null): void => {
    const next = d ? { ...d, originVersion: d.originVersion ?? draftRef.current?.originVersion ?? version } : null
    const previous = draftRef.current
    draftRef.current = next
    if (draftKey !== null) {
      if (next) retainedMarks.set(draftKey, next)
      else if (retainedMarks.get(draftKey) === previous) retainedMarks.delete(draftKey)
    }
    setDraftState(next)
  }, [version, draftKey])
  useEffect(() => {
    if (!draft) return
    const pending = pendingMarks.get(draft)
    if (!pending) return
    let mounted = true
    void pending.then(() => {
      if (mounted && draftRef.current === draft) setDraft(null)
    }, () => {
      if (mounted && draftRef.current === draft) setDraft({ ...draft })
    })
    return () => { mounted = false }
  }, [draft, setDraft])
  const [keeping, setKeeping] = useState<MarkDraftValue | null>(null)
  const keepResolve = useRef<((c: 'keep' | 'discard' | 'cancel') => void) | null>(null)
  const [shownNote, setShownNote] = useState<string | null>(null)
  const [live, setLive] = useState('')
  const [revise, setRevise] = useState<ReviseInit | null>(null)
  const [guarding, setGuarding] = useState(false)
  const dirtyRef = useRef(false)
  const modeRef = useRef<OutputDetailMode>('preview')
  const modeOpener = useRef<HTMLElement | null>(null)
  const saveRef = useRef<(() => Promise<boolean>) | null>(null)
  const guardResolve = useRef<((c: 'save' | 'discard' | 'cancel') => void) | null>(null)
  modeRef.current = mode
  const title = output.title.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g, '').trim() || 'this output'

  const announceToRef = useRef(announceTo)
  announceToRef.current = announceTo
  const announce = useCallback((text: string): void => {
    if (announceToRef.current) {
      announceToRef.current(text)
      return
    }
    setLive((prev) => (prev === text ? `${text} ` : text))
  }, [])
  const setDirty = useCallback((d: boolean): void => {
    dirtyRef.current = d
    setDirtyState(d)
  }, [])
  const registerSave = useCallback((save: (() => Promise<boolean>) | null): void => {
    saveRef.current = save
  }, [])

  // A mark draft (pane only) asks "Keep this mark?" first; Keep calls noteAdd, and a failure keeps the draft (5.5).
  const reloadNotes = notesRead.reload
  const guardDraft = useCallback(async (): Promise<boolean> => {
    const d = draftRef.current
    if (!d) return true
    const choice = await new Promise<'keep' | 'discard' | 'cancel'>((resolve) => {
      keepResolve.current?.('cancel')
      keepResolve.current = resolve
      setKeeping(d)
    })
    keepResolve.current = null
    setKeeping(null)
    if (choice === 'cancel') return false
    if (choice === 'keep') {
      try {
        await keepDraft(output, d.originVersion ?? version, d)
      } catch {
        announce('Could not keep this mark. Try again.')
        return false
      }
      announce('Mark kept.')
      reloadNotes()
    } else announce('Mark discarded.')
    setDraft(null)
    return true
  }, [output, version, announce, setDraft, reloadNotes])

  const guard = useCallback(async (): Promise<boolean> => {
    if (!(await guardDraft())) return false
    if (!dirtyRef.current) return true
    const choice = await new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
      guardResolve.current?.('cancel')
      guardResolve.current = resolve
      setGuarding(true)
    })
    guardResolve.current = null
    setGuarding(false)
    if (choice === 'cancel') return false
    if (choice === 'discard') {
      useAppStore.getState().setOutputDraft(output.id, null)
      dirtyRef.current = false
      setDirtyState(false)
      return true
    }
    const saved = (await saveRef.current?.()) ?? false
    if (!saved) return false
    dirtyRef.current = false
    setDirtyState(false)
    return true
  }, [output.id, guardDraft])

  useEffect(() => {
    activeGuard = guard
    return () => {
      if (activeGuard === guard) activeGuard = null
      guardResolve.current?.('cancel')
      keepResolve.current?.('cancel')
    }
  }, [guard])

  const setMode = useCallback(
    async (next: OutputDetailMode, cmp?: { a: number; b: number }): Promise<boolean> => {
      const prev = modeRef.current
      if (prev === 'edit' && next !== 'edit' && !(await guard())) return false
      // Spec 14.3: leaving edit or compare gives focus back to what opened it (else Edit, else the heading), never the page.
      if (prev === 'preview' && next !== 'preview') modeOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      if (next === 'compare') setCompare(cmp ?? null)
      setModeState(next)
      setSelection(null)
      if (prev !== 'preview' && next === 'preview') {
        const opener = modeOpener.current
        modeOpener.current = null
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const active = document.activeElement
            if (active && active !== document.body && active.isConnected) return
            const section = heading.current?.closest('section')
            const target =
              (opener?.isConnected ? opener : null) ?? section?.querySelector<HTMLElement>('[data-testid=output-edit]') ?? heading.current
            target?.focus({ preventScroll: true })
          })
        )
      }
      return true
    },
    [guard]
  )
  const setTab = useCallback(
    (next: OutputDetailTab): void => {
      void (async () => {
        if (modeRef.current !== 'preview' && !(await setMode('preview'))) return
        setTabState(next)
      })()
    },
    [setMode]
  )
  const setVersion = useCallback(
    (n: number | null): void => {
      void (async () => {
        if (!(await guard())) return
        if (modeRef.current !== 'preview' && !(await setMode('preview'))) return
        setViewing(n)
        setSelection(null)
      })()
    },
    [guard, setMode]
  )

  const openRevise = useCallback((init?: ReviseInit): void => setRevise(init ?? {}), [])
  const showNote = useCallback((id: string | null): void => setShownNote(id), [])

  const value = useMemo<OutputDetailValue>(
    () => ({
      output,
      surface,
      version,
      currentVersion: current,
      isCurrent: version === current,
      setVersion,
      versions: versionsRead.data,
      reloadVersions: versionsRead.reload,
      notes: notesRead.data,
      reloadNotes: notesRead.reload,
      tab,
      setTab,
      mode,
      compare,
      setMode,
      dirty,
      setDirty,
      registerSave,
      guard,
      selection,
      setSelection,
      regionTool,
      setRegionTool,
      markMode,
      setMarkMode,
      draft,
      setDraft,
      shownNote,
      showNote,
      announce,
      openRevise
    }),
    [output, version, current, setVersion, versionsRead.data, versionsRead.reload, notesRead.data, notesRead.reload, tab, setTab, mode, compare, setMode, dirty, setDirty, registerSave, guard, selection, regionTool, markMode, draft, setDraft, shownNote, showNote, announce, openRevise, surface]
  )

  const external = useExternalEdit(output, versionsRead.data, announce)
  const onContextRef = useRef(onContext)
  onContextRef.current = onContext
  useEffect(() => {
    onContextRef.current?.(value)
  }, [value])

  // markOutputSeen: the user is looking at the current version. Only while the detail is really on screen: a pane folded
  // to its rail (1024x640) keeps the detail mounted but hidden, and the "New" badge must stay until it is seen.
  useEffect(() => {
    const el = heading.current?.closest('section')
    const mark = (): void => useAppStore.getState().markOutputSeen(output.id, current)
    if (!el || typeof IntersectionObserver === 'undefined') {
      mark()
      return undefined
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting && e.intersectionRect.width > 0)) mark()
    })
    io.observe(el)
    return () => io.disconnect()
  }, [output.id, current])

  // Esc leaves Full window first (and the dialog stays open); a second Esc closes it as before. An open menu keeps its own Esc.
  // Opening the Larger view lands focus on the drawing's viewport (spec 14.3) once it is drawn, unless the user moved
  // focus first (the Dialog puts it on its first control; any other element means the user chose).
  useEffect(() => {
    if (!larger) return undefined
    let first: Element | null = null
    let tries = 0
    let raf = 0
    const tick = (): void => {
      const active = document.activeElement
      if (tries === 1) first = active
      else if (tries > 1 && active !== first) return
      const vp = document.querySelector<HTMLElement>('[data-testid=output-dialog] [data-testid=diagram-viewport]')
      if (vp) {
        vp.focus({ preventScroll: true })
        return
      }
      if (++tries < 180) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [larger])
  useEffect(() => {
    if (!larger || !full) return undefined
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.querySelector(':popover-open')) return
      // A confirm opened from inside the Larger view (Delete, Remove) takes its own Esc first (spec 14.3).
      const t = e.target as Element | null
      const own = t?.closest('dialog, [role=dialog]')
      if (own && !own.querySelector('.output-dialog-body')) return
      e.preventDefault()
      e.stopPropagation()
      setFull(false)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [larger, full])

  const [hint] = useState(() => narrowHint === true && takeWideHint())
  const index = useRunIndexes().get(output.current?.runId ?? output.runId)
  useEffect(() => {
    // A revise request that continued the run switches the run view to the new chain member, which remounts this
    // detail: focus then goes back to Revise (spec 14.3: dialogs return to their opener) and the sentence is said again
    // in the new live region, instead of landing on the heading.
    const back = reviseReturn && reviseReturn.id === output.id && Date.now() < reviseReturn.until ? reviseReturn : null
    reviseReturn = null
    if (back) {
      // Revise is the toolbar's primary only for some kinds; otherwise it was started from the More menu.
      const sec = heading.current?.closest('section')
      const btn = sec?.querySelector<HTMLElement>('[data-testid=output-revise]') ?? sec?.querySelector<HTMLElement>('[data-testid=output-more]')
      if (btn) {
        btn.focus({ preventScroll: true })
        announce(REVISE_SENT_TEXT)
        return
      }
    }
    if (autoFocus !== false) heading.current?.focus({ preventScroll: true })
    // Focus once per shown output, never on a refresh of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [output.id])
  const missing = output.missing === true
  const tag = index !== undefined ? runTag(index) : undefined
  const agentCurrent = !output.current || output.current.source === 'agent'
  // provenanceLine puts the run tag between the role and the date; split around it so the tag can be the link.
  const marker = '\u0000'
  const [before, after] = (agentCurrent ? provenanceLine({ role: output.current?.role ?? output.role, createdAt: output.current?.at ?? output.updatedAt ?? output.createdAt }, marker) : '').split(marker)
  const openRun = (): void => {
    void useAppStore
      .getState()
      .focusRun(output.projectId, output.current?.runId ?? output.runId)
      .then(settleRunFocus)
      .catch((e) => say(cleanIpcError(e)))
  }
  const say = (text: string): void => {
    setNotice(text)
    onNotice?.(text)
  }
  const afterRemoved = (id: string): void => {
    closeLarger()
    onRemoved?.(id)
  }
  const openLarger = useCallback(() => setLarger(true), [])
  const closeCompare = useCallback(() => void setMode('preview'), [setMode])
  const closeEditor = useCallback(() => void setMode('preview'), [setMode])
  const onReviseClose = (r: OutputReviseResult | null): void => {
    setRevise(null)
    if (r && !('refused' in r)) {
      announce(REVISE_SENT_TEXT)
      reviseReturn = { id: output.id, until: Date.now() + 3000 }
    }
  }

  const provText = agentCurrent && tag ? `${before ?? ''}${tag}${after ?? ''}` : currentProvenance(output)
  const meta = <p className="output-detail-meta" data-testid="output-dialog-meta">{outputMetaLine(output)}</p>
  const versionRow = (
    <div className="output-version-row-head">
      <VersionSelect />
    </div>
  )
  const status = (
    <>
      <RevisionStatus />
      <ExternalEditStatus edit={external} output={output} onCompare={(a, b) => void setMode('compare', { a, b })} />
    </>
  )
  const tabsPrefix = `output-detail-${larger ? 'viewer' : 'detail'}`
  const panelId = panelDomId(tabsPrefix, tab === 'notes' && larger ? 'preview' : tab)
  const labelId = tabDomId(tabsPrefix, tab === 'notes' && larger ? 'preview' : tab)

  const toolbar = <Toolbar edit={external} onOpenLarger={openLarger} collapsed={larger} onNotice={say} onRemoved={afterRemoved} toolsStart={oldPane?.toolsStart} markTools={pane?.markTools} />
  const titleNode = (
    <>
      {showHidden(output.title)}
      {hasHidden(output.title) && (
        <Badge tone="attention" title={HIDDEN_SHOWN_TITLE}>
          Hidden characters shown
        </Badge>
      )}
    </>
  )
  const runLinkProv =
    agentCurrent && tag ? (
      <>
        {before}
        <Button variant="link" size="sm" className="output-run-link" testId="output-run-link" ariaLabel={`Open run ${tag}`} onClick={openRun}>
          {tag}
        </Button>
        {after}
      </>
    ) : (
      currentProvenance(output)
    )

  if (surface === 'detail') {
    // The Files page's viewer card (pages/Files.md section 3 "Viewer card header and tabs"): the title with one mono meta
    // line ("Markdown · v3 · Implementer · R13 · date", the run tag opens the run) and the header buttons at the right,
    // then the inset tabs, then the stage. The Larger view keeps its own head.
    const versions = output.versionCount ?? versionsRead.data?.length ?? 1
    return (
      <OutputDetailContext.Provider value={value}>
        <section className="output-detail" data-surface="detail" data-testid="output-detail" data-id={output.id} data-kind={output.kind} data-version={version} aria-labelledby="output-detail-heading">
          <header className="output-detail-top" data-testid="output-detail-top">
            <div className="output-detail-head">
              <div className="output-detail-title">
                <h2 id="output-detail-heading" ref={heading} data-testid="output-detail-heading" tabIndex={-1} className="output-detail-heading">
                  {titleNode}
                </h2>
                {!larger && (
                  <p className="output-detail-line" title={`${outputMetaLine(output)} · ${provText}`}>
                    <span className="output-detail-meta" data-testid="output-detail-meta">
                      {kindLabel(output.kind)}
                    </span>
                    {!missing && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="output-version-solo" data-testid="output-version-solo">
                          {versions > 1 ? `v${version} of ${versions}` : `v${version}`}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true"> · </span>
                    <span className="output-detail-prov" data-testid="output-detail-prov">
                      {runLinkProv}
                    </span>
                  </p>
                )}
              </div>
              {toolbar}
            </div>
            {output.description && !larger && <ClampText text={output.description} label={output.title} />}
            {missing && !larger && (
              <p className="output-missing" data-testid="output-missing">
                The file is gone from {output.relPath}. It was moved or deleted outside OrgAI.
              </p>
            )}
          </header>
          {!larger && (
            <div className="output-detail-notices" data-testid="output-detail-notices">
              {status}
              <OldVersionBanner />
            </div>
          )}
          {!larger && (
            <div className="output-detail-controls" data-testid="output-detail-controls">
              {!missing && <DetailTabs idPrefix={tabsPrefix} />}
              <EditReason />
            </div>
          )}
          {!larger && (
            // A tab body fades in once when the tab (or the mode) changes: motion-view, keyed by what it shows.
            <div className="output-detail-body motion-view" key={mode === 'preview' ? tab : mode} role="tabpanel" id={panelId} aria-labelledby={labelId}>
              <Body onCloseCompare={closeCompare} onCloseEditor={closeEditor} full={false} onToggleFull={toggleFull} onOpenLarge={openLarger} context="detail" />
            </div>
          )}
          {!larger && !announceTo && (
            <p className="sr-only" role="status" data-testid="output-live">
              {live}
            </p>
          )}
          {larger && <p className="output-detail-hint">Showing in the larger view.</p>}
        </section>
        {larger && (
          <OutputViewer
            value={value}
            onClose={closeLarger}
            full={full}
            live={live}
            notice={notice}
            head={
              <div className="output-viewer-head">
                {versionRow}
                {meta}
              </div>
            }
            tools={<ViewerTools edit={external} say={say} afterRemoved={afterRemoved} idPrefix={tabsPrefix} status={status} />}
            body={
              <div className="output-detail-body" role="tabpanel" id={panelId} aria-labelledby={labelId}>
                <Body onCloseCompare={closeCompare} onCloseEditor={closeEditor} full={full} onToggleFull={toggleFull} context="dialog" />
              </div>
            }
          />
        )}
        {guarding && <GuardDialog title={title} onChoose={(c) => guardResolve.current?.(c)} />}
        {keeping && <KeepDraftDialog description={keeping.description} onChoose={(c) => keepResolve.current?.(c)} />}
        {revise && (
          <ReviseDialog
            output={output}
            version={version}
            init={revise}
            dirty={dirty}
            onSaveFirst={async () => (await saveRef.current?.()) ?? false}
            onClose={onReviseClose}
          />
        )}
      </OutputDetailContext.Provider>
    )
  }

  return (
    <OutputDetailContext.Provider value={value}>
      <section className="output-detail" data-testid="output-detail" data-id={output.id} data-kind={output.kind} data-version={version} data-draft={surface === 'pane' && draft ? 'true' : undefined} aria-labelledby="output-detail-heading">
        <header className="output-detail-top" data-testid="output-detail-top">
        <div className="output-detail-head">
          {sheet ? <ExtBadge fileName={output.fileName} /> : <OutputKindIcon kind={output.kind} />}
          <div className="output-sheet-title">
          <h3
            id="output-detail-heading"
            ref={heading}
            data-testid={surface === 'pane' ? 'output-pane-title' : 'output-detail-heading'}
            tabIndex={-1}
            className="output-detail-heading"
          >
            {showHidden(output.title)}
            {hasHidden(output.title) && (
              <Badge tone="attention" title={HIDDEN_SHOWN_TITLE}>
                Hidden characters shown
              </Badge>
            )}
            {!sheet && <ExtBadge fileName={output.fileName} />}
          </h3>
          {sheet && <div className="output-sheet-identity">
            <SheetVersions />
            {sheet.versionNotice ?? <span data-testid="output-detail-meta">{kindLabel(output.kind)} · {showHidden(versionsRead.data?.find((item) => item.n === version)?.role ?? output.current?.role ?? output.role ?? 'Team')}</span>}
          </div>}
          </div>
          {!larger && !missing && !sheet && versionRow}
          {sheet?.larger}
          {sheet && <OutputActions output={output} onRemoved={afterRemoved} onNotice={say} lead={{ primary: null, canEdit: isEditableKind(output.kind) && editBlockedReason(output, value.isCurrent) === null && mode !== 'edit', editExternalApp: externalAppName(output.kind) && !missing && value.isCurrent && mode !== 'edit' ? externalAppName(output.kind) : null, onEdit: () => void setMode('edit'), onEditExternal: () => { void external.start().then((refusal) => { if (refusal) say(refusal) }) } }} />}
          {pane?.headEnd}
        </div>
        {hint && !larger && (
          <p className="output-detail-hint" data-testid="output-wide-hint">
            {WIDE_HINT_TEXT}
          </p>
        )}
        {!larger && !sheet && (
          <p className="output-detail-line" title={`${outputMetaLine(output)} · ${provText}`}>
            <span className="output-detail-meta" data-testid="output-detail-meta">
              {outputMetaLine(output)}
            </span>
            <span className="output-detail-sep" aria-hidden="true">
              ·
            </span>
            <span className="output-detail-prov" data-testid="output-detail-prov">
              {agentCurrent && tag ? (
                <>
                  {before}
                  <Button variant="link" testId="output-run-link" ariaLabel={`Open run ${tag}`} onClick={openRun}>
                    {tag}
                  </Button>
                  {after}
                </>
              ) : (
                currentProvenance(output)
              )}
            </span>
          </p>
        )}
        {output.description && !larger && !sheet && <ClampText text={output.description} label={output.title} />}
        {missing && !larger && !sheet && (
          <p className="output-missing" data-testid="output-missing">
            The file is gone from {output.relPath}. It was moved or deleted outside OrgAI.
          </p>
        )}
        </header>
        {!larger && (
          <div className="output-detail-notices" data-testid="output-detail-notices">
            {status}
            <OldVersionBanner />
            {oldPane?.banners}
          </div>
        )}
        {sheet ? sheet.tabs : <BarRow tabs={!larger && !missing && <DetailTabs idPrefix={tabsPrefix} />} reason={!larger}>
          <Toolbar edit={external} onOpenLarger={openLarger} collapsed={larger} onNotice={say} onRemoved={afterRemoved} toolsStart={oldPane?.toolsStart} markTools={pane?.markTools} />
        </BarRow>}
        {!larger && (
          <div className="output-detail-body" role={sheet ? undefined : 'tabpanel'} id={sheet ? undefined : panelId} aria-labelledby={sheet ? undefined : labelId}>
            {sheet && (missing || output.kind === 'other') ? (
              <div className="output-sheet-fallback" data-testid={missing ? 'output-missing' : 'output-preview-none'}>
                <ExtBadge fileName={output.fileName} />
                <strong>{missing ? 'This file is missing' : showHidden(output.title)}</strong>
                <p>{missing ? 'It was moved or deleted outside OrgAI.' : 'Archives open in your file manager.'}</p>
                <OutputActions output={output} fallback onRemoved={afterRemoved} onNotice={say} />
              </div>
            ) : <Body onCloseCompare={closeCompare} onCloseEditor={closeEditor} full={false} onToggleFull={toggleFull} onOpenLarge={openLarger} context="detail" compactBar={sheet ? { host: barHost, marking: sheet.marking, tools: sheet.markTools } : undefined} />}
          </div>
        )}
        {sheet && <div className="output-compact-bar" ref={setBarHost} />}
        {!larger && pane?.footer}
        {!larger && !announceTo && (
          <p className="sr-only" role="status" data-testid="output-live">
            {live}
          </p>
        )}
        {larger && <p className="output-detail-hint">Showing in the larger view.</p>}
      </section>
      {larger && (
        <OutputViewer
          value={value}
          onClose={closeLarger}
          full={full}
          live={live}
          notice={notice}
          head={
            <div className="output-viewer-head">
              {versionRow}
              {meta}
            </div>
          }
          tools={
            <ViewerTools edit={external} say={say} afterRemoved={afterRemoved} idPrefix={tabsPrefix} status={status} />
          }
          body={
            <div className="output-detail-body" role="tabpanel" id={panelId} aria-labelledby={labelId}>
              <Body onCloseCompare={closeCompare} onCloseEditor={closeEditor} full={full} onToggleFull={toggleFull} context="dialog" />
            </div>
          }
        />
      )}
      {guarding && <GuardDialog title={title} onChoose={(c) => guardResolve.current?.(c)} />}
      {keeping && <KeepDraftDialog description={keeping.description} onChoose={(c) => keepResolve.current?.(c)} />}
      {revise && (
        <ReviseDialog
          output={output}
          version={version}
          init={revise}
          dirty={dirty}
          onSaveFirst={async () => (await saveRef.current?.()) ?? false}
          onClose={onReviseClose}
        />
      )}
    </OutputDetailContext.Provider>
  )
}

/** Banner, toolbar, status and tabs of the Larger view (they read the viewer's context from where they render). */
function ViewerTools({ edit, say, afterRemoved, idPrefix, status }: { edit: ExternalEdit; say(t: string): void; afterRemoved(id: string): void; idPrefix: string; status: ReactElement }): ReactElement {
  return (
    <div className="output-viewer-tools">
      {status}
      <OldVersionBanner />
      <BarRow tabs={<DetailTabs idPrefix={`${idPrefix}`} />} reason>
        <Toolbar edit={edit} onOpenLarger={() => undefined} collapsed={false} onNotice={say} onRemoved={afterRemoved} />
      </BarRow>
    </div>
  )
}
