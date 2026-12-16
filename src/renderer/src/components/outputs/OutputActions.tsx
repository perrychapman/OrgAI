import type { KeyboardEvent, ReactElement } from 'react'
import { useId, useRef, useState } from 'react'
import { Copy, ExternalLink, FolderOpen, Link2, MessageSquareQuote, MoreHorizontal, Pencil, Save, SquarePen, Trash2, X } from 'lucide-react'
import { OUTPUT_DESCRIPTION_MAX_CHARS, OUTPUT_TITLE_MAX_CHARS, type OutputReviseResult, type RunOutput } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { canDeleteOutput, canOpenOutput, canReviseFallback, mergeOutput, previewCacheFor, previewKey } from '../../lib/outputs'
import { forgetBody } from '../../lib/outputVersions'
import { menuLeadActions, type MenuLead, type PrimaryAction } from '../../lib/outputToolbar'
import { COPY_FAILED, SOURCE_COPIED } from '../../lib/diagramExport'
import { cleanIpcError } from '../../lib/ipcError'
import { HIDDEN_OR_CONTROL_RUN, showHidden } from '../../lib/hiddenChars'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Icon } from '../ui/Icon'
import { Input } from '../ui/Input'
import { Popover } from '../ui/Popover'
import { Textarea } from '../ui/Textarea'
import { useConfirm } from '../ui/ConfirmDialog'
import { useDeleteOutputs } from './DeleteOutputs'
import ReviseDialog from './ReviseDialog'
import { useOutputDetail } from './outputDetailContext'
import '../../styles/outputs.css'

/** Arrow keys, Home and End move between the menu's items (the Popover focuses the first one on open). */
export function onMenuKey(e: KeyboardEvent<HTMLDivElement>): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled), [role=menuitemradio]:not(:disabled)'))
  if (items.length === 0) return
  e.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
  items[next]?.focus()
}

/** A title for a sentence: no control, bidi or zero-width characters. */
const plainTitle = (s: string): string => s.replace(HIDDEN_OR_CONTROL_RUN, '').trim() || 'this output'

/** Kinds whose preview is the file's own text, so "Copy source" has something to copy. */
const SOURCE_KINDS: ReadonlySet<string> = new Set(['markdown', 'text', 'csv', 'json', 'mermaid', 'svg'])

/**
 * What the detail's toolbar already shows, so More adds only the rest: the primary action and the controls the detail
 * owns (edit, edit in the Office app). Absent in the run side tab rows, where More keeps its own items.
 */
export interface OutputActionsLead {
  primary: PrimaryAction | null
  /** In-app Edit is offered right now. */
  canEdit: boolean
  /** Name of the Office app ("Word") when Edit in it is offered on the shown version, else null. */
  editExternalApp: string | null
  editExternalTitle?: string
  onEdit(): void
  onEditExternal(): void
  /** The Files page header shows several lead actions at once (headButtons): More then leaves out every one shown. */
  shown?: MenuLead
}

export const OUTPUT_OPEN_HINT = 'OrgAI does not open this kind of file. Show it in its folder instead.'

/** Rename: title and description, no file change and no new version. */
function RenameDialog({ output, onClose, onDone }: { output: RunOutput; onClose(): void; onDone(o: RunOutput): void }): ReactElement {
  const [title, setTitle] = useState(output.title)
  const [description, setDescription] = useState(output.description ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const o = await window.orgai.outputs.update({ projectId: output.projectId, outputId: output.id, title: title.trim(), description: description.trim() })
      onDone(o)
    } catch (e) {
      setError(cleanIpcError(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Rename output"
      description="The file keeps its own name."
      testId="output-rename-dialog"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" testId="output-rename-save" loading={busy} disabled={busy || title.trim() === ''} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="output-rename-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim()) void save()
        }}
      >
        <label htmlFor="output-rename-title">Name</label>
        <Input id="output-rename-title" data-testid="output-rename-title" value={title} maxLength={OUTPUT_TITLE_MAX_CHARS} onChange={setTitle} data-autofocus />
        <label htmlFor="output-rename-description">Description (optional)</label>
        <Textarea id="output-rename-description" data-testid="output-rename-description" value={description} maxLength={OUTPUT_DESCRIPTION_MAX_CHARS} rows={3} onChange={setDescription} />
        {error && (
          <p className="output-versions-error" role="alert" data-testid="output-rename-error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  )
}

/**
 * The More actions menu of one output (docs/design/outputs-2.md section 7): Open, Show in folder, Save as, Copy path,
 * Rename, Copy source, Ask the team to revise, Remove from list and Delete. Every answer goes to `onNotice`.
 */
export default function OutputActions({
  output,
  onRemoved,
  onNotice,
  lead,
  fallback
}: {
  output: RunOutput
  onRemoved?: (id: string) => void
  onNotice?: (text: string) => void
  lead?: OutputActionsLead
  /** The sheet's missing-file or no-viewer primary action. */
  fallback?: boolean
}): ReactElement {
  const uid = useId()
  const wrap = useRef<HTMLSpanElement>(null)
  const ctx = useOutputDetail()
  const { confirm, dialog } = useConfirm()
  const { deleteOutputs, dialog: deleteDialog } = useDeleteOutputs()
  const [renaming, setRenaming] = useState(false)
  const [revising, setRevising] = useState(false)
  const title = plainTitle(output.title)
  const ref = { projectId: output.projectId, outputId: output.id }
  // One route per message: the surface's handler when there is one (it shows and speaks it), else the detail's output-live.
  const notice = (text: string): void => {
    if (onNotice) onNotice(text)
    else ctx?.announce(text)
  }
  const run = async (fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
    } catch (e) {
      notice(cleanIpcError(e))
    }
  }
  const shell = (call: () => Promise<string>): Promise<void> =>
    run(async () => {
      const answer = await call()
      if (answer) notice(answer)
    })
  const removed = (list: RunOutput[], text: string): void => {
    useAppStore.getState().setOutputs(output.projectId, list)
    notice(text)
    onRemoved?.(output.id)
  }
  const open = canOpenOutput(output)
  const missing = output.missing === true
  const olderVersion = ctx && !ctx.isCurrent ? ctx.version : null
  const copySource = (): void => {
    void run(async () => {
      // The cached preview holds the text; a miss fetches it (and caches it for the viewer).
      const cache = previewCacheFor(output.projectId)
      const key = previewKey(output, olderVersion)
      let p = cache.get(key)
      if (!p) {
        p = await window.orgai.outputs.preview(olderVersion === null ? ref : { ...ref, version: olderVersion })
        cache.set(key, p)
      }
      if (p.kind !== 'text' && p.kind !== 'svg') {
        notice('There is no source to copy for this file.')
        return
      }
      try {
        await navigator.clipboard.writeText(p.text)
      } catch {
        notice(COPY_FAILED)
        return
      }
      notice(SOURCE_COPIED)
    })
  }

  // An item that opens a dialog or a mode: focus goes back to the More button first, so the dialog (or the editor) returns
  // focus to a control that stays mounted, never to the menu item that is about to leave.
  const item = (testId: string, icon: typeof FolderOpen, label: string, onClick: () => void, danger?: boolean, title?: string): ReactElement => (
    <button
      type="button"
      role="menuitem"
      className={`output-menuitem${danger ? ' danger' : ''}`}
      data-testid={testId}
      title={title}
      onClick={() => {
        wrap.current?.querySelector<HTMLElement>('[data-testid=output-more]')?.focus({ preventScroll: true })
        onClick()
      }}
    >
      <Icon icon={icon} size="sm" />
      {label}
    </button>
  )

  const revise = (): void => {
    if (ctx) ctx.openRevise()
    else setRevising(true)
  }
  const avail = { canEdit: lead?.canEdit ?? false, canEditExternal: lead?.editExternalApp != null, canOpen: open, canRevise: canReviseFallback(output) }
  const shown = lead?.shown
  const inMenu = shown
    ? { edit: avail.canEdit && !shown.edit, editExternal: avail.canEditExternal && !shown.editExternal, open: avail.canOpen && !shown.open, revise: avail.canRevise && !shown.revise }
    : lead
      ? menuLeadActions(lead.primary, avail)
      : { edit: false, editExternal: false, open: avail.canOpen, revise: avail.canRevise }
  const reviseLabel = ctx && !ctx.isCurrent ? 'Ask the team to revise the current version…' : 'Ask the team to revise…'
  const hintId = !open && !missing ? `${uid}-open-hint` : undefined
  const forget = (): void => {
    void run(async () => {
      const ok = await confirm({
        title: `Remove ${title} from OrgAI?`,
        body: forgetBody(showHidden(output.relPath)),
        confirmLabel: 'Remove',
        danger: true,
        confirmTestId: 'output-forget-confirm'
      })
      if (ok) removed(await window.orgai.outputs.forget(ref), `Removed ${title} from the list.`)
    })
  }
  if (fallback) {
    return (
      <span className="output-actions-wrap">
        {missing
          ? <Button size="sm" onClick={forget}>Remove from list</Button>
          : <Button size="sm" onClick={() => void shell(() => open ? window.orgai.outputs.open(ref) : window.orgai.outputs.reveal(ref))}>{open ? 'Open' : 'Show in folder'}</Button>}
        {dialog}
      </span>
    )
  }
  return (
    <span className="output-actions-wrap" ref={wrap}>
      {hintId && (
        <span id={hintId} className="sr-only">
          {OUTPUT_OPEN_HINT}
        </span>
      )}
      <Popover
        trigger={<Icon icon={MoreHorizontal} size="sm" />}
        triggerClassName="icon-btn size-sm"
        triggerLabel={`More actions for ${title}`}
        triggerTitle={`More actions for ${title}`}
        triggerTestId="output-more"
        triggerDescribedBy={hintId}
        label={`Actions for ${title}`}
        role="menu"
        placement="bottom-end"
        testId="output-actions"
      >
        {({ close }) => (
          <div className="output-menu" role="presentation" onKeyDown={onMenuKey}>
            {lead && inMenu.edit && item('output-edit', Pencil, 'Edit', () => { close(); lead.onEdit() })}
            {lead && inMenu.editExternal && item('output-edit-external', SquarePen, `Edit in ${lead.editExternalApp}`, () => { close(); lead.onEditExternal() }, false, lead.editExternalTitle)}
            {inMenu.open && item('output-open', ExternalLink, ctx?.surface === 'pane' ? 'Open in another app' : 'Open', () => { close(); void shell(() => window.orgai.outputs.open(ref)) })}
            {inMenu.revise && item('output-revise', MessageSquareQuote, reviseLabel, () => { close(); revise() })}
            {!open && !missing && (
              <p className="output-menu-hint" data-testid="output-open-hint" aria-hidden="true">
                {OUTPUT_OPEN_HINT}
              </p>
            )}
            {!missing && item('output-reveal', FolderOpen, 'Show in folder', () => { close(); void shell(() => window.orgai.outputs.reveal(ref)) })}
            {!missing &&
              item('output-save-as', Save, 'Save as…', () => {
                close()
                void run(async () => {
                  const r = await window.orgai.outputs.saveAs(ref)
                  if ('path' in r) notice(`Saved a copy to ${r.path}.`)
                })
              })}
            {item('output-copy-path', Link2, 'Copy path', () => {
              close()
              void run(async () => {
                await navigator.clipboard.writeText(output.path)
                notice('Copied the path.')
              })
            })}
            {item('output-rename', Pencil, 'Rename…', () => { close(); setRenaming(true) })}
            {!missing && SOURCE_KINDS.has(output.kind) && item('output-copy-source', Copy, 'Copy source', () => { close(); copySource() })}
            <div className="output-menu-sep" role="separator" />
            {item('output-forget', X, 'Remove from list', () => {
              close()
              forget()
            })}
            {canDeleteOutput(output) &&
              item(
                'output-delete',
                Trash2,
                ctx?.surface === 'pane' ? 'Delete file…' : 'Delete…',
                () => {
                  close()
                  void run(async () => {
                    const r = await deleteOutputs([output])
                    if (!r) return
                    if (r.problems.length) {
                      notice(r.problems[0])
                      return
                    }
                    removed(r.list ?? [], `Deleted ${title}.`)
                  })
                },
                true
              )}
          </div>
        )}
      </Popover>
      {renaming && (
        <RenameDialog
          output={output}
          onClose={() => setRenaming(false)}
          onDone={(o) => {
            const st = useAppStore.getState()
            st.setOutputs(output.projectId, mergeOutput(st.outputsByProject[output.projectId], o))
            setRenaming(false)
            notice('Renamed.')
          }}
        />
      )}
      {revising && !ctx && (
        <ReviseDialog
          output={output}
          onClose={(r: OutputReviseResult | null) => {
            setRevising(false)
            if (r && !('refused' in r)) notice('Sent to the team. They will add a new version.')
          }}
        />
      )}
      {dialog}
      {deleteDialog}
    </span>
  )
}
