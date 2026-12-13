import type { ReactElement } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Pencil, Sparkles, Trash2 } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import type { SkillDraft, SkillLibraryInfo } from '@shared/types'
import { SKILL_BODY_MAX_CHARS } from '@shared/types'
import { draftProblems, hasDraftProblems, libraryRemoveLines, skillElevatedHint, skillScriptPaths, sourceLabel, usedByList } from '../../lib/skills'
import { cleanIpcError } from '../../lib/ipcError'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Dialog } from '../ui/Dialog'
import { useConfirm } from '../ui/ConfirmDialog'
import { EmptyState } from '../ui/EmptyState'
import { Input } from '../ui/Input'
import { rowClass } from '../ui/Row'
import { SearchField } from '../ui/SearchField'
import { Status } from '../ui/Status'
import { Textarea } from '../ui/Textarea'
import { usePaneAction } from '../settings/paneActions'
import { APP_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { useSkillLibrary } from './useSkillLibrary'

type Modal = { kind: 'form'; editing?: SkillLibraryInfo } | { kind: 'detail'; id: string } | null
type Filter = 'all' | 'used' | 'unused'

/** "Updated 18 Nov 2026" from an ISO timestamp; '' when unknown. */
function updatedLine(iso: string | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `Updated ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
}

const fileCount = (n: number): string => `${n} file${n === 1 ? '' : 's'}`

/**
 * App settings > Skills (Settings.md Part 4): one card "Your skills" with a row per library skill (name; source, files,
 * where it is used and the script warning as the meta line; Details and Edit). Details opens a dialog with a plain-text
 * preview of the instructions and Remove. New skill and Add from folder sit in the frame's context row
 * (`usePaneAction`). Skill text is untrusted: names, descriptions and instructions render as text nodes only.
 */
export default function SkillLibrarySection(): ReactElement {
  const lib = useSkillLibrary()
  const [modal, setModal] = useState<Modal>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  // Bumped when the edit form closes, so an open detail re-reads the instructions (a body-only edit changes no listed field).
  const [previewTick, setPreviewTick] = useState(0)
  const { confirm, dialog } = useConfirm()

  const addFolder = async (): Promise<void> => {
    if (adding) return
    setActionError(null)
    setAdding(true)
    try {
      await lib.addFromFolder()
    } catch (e) {
      setActionError(cleanIpcError(e))
    } finally {
      setAdding(false)
    }
  }
  usePaneAction('skill-new', () => setModal({ kind: 'form' }))
  usePaneAction('skill-add-folder', () => void addFolder())

  const remove = async (info: SkillLibraryInfo): Promise<void> => {
    const lines = libraryRemoveLines(info.usedBy)
    const ok = await confirm({
      title: `Remove ${info.entry.name} from the library?`,
      body:
        lines.length > 0 ? (
          <div className="stack-2" data-testid="skill-library-remove-body">
            <p>These projects lose the skill, and the roles named lose their access to it:</p>
            <ul className="skill-remove-list">
              {lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <p>Its files are deleted from the library.</p>
          </div>
        ) : (
          <p>No project uses this skill. Its files are deleted from the library.</p>
        ),
      confirmLabel: 'Remove from library',
      danger: true
    })
    if (!ok) return
    setActionError(null)
    try {
      await lib.remove(info.entry.id)
      setModal(null)
      setStatus(`Removed ${info.entry.name} from the library.`)
      // The removed skill's dialog (and its Remove button) is gone: land on New skill, which is always there.
      window.setTimeout(() => document.querySelector<HTMLElement>('[data-testid=skill-library-new]')?.focus(), 60)
    } catch (e) {
      setActionError(cleanIpcError(e))
    }
  }

  const list = lib.library
  const q = query.trim().toLowerCase()
  const shown = (list ?? []).filter((info) => {
    const used = usedByList(info.usedBy).length > 0
    if (filter === 'used' && !used) return false
    if (filter === 'unused' && used) return false
    if (!q) return true
    return `${info.entry.name} ${info.entry.description} ${sourceLabel(info.entry.source)}`.toLowerCase().includes(q)
  })
  const detail = modal?.kind === 'detail' ? (list ?? []).find((i) => i.entry.id === modal.id) : undefined

  return (
    <div id={APP_SETTINGS_SECTIONS.skillLibrary} className="settings-block" data-testid="skill-library">
      <Card
        title="Your skills"
        count={list && list.length > 0 ? list.length : undefined}
        action={
          <Button variant="link" icon={Sparkles} testId="skill-library-helper" onClick={() => void useAppStore.getState().openAssistant('skills', { fresh: true })}>
            Ask the Skills helper
          </Button>
        }
      >
        <p className="settings-block-hint">Define a skill once; any project can link it.</p>
        <p className="sr-only" role="status" aria-live="polite" data-testid="skill-library-status">
          {status}
        </p>
        {actionError && (
          <Banner tone="danger" title="That did not work">
            {actionError}
          </Banner>
        )}
        {lib.error && list === null ? (
          <Banner
            tone="danger"
            title="Could not load the skill library"
            actions={
              <Button size="sm" onClick={lib.refresh}>
                Retry
              </Button>
            }
          >
            {lib.error}
          </Banner>
        ) : list === null ? (
          <div className="settings-skeleton" aria-busy="true" aria-label="Loading the skill library">
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        ) : list.length === 0 ? (
          <EmptyState
            inline
            title="No skills yet."
            description="Write one with New skill, or add a folder that holds a SKILL.md."
            testId="skill-library-empty"
          />
        ) : (
          <div className="settings-list-block" data-testid="skill-gallery">
            <div className="settings-list-tools">
              <SearchField value={query} onChange={setQuery} label="Search skills" placeholder={`Search ${list.length} ${list.length === 1 ? 'skill' : 'skills'}`} testId="skill-library-search" />
              <div className="settings-chips" role="group" aria-label="Show">
                {(
                  [
                    ['all', 'All'],
                    ['used', 'In use'],
                    ['unused', 'Not used yet']
                  ] as const
                ).map(([id, label]) => (
                  <Chip key={id} selected={filter === id} onClick={() => setFilter(id)} data-testid="skill-library-filter">
                    {label}
                  </Chip>
                ))}
              </div>
            </div>
            {shown.length === 0 ? (
              <EmptyState
                inline
                title="No skill matches."
                actions={
                  <Button
                    size="sm"
                    variant="link"
                    onClick={() => {
                      setQuery('')
                      setFilter('all')
                    }}
                  >
                    Show all skills
                  </Button>
                }
              />
            ) : (
              <div className="ui-list is-flush" role="list" aria-label="Library skills">
                {shown.map((info) => {
                  const { entry } = info
                  const used = usedByList(info.usedBy)
                  const hint = skillElevatedHint(skillScriptPaths(entry.files))
                  const meta = [sourceLabel(entry.source), fileCount(entry.files.length), used.length > 0 ? `used in ${used.length} ${used.length === 1 ? 'project' : 'projects'}` : 'not used yet', updatedLine(entry.updatedAt)]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <div key={entry.id} role="listitem" className={rowClass({})} data-testid="skill-library-row" data-name={entry.name} data-id={entry.id}>
                      <span className="ui-row-main">
                        <span className="ui-row-title">{entry.name}</span>
                        <span className="ui-row-meta">{meta}</span>
                        {entry.description && <span className="ui-row-meta settings-clamp">{entry.description}</span>}
                      </span>
                      <span className="ui-row-end">
                        {hint && <Status state="needs">{hint}</Status>}
                        <Button size="sm" variant="ghost" testId="skill-library-open" ariaLabel={`Details of ${entry.name}`} onClick={() => setModal({ kind: 'detail', id: entry.id })}>
                          Details
                        </Button>
                        <Button size="sm" icon={Pencil} testId="skill-library-edit" ariaLabel={`Edit ${entry.name}`} onClick={() => setModal({ kind: 'form', editing: info })}>
                          Edit
                        </Button>
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </Card>
      {detail && (
        <SkillDetail
          key={detail.entry.id}
          info={detail}
          lib={lib}
          tick={previewTick}
          onClose={() => setModal(null)}
          onEdit={() => setModal({ kind: 'form', editing: detail })}
          onRemove={() => void remove(detail)}
        />
      )}
      {modal?.kind === 'form' && (
        <LibraryForm
          key={modal.editing?.entry.id ?? 'new'}
          editing={modal.editing}
          lib={lib}
          takenNames={(list ?? []).filter((i) => i.entry.id !== modal.editing?.entry.id).map((i) => i.entry.name)}
          onClose={() => {
            setModal(null)
            setPreviewTick((t) => t + 1)
          }}
        />
      )}
      {dialog}
    </div>
  )
}

/** Most characters of a skill's instructions shown in the detail's preview (plain text, never rendered). */
const PREVIEW_CHARS = 1200

/**
 * A skill's details (a dialog from its row): what it is for, where it came from, a plain-text preview of its
 * instructions (read from the library on demand), which projects and roles use it, and Edit / Remove.
 */
function SkillDetail({
  info,
  lib,
  tick,
  onClose,
  onEdit,
  onRemove
}: {
  info: SkillLibraryInfo
  lib: ReturnType<typeof useSkillLibrary>
  tick: number
  onClose: () => void
  onEdit: () => void
  onRemove: () => void
}): ReactElement {
  const { entry } = info
  const hint = skillElevatedHint(skillScriptPaths(entry.files))
  const used = usedByList(info.usedBy)
  const uid = useId()
  const [body, setBody] = useState<string | null>(null)
  const [bodyError, setBodyError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setBody(null)
    setBodyError(null)
    lib
      .read(entry.id)
      .then((c) => live && setBody(c.body))
      .catch((e) => live && setBodyError(cleanIpcError(e)))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id, entry.updatedAt, tick])
  // Bidi overrides and isolates would let untrusted text reorder what the preview shows: shown as a visible mark instead.
  const visible = body === null ? null : body.replace(/[‪-‮⁦-⁩‎‏]/g, '�')
  const cut = visible !== null && visible.length > PREVIEW_CHARS
  const preview = visible === null ? null : cut ? visible.slice(0, PREVIEW_CHARS).trimEnd() : visible
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={entry.name}
      description={[sourceLabel(entry.source), fileCount(entry.files.length), updatedLine(entry.updatedAt)].filter(Boolean).join(' · ')}
      testId="skill-library-detail-dialog"
      footer={
        <>
          <Button variant="danger" icon={Trash2} ariaLabel={`Remove ${entry.name} from the library`} testId="skill-library-remove" onClick={onRemove}>
            Remove
          </Button>
          <Button icon={Pencil} ariaLabel={`Edit ${entry.name}`} onClick={onEdit}>
            Edit
          </Button>
          <Button variant="primary" autoFocusDialog onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="stack-3 skill-detail" data-testid="skill-library-detail" data-id={entry.id}>
        {hint ? (
          <Banner tone="warning" title={hint}>
            Look at its files before you give it to a role that can run commands.
          </Banner>
        ) : (
          entry.description && <p className="settings-block-hint">{entry.description}</p>
        )}
        <section className="stack-2" data-testid="skill-library-preview" aria-labelledby={`${uid}-instr`}>
          <h3 className="settings-dialog-subtitle" id={`${uid}-instr`}>
            Instructions
          </h3>
          {bodyError ? (
            <p className="invalid-text">{bodyError}</p>
          ) : preview === null ? (
            <div className="skeleton w-70" aria-label="Loading the instructions" />
          ) : (
            // Scrolls when long, so it takes focus (keyboard scrolling) and is named.
            <pre className="code-block skill-detail-body" tabIndex={0} role="region" aria-label={`Instructions of ${entry.name}`}>
              {preview || 'No instructions yet.'}
            </pre>
          )}
          {cut && body !== null && (
            <p className="settings-block-hint" data-testid="skill-library-preview-cut">
              First {PREVIEW_CHARS.toLocaleString('en-US')} of {body.length.toLocaleString('en-US')} characters. Edit to read all of it.
            </p>
          )}
        </section>
        <section className="stack-2" data-testid="skill-library-used-by" aria-labelledby={`${uid}-used`}>
          <h3 className="settings-dialog-subtitle" id={`${uid}-used`}>
            Projects and roles that use it
          </h3>
          {used.length === 0 ? (
            <p className="settings-block-hint">Not used by any project</p>
          ) : (
            <ul className="settings-plain-list">
              {used.map((p) => (
                <li key={p.projectId}>
                  <span>{p.projectName}</span>
                  {p.roles.length > 0 && <span className="muted"> · {p.roles.join(', ')}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
        <div>
          <Button variant="link" icon={Sparkles} onClick={() => void useAppStore.getState().openAssistant('skills', { fresh: true })}>
            Ask the Skills helper to improve it
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

function LibraryForm({
  editing,
  lib,
  takenNames,
  onClose
}: {
  editing?: SkillLibraryInfo
  lib: ReturnType<typeof useSkillLibrary>
  takenNames: string[]
  onClose: () => void
}): ReactElement {
  const [draft, setDraft] = useState<SkillDraft>({
    name: editing?.entry.name ?? '',
    description: editing?.entry.description ?? '',
    body: ''
  })
  const [loading, setLoading] = useState(!!editing)
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  const loadedBody = useRef('')
  const { confirm, dialog } = useConfirm()

  useEffect(() => {
    if (!editing) return undefined
    let live = true
    lib
      .read(editing.entry.id)
      .then((c) => {
        if (!live) return
        loadedBody.current = c.body
        setDraft((d) => ({ ...d, body: c.body }))
      })
      .catch((e) => live && setError(cleanIpcError(e)))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.entry.id])

  const problems = draftProblems(draft)
  const duplicate = takenNames.some((n) => n.toLowerCase() === draft.name.trim().toLowerCase()) ? 'A library skill with this name already exists.' : null
  const nameProblem = problems.name ?? duplicate
  const invalid = hasDraftProblems(problems) || !!duplicate
  const show = touched
  const set = (p: Partial<SkillDraft>): void => setDraft((d) => ({ ...d, ...p }))

  const save = async (): Promise<void> => {
    setTouched(true)
    if (invalid || saving) return
    setSaving(true)
    setError(null)
    try {
      if (editing) await lib.update(editing.entry.id, draft)
      else await lib.create(draft)
      onClose()
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      setSaving(false)
    }
  }

  const dirty = editing
    ? draft.name !== editing.entry.name || draft.description !== editing.entry.description || (!loading && draft.body !== loadedBody.current)
    : draft.name !== '' || draft.description !== '' || draft.body !== ''
  // Esc, the backdrop, the close button and Cancel all ask before they throw away typed work.
  const requestClose = async (): Promise<void> => {
    if (saving) return
    if (dirty) {
      const ok = await confirm({
        title: 'Discard your changes?',
        body: 'What you typed in this form is not saved.',
        confirmLabel: 'Discard',
        danger: true
      })
      if (!ok) return
    }
    onClose()
  }

  return (
    <>
      <Dialog
        open
        onClose={() => void requestClose()}
        size="lg"
        title={editing ? `Edit ${editing.entry.name}` : 'New skill'}
        description="A name, when to use it, and the instructions."
        testId="skill-library-form"
        footer={
          <>
            <Button onClick={() => void requestClose()}>Cancel</Button>
            <Button variant="primary" disabled={saving || loading} onClick={() => void save()}>
              {editing ? 'Save skill' : 'Create skill'}
            </Button>
          </>
        }
      >
        <div className="stack-3 skill-lib-form">
          {error && (
            <Banner tone="danger" title="Could not save the skill">
              {error}
            </Banner>
          )}
          <div className="field">
            <label htmlFor={`${id}-name`}>Name</label>
            <Input
              id={`${id}-name`}
              data-autofocus
              mono
              value={draft.name}
              invalid={show && !!nameProblem}
              aria-describedby={show && nameProblem ? `${id}-name-err` : undefined}
              onChange={(v) => set({ name: v })}
            />
            {show && nameProblem && (
              <span id={`${id}-name-err`} className="invalid-text">
                {nameProblem}
              </span>
            )}
          </div>
          <div className="field">
            <label htmlFor={`${id}-desc`}>Description</label>
            <Textarea
              id={`${id}-desc`}
              rows={2}
              value={draft.description}
              invalid={show && !!problems.description}
              aria-describedby={show && problems.description ? `${id}-desc-err` : undefined}
              onChange={(v) => set({ description: v })}
              placeholder="When should an agent use this skill?"
            />
            {show && problems.description && (
              <span id={`${id}-desc-err`} className="invalid-text">
                {problems.description}
              </span>
            )}
          </div>
          <div className="field">
            <label htmlFor={`${id}-body`}>Instructions</label>
            <Textarea
              id={`${id}-body`}
              mono
              rows={10}
              value={draft.body}
              disabled={loading}
              invalid={show && !!problems.body}
              aria-describedby={show && problems.body ? `${id}-body-err` : `${id}-body-hint`}
              onChange={(v) => set({ body: v })}
            />
            {show && problems.body ? (
              <span id={`${id}-body-err`} className="invalid-text">
                {problems.body}
              </span>
            ) : (
              <span id={`${id}-body-hint`} className="hint">
                Markdown, at most {SKILL_BODY_MAX_CHARS.toLocaleString('en-US')} characters ({draft.body.length.toLocaleString('en-US')} used).
                {editing && editing.entry.files.length > 1 ? ' The skill’s other files are kept as they are.' : ''}
              </span>
            )}
          </div>
        </div>
      </Dialog>
      {dialog}
    </>
  )
}
