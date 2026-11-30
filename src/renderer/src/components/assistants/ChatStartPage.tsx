import type { ReactElement } from 'react'
import { useEffect, useId, useState } from 'react'
import type { Project, ProjectPathCheck, QuickRunTeam, VirtualProjectId } from '@shared/types'
import { QUICK_RUN_MAX_PROMPT_CHARS } from '@shared/types'
import { CHAT_EXAMPLES, CHAT_EXAMPLES_HINT, chatSummaryLine, START_PAGE_COPY } from '../../lib/assistants'
import { useAssistantRunsOn } from '../../lib/assistantModels'
import { folderName } from '../../lib/paths'
import { pathStatus } from '../../lib/projectsForm'
import { connectionLabel } from '../../lib/connectionLabel'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../../lib/settingsTarget'
import { newRunDraftKey, useAppStore } from '../../store/useAppStore'
import { ASK_ORGAI_SEED } from '../../lib/menuActions'
import { linkedStart, useTodoDraftLinked } from '../../lib/todoStart'
import TodoDraftNote from '../todos/TodoDraftNote'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Switch } from '../ui/Switch'
import { CHAT_ASKS_LINE, CHAT_CHANGES_SWITCH, chatChangesHint } from '../../lib/chatPermissions'
import Composer from '../Composer'
import '../../styles/new-run.css'

const TEAMS: { value: QuickRunTeam; label: string }[] = [
  { value: 'single', label: 'One assistant' },
  { value: 'default', label: 'Use the app’s default team' }
]

/**
 * The Chat start page: a general chat (scratch area by default) with the composer first; below it a quiet options
 * area: summary line, team, whether edits are allowed, and a collapsed "Work in a folder instead" disclosure
 * (typed, pasted or browsed; open whenever a folder is set). The typed path is checked like the New project form's (checkPath, 300 ms debounce). Starting
 * calls startQuick; a rejection shows in the composer and keeps the draft.
 */
export default function ChatStartPage({ project }: { project: Project }): ReactElement {
  const copy = START_PAGE_COPY.quick
  const startQuick = useAppStore((s) => s.startQuick)
  const openProject = useAppStore((s) => s.openProject)
  const setView = useAppStore((s) => s.setView)
  const defaultConnection = useAppStore((s) => s.defaultConnection)
  const mock = useAppStore((s) => s.appInfo?.mockAdapter ?? false)
  const model = useAssistantRunsOn('quickRunModel').label
  const [text, setText] = useState('')
  const [checked, setChecked] = useState<{ path: string; result: ProjectPathCheck } | null>(null)
  const [pickError, setPickError] = useState<string | null>(null)
  const [team, setTeam] = useState<QuickRunTeam>('single')
  const [allowEdits, setAllowEdits] = useState(false)
  const [userOpen, setUserOpen] = useState(false)
  const [focusFolder, setFocusFolder] = useState(false)
  const panelId = useId()
  const teamName = useId()
  const folderId = useId()
  const statusId = useId()
  const editsHint = useId()
  const examplesHint = useId()
  const typed = text.trim()
  const draftKey = newRunDraftKey(project.id)
  const todoNoteId = useId()
  const todoDrafted = useTodoDraftLinked(draftKey)
  const focusToken = useAppStore((s) => s.composerFocusToken)
  const seed = useAppStore((s) => s.assistantSeed[project.id as VirtualProjectId])

  /** Put `value` in the instruction field (the start page's composer) and focus it with the caret at the end. */
  const fillInstruction = (value: string): void => {
    const st = useAppStore.getState()
    // A chip replaces only an empty field, the seed or another example; text the user typed is kept (review L4).
    const now = (st.composerDrafts[draftKey]?.text ?? '').trim()
    const replace = !now || now === ASK_ORGAI_SEED.trim() || CHAT_EXAMPLES.some((ex) => ex.text === now)
    st.setComposerDraft(draftKey, { text: replace ? value : `${st.composerDrafts[draftKey]?.text.trimEnd()}\n${value}`, images: st.composerDrafts[draftKey]?.images ?? [] })
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLTextAreaElement>('[data-testid="assistant-start-quick"] .composer textarea')
      if (!field) return
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
    })
  }
  // Help > Ask OrgAI about itself seeds "How do I " (UX rec 1): taken once; a draft the user already typed is kept.
  useEffect(() => {
    if (!seed) return
    const st = useAppStore.getState()
    st.clearAssistantSeed(project.id as VirtualProjectId)
    if ((st.composerDrafts[draftKey]?.text ?? '').trim()) return
    fillInstruction(seed)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed])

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

  // After the toggle opens the panel, move focus to the path field.
  useEffect(() => {
    if (!focusFolder) return
    setFocusFolder(false)
    document.getElementById(folderId)?.focus()
  }, [focusFolder, folderId])

  const current = checked &&checked.path === typed ? checked.result : null
  const status = typed ? pathStatus('existing', typed, current) : null
  const blocked = status?.blocking ? status.text : null
  // The folder the chat will use: a typed path counts until the check says it cannot.
  const folder = typed && !blocked ? typed : null
  const scratch = folder === null
  const existing = current?.existingProjectId ? { id: current.existingProjectId, name: current.existingProjectName ?? folderName(typed) } : null

  const browse = async (): Promise<void> => {
    setPickError(null)
    try {
      const picked = await window.orgai.projects.pickDirectory()
      if (picked) setText(picked)
    } catch (e) {
      setPickError(e instanceof Error ? e.message : 'Could not open the folder chooser.')
    }
  }
  const clear = (): void => {
    setText('')
    setPickError(null)
    // The Clear button disappears with the text; keep focus in the field.
    document.getElementById(folderId)?.focus()
  }
  // Open while a folder is typed or an error is showing, so a chosen folder is never hidden.
  const folderForced = !!typed || !!blocked || !!pickError
  const folderOpen = userOpen || folderForced

  const summary = chatSummaryLine({
    scratch,
    folderName: folder ? folderName(folder) : undefined,
    allowEdits,
    model,
    connection: defaultConnection ? connectionLabel(defaultConnection) : undefined,
    mock
  })

  return (
    <div className="new-run" data-testid="assistant-start-quick">
      <div className="new-run-inner nr-single-col motion-enter-lg">
        <div className="assist-start__intro">
          <h2 className="nr-heading">{copy.title}</h2>
          <p className="nr-lead">{copy.description}</p>
          <p className="nr-lead chat-asks-line" data-testid="chat-asks-line">
            {CHAT_ASKS_LINE}
          </p>
        </div>
        <div className="chat-examples" data-testid="chat-examples">
          <p className="muted chat-examples-hint" id={examplesHint}>
            {CHAT_EXAMPLES_HINT}
          </p>
          <ul className="assist-examples" aria-describedby={examplesHint}>
            {CHAT_EXAMPLES.map((ex) => (
              <li key={ex.id}>
                <button type="button" className="assist-example chat-example" data-testid="chat-example" data-example={ex.id} onClick={() => fillInstruction(ex.text)}>
                  {ex.text}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <Composer
          draftKey={draftKey}
          modeLabel="New chat"
          primaryLabel="Start"
          placeholder="Ask about OrgAI or describe the task"
          autoFocus
          describedBy={todoDrafted ? todoNoteId : undefined}
          focusToken={focusToken}
          onSubmit={linkedStart(draftKey, async (prompt, images) => {
            if (prompt.length > QUICK_RUN_MAX_PROMPT_CHARS) {
              throw new Error(`That message is too long (the limit is ${QUICK_RUN_MAX_PROMPT_CHARS.toLocaleString()} characters). Shorten it and try again.`)
            }
            // Check the folder again at Start: the debounced check may not have answered yet.
            if (typed) {
              const fresh = await window.orgai.projects.checkPath(typed).catch(() => null)
              const problem = pathStatus('existing', typed, fresh)
              if (problem?.blocking) throw new Error(`Cannot start in that folder. ${problem.text} Clear the folder to chat in a scratch area.`)
            }
            return startQuick({ prompt, ...(typed ? { folder: typed } : {}), team, allowEdits,...(images ? { images } : {}) })
          }, (summary) => summary.id)}
        />
        {todoDrafted && <TodoDraftNote id={todoNoteId} sendLabel="Start" />}

        <div className="chat-options">
          <p className="muted chat-summary" data-testid="chat-summary">
            {summary}{' '}
            <button
              type="button"
              className="link-btn chat-model-change"
              data-testid="chat-model-change"
              onClick={() => {
                requestAppSettingsSection(APP_SETTINGS_SECTIONS.assistantModels)
                setView('appSettings')
                window.dispatchEvent(new Event('orgai:settings-section'))
              }}
            >
              Change in App settings
            </button>
          </p>

          <div className="chat-options-row">
            <details className="chat-team" data-testid="chat-team">
              <summary>Team</summary>
              <fieldset className="chat-team-options">
                <legend className="sr-only">Team</legend>
                {TEAMS.map((t) => (
                  <label key={t.value} className="chat-radio">
                    <input type="radio" name={teamName} value={t.value} checked={team === t.value} onChange={() => setTeam(t.value)} />
                    {t.label}
                  </label>
                ))}
              </fieldset>
            </details>

            <div className="assistant-switch-row">
              <div className="assistant-switch-text">
                <span aria-hidden="true">{CHAT_CHANGES_SWITCH}</span>
                <span className="muted chat-edits-hint" id={editsHint}>
                  {chatChangesHint(scratch, folder ? folderName(folder) : undefined)}
                </span>
              </div>
              <Switch checked={allowEdits} onChange={setAllowEdits} label={CHAT_CHANGES_SWITCH} describedBy={editsHint} testId="chat-allow-edits" />
            </div>
          </div>

          <div className="chat-folder-disclosure">
            <button
              type="button"
              className="link-btn chat-folder-toggle"
              data-testid="chat-folder-toggle"
              aria-expanded={folderOpen}
              aria-controls={panelId}
              aria-disabled={folderForced || undefined}
              onClick={() => {
                if (folderForced) return
                if (!userOpen) setFocusFolder(true)
                setUserOpen(!userOpen)
              }}
            >
              Work in a folder instead
            </button>
            {folderOpen && (
              <div className="chat-folder-panel" id={panelId}>
                <div className="chat-folder" data-testid="chat-folder">
                  <label className="chat-folder-label" htmlFor={folderId}>
                    Folder
                  </label>
                  <Input
                    id={folderId}
                    mono
                    data-testid="chat-folder-input"
                    value={text}
                    placeholder="No folder (a scratch area)"
                    title={typed || undefined}
                    invalid={!!blocked}
                    aria-describedby={blocked ? statusId : undefined}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={setText}
                  />
                  <span className="chat-folder-actions">
                    <Button size="sm" testId="chat-folder-browse" onClick={() => void browse()}>
                      Browse
                    </Button>
                    {text && (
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
                    <Button
                      size="sm"
                      testId="chat-open-project"
                      onClick={() => {
                        void openProject(existing.id).then(() => setView('run'))
                      }}
                    >
                      Open {existing.name}
                    </Button>
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
