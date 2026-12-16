import type { ReactElement, ReactNode } from 'react'
import { useEffect, useId, useState } from 'react'
import type { ProjectPathCheck, QuickRunTeam } from '@shared/types'
import { chatSummaryLine } from '../../lib/assistants'
import { folderName } from '../../lib/paths'
import { pathStatus } from '../../lib/projectsForm'
import { CHAT_CHANGES_SWITCH, chatChangesHint } from '../../lib/chatPermissions'
import { useAppStore } from '../../store/useAppStore'
import { Button, buttonClass } from '../ui/Button'
import { Input } from '../ui/Input'
import { Switch } from '../ui/Switch'

const TEAMS: { value: QuickRunTeam; label: string }[] = [
  { value: 'single', label: 'One assistant' },
  { value: 'default', label: 'Use the app’s default team' }
]

export interface ChatStartChoices {
  folder: string
  team: QuickRunTeam
  allowEdits: boolean
}

/**
 * The new-chat screen's quiet options under the box (Chat.md section 11, OPEN-QUESTIONS.md 24): the summary line, and one
 * disclosure holding "Work in a folder" (typed, pasted or browsed; checked like the New project form, 300 ms debounce), the
 * Team choice and the "Let it make changes" switch. Nothing here starts or sends anything. The panel is forced open while a
 * folder is typed or an error shows, so a chosen folder is never hidden.
 */
export default function ChatStartOptions({ value, onChange, extra }: { value: ChatStartChoices; onChange: (next: ChatStartChoices) => void; extra?: ReactNode }): ReactElement {
  const openProject = useAppStore((s) => s.openProject)
  const setView = useAppStore((s) => s.setView)
  const mock = useAppStore((s) => s.appInfo?.mockAdapter ?? false)
  const [checked, setChecked] = useState<{ path: string; result: ProjectPathCheck } | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [userOpen, setUserOpen] = useState(false)
  const [focusFolder, setFocusFolder] = useState(false)
  const panelId = useId()
  const teamName = useId()
  const folderId = useId()
  const statusId = useId()
  const editsHint = useId()
  const typed = value.folder.trim()
  const set = (patch: Partial<ChatStartChoices>): void => onChange({ ...value, ...patch })

  useEffect(() => {
    if (!typed) return
    let live = true
    const t = setTimeout(() => {
      window.orgai.projects.checkPath(typed).then(
        (result) => {
          if (live) setChecked({ path: typed, result })
        },
        () => undefined
      )
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [typed])

  // After the toggle opens the panel, the folder field takes focus.
  useEffect(() => {
    if (!focusFolder) return
    setFocusFolder(false)
    document.getElementById(folderId)?.focus()
  }, [focusFolder, folderId])

  const current = checked && checked.path === typed ? checked.result : null
  const status = typed ? pathStatus('existing', typed, current) : null
  const blocked = status?.blocking ? status.text : null
  const folder = typed && !blocked ? typed : null
  const scratch = folder === null
  const existing = current?.existingProjectId ? { id: current.existingProjectId, name: current.existingProjectName ?? folderName(typed) } : null
  // Held open while a choice that changes the run is set (a folder, an error, edits allowed), so it is never hidden at Send.
  const forced = !!typed || !!blocked || !!pickError || value.allowEdits
  const open = userOpen || forced

  const browse = async (): Promise<void> => {
    setPickError(null)
    try {
      const picked = await window.orgai.projects.pickDirectory()
      if (picked) set({ folder: picked })
    } catch (e) {
      setPickError(e instanceof Error ? e.message : 'Could not open the folder chooser.')
    }
  }
  const clear = (): void => {
    set({ folder: '' })
    setPickError(null)
    document.getElementById(folderId)?.focus()
  }

  return (
    <div className="chat-options" data-testid="chat-options">
      <div className="chat-options-line">
        <p className="chat-summary" data-testid="chat-summary">
          {chatSummaryLine({ scratch, folderName: folder ? folderName(folder) : undefined, team: value.team, allowEdits: value.allowEdits, mock })}
        </p>
        <button
          type="button"
          className={buttonClass('link', 'sm', 'chat-options-toggle')}
          data-testid="chat-options-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          aria-disabled={forced || undefined}
          onClick={() => {
            if (forced) return
            if (!userOpen) setFocusFolder(true)
            setUserOpen(!userOpen)
          }}
        >
          Folder, team and changes
          {forced && <span className="sr-only"> (kept open while a folder or changes are chosen)</span>}
        </button>
        {extra}
      </div>
      {/* Always in the DOM (hidden when closed) so aria-controls names a real element. */}
      <div className="chat-options-panel" id={panelId} hidden={!open}>
        {open && (
          <>
          <div className="chat-folder" data-testid="chat-folder">
            <label className="chat-folder-label" htmlFor={folderId}>
              Work in a folder
            </label>
            <Input
              id={folderId}
              mono
              data-testid="chat-folder-input"
              value={value.folder}
              placeholder="No folder (a scratch area)"
              title={typed || undefined}
              invalid={!!blocked}
              aria-describedby={blocked ? statusId : undefined}
              spellCheck={false}
              autoComplete="off"
              onChange={(next) => set({ folder: next })}
            />
            <span className="chat-folder-actions">
              <Button size="sm" testId="chat-folder-browse" onClick={() => void browse()}>
                Browse
              </Button>
              {value.folder && (
                <Button size="sm" variant="ghost" testId="chat-folder-clear" onClick={clear}>
                  Clear
                </Button>
              )}
            </span>
          </div>
          {blocked && (
            <p className="chat-note is-error" id={statusId} role="status" data-testid="chat-folder-error">
              {blocked}
            </p>
          )}
          {pickError && (
            <p className="chat-note is-error" role="alert">
              {pickError}
            </p>
          )}
          {existing && (
            <p className="chat-note" data-testid="chat-existing-project">
              This folder is the project {existing.name}.{' '}
              <Button size="sm" testId="chat-open-project" onClick={() => void openProject(existing.id).then(() => setView('run'))}>
                Open {existing.name}
              </Button>
            </p>
          )}
          <fieldset className="chat-team" data-testid="chat-team">
            <legend className="chat-folder-label">Who answers</legend>
            {TEAMS.map((t) => (
              <label key={t.value} className="chat-radio">
                <input type="radio" name={teamName} value={t.value} checked={value.team === t.value} onChange={() => set({ team: t.value })} />
                {t.label}
              </label>
            ))}
          </fieldset>
          <div className="chat-switch-row">
            <div className="chat-switch-text">
              <span aria-hidden="true">{CHAT_CHANGES_SWITCH}</span>
              <span className="chat-hint" id={editsHint}>
                {chatChangesHint(scratch, folder ? folderName(folder) : undefined)}
              </span>
            </div>
            <Switch checked={value.allowEdits} onChange={(on) => set({ allowEdits: on })} label={CHAT_CHANGES_SWITCH} describedBy={editsHint} testId="chat-allow-edits" />
          </div>
          </>
        )}
      </div>
    </div>
  )
}
