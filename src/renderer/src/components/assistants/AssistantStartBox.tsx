import type { ReactElement } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { Effort, PermissionMode, Project, RunSummary, VirtualProjectId } from '@shared/types'
import { QUICK_RUN_MAX_PROMPT_CHARS } from '@shared/types'
import { projectConnection } from '@shared/defaults'
import { ASSISTANT_SCREEN_COPY, HELPER_INSTRUCTION_MAX_CHARS, fillDraft } from '../../lib/assistantHome'
import { useAssistantModel } from '../../lib/assistantModels'
import { pathStatus } from '../../lib/projectsForm'
import { EMPTY_RUN_SETTINGS, defaultRunModel, livePermissionChoices, startChoicesToSend, type RunModel } from '../../lib/runSettings'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../../lib/settingsTarget'
import { ASK_ORGAI_SEED } from '../../lib/menuActions'
import { linkedStart, useTodoDraftLinked } from '../../lib/todoStart'
import { newRunDraftKey, useAppStore } from '../../store/useAppStore'
import TodoDraftNote from '../todos/TodoDraftNote'
import Composer from '../Composer'
import { chipClass } from '../ui/Chip'
import { Switch } from '../ui/Switch'
import { buttonClass } from '../ui/Button'
import { RunSettingsRow } from '../runSettings/RunSettingsRow'
import { StartModelControl } from '../runSettings/StartModelControl'
import { EffortControl } from '../runSettings/EffortControl'
import { PermissionModeControl } from '../runSettings/PermissionModeControl'
import { StaticSetting } from '../runSettings/StaticSetting'
import ChatStartOptions, { type ChatStartChoices } from './ChatStartOptions'
import { useSendKeyGuard } from './useSendKeyGuard'

const MODEL_SETTING: Record<VirtualProjectId, 'quickRunModel' | 'mcpAssistModel' | 'skillAssistModel'> = {
  quick: 'quickRunModel',
  harness: 'mcpAssistModel',
  skills: 'skillAssistModel'
}
/** The modes a Chat run takes (runPermissionModeChoices for a quick run): Ask before risky actions, Never ask, Plan only. */
const CHAT_MODES: readonly PermissionMode[] = livePermissionChoices({ kind: 'work', quick: {} as NonNullable<RunSummary['quick']> })
/** Every edit and command of a Chat asks whatever the start says (CLAUDE.md "Chat asks"); the default mode is the baseline. */
const CHAT_BASELINE: PermissionMode = 'default'
const HELPER_BUILD_LABEL = "Let it build a server in its workspace, in OrgAI's data folder"
/** The helper start refuses a permission mode (F5 A1): this is main's own sentence for it. */
const HELPER_MODE_NOTE = 'The MCP and Skill assistants keep their own permission mode.'
/** The visible line under the box: what the "Permissions: Set by the helper" chip means. */
export const HELPER_MODE_LINE = 'The helper keeps its own permission mode, so you cannot change it here.'

const EMPTY_CHAT: ChatStartChoices = { folder: '', team: 'single', allowEdits: false }

/**
 * The box at the foot of the new-session screen (Chat.md 3 "Chat box", Helpers.md): suggestion chips (fill and focus, never
 * send), the page form of the message box with the selectors in its foot (Model, Permissions, Effort; choosing applies at
 * once and never sends) and the quiet options under it. Only Send (or Enter) starts a session, through main's start call
 * with the chosen values; a refusal shows main's sentence in the box and keeps the draft and every choice.
 */
export default function AssistantStartBox({ id, project }: { id: VirtualProjectId; project: Project }): ReactElement {
  const copy = ASSISTANT_SCREEN_COPY[id]
  const chat = id === 'quick'
  const draftKey = newRunDraftKey(id)
  const startQuick = useAppStore((s) => s.startQuick)
  const startSkillAssist = useAppStore((s) => s.startSkillAssist)
  const startLibraryAssist = useAppStore((s) => s.startLibraryAssist)
  const setView = useAppStore((s) => s.setView)
  const focusToken = useAppStore((s) => s.composerFocusToken)
  const seed = useAppStore((s) => s.assistantSeed[id])
  const connections = useAppStore((s) => s.connections)
  const loadConnections = useAppStore((s) => s.loadConnections)
  const loadModels = useAppStore((s) => s.loadModels)
  // Chat and the helpers run on the effective default connection read at start (main: quickRuns, the helper starts); the
  // virtual project is loaded once and can be older than a later change of the default, so the live value wins.
  const effectiveDefault = useAppStore((s) => s.defaultConnection)
  const connection = effectiveDefault ?? projectConnection(project)
  const catalog = useAppStore((s) => s.models[connection])
  useEffect(() => {
    if (!connections) void loadConnections()
    if (!catalog) void loadModels(connection)
  }, [connections, catalog, connection, loadConnections, loadModels])
  const setting = useAssistantModel(MODEL_SETTING[id])
  const tierModels = connections?.find((c) => c.connection.id === connection)?.connection.tierModels
  const defaultModel = useMemo(
    () => (setting ? defaultRunModel({ roles: project.roles, provider: { ...project.provider, connection } }, { ask: true, quickRunModel: setting, tierModels, catalog }) : null),
    [project.roles, project.provider, connection, setting, tierModels, catalog]
  )
  const [pickedModel, setPickedModel] = useState<RunModel | null>(null)
  const [pickedEffort, setPickedEffort] = useState<Effort | null>(null)
  const [pickedMode, setPickedMode] = useState<PermissionMode | null>(null)
  const [chatChoices, setChatChoices] = useState<ChatStartChoices>(EMPTY_CHAT)
  const [allowBuild, setAllowBuild] = useState(false)
  const adapter = (pickedModel ?? defaultModel)?.adapter ?? null
  const todoNoteId = useId()
  const buildHint = useId()
  const todoDrafted = useTodoDraftLinked(draftKey)
  const boxRef = useRef<HTMLDivElement>(null)
  const guard = useSendKeyGuard()
  // Fills this screen made (chips, the seed, Improve): a later fill replaces only these, never text the user typed.
  const fills = useRef<string[]>([...copy.chips.map((c) => c.text), ASK_ORGAI_SEED])

  /** Put `value` in the box (fillDraft rule) and focus it with the caret at the end. Never sends. */
  const fill = (value: string): void => {
    const st = useAppStore.getState()
    const now = st.composerDrafts[draftKey]
    st.setComposerDraft(draftKey, { text: fillDraft(now?.text ?? '', value, fills.current), images: now?.images ?? [] })
    if (!fills.current.includes(value)) fills.current.push(value)
    requestAnimationFrame(() => {
      const field = boxRef.current?.querySelector<HTMLTextAreaElement>('.composer textarea')
      if (!field) return
      field.focus()
      field.setSelectionRange(field.value.length, field.value.length)
    })
  }
  // A seeded instruction (Help > Ask OrgAI, Configure with AI) is taken once; a draft the user already typed is kept.
  useEffect(() => {
    if (seed === undefined) return
    const st = useAppStore.getState()
    st.clearAssistantSeed(id)
    if ((st.composerDrafts[draftKey]?.text ?? '').trim()) return
    fills.current.push(seed)
    fill(seed)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed])
  // The Skills helper's Improve button and other fills from the home screen reach the box through this event.
  useEffect(() => {
    const onFill = (e: Event): void => {
      const detail = (e as CustomEvent<{ id: string; text: string }>).detail
      if (detail?.id === id && typeof detail.text === 'string') fill(detail.text)
    }
    window.addEventListener(ASSISTANT_FILL_EVENT, onFill)
    return () => window.removeEventListener(ASSISTANT_FILL_EVENT, onFill)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const resetChoices = (): void => {
    setPickedModel(null)
    setPickedEffort(null)
    setPickedMode(null)
    setChatChoices(EMPTY_CHAT)
    setAllowBuild(false)
  }
  const choicesToSend = (): ReturnType<typeof startChoicesToSend> =>
    startChoicesToSend(
      { ...EMPTY_RUN_SETTINGS, model: pickedModel ? { model: pickedModel.model, connection: pickedModel.connection } : null, effort: pickedEffort, permissionMode: chat ? pickedMode : null },
      // An explicit model pick is always sent (Reviewer M4): the renderer's idea of the default may differ from what main
      // resolves, and a dropped pick would run another model. Main validates the pick (catalog, price under a cap).
      { model: pickedModel ? null : defaultModel, effort: undefined, permissionMode: CHAT_BASELINE },
      adapter
    )

  const startChat = linkedStart(
    draftKey,
    async (prompt, images) => {
      if (prompt.length > QUICK_RUN_MAX_PROMPT_CHARS) {
        throw new Error(`That message is too long (the limit is ${QUICK_RUN_MAX_PROMPT_CHARS.toLocaleString()} characters). Shorten it and try again.`)
      }
      const typed = chatChoices.folder.trim()
      // Check the folder again at Send: the debounced check may not have answered yet.
      if (typed) {
        const fresh = await window.orgai.projects.checkPath(typed).catch(() => null)
        const problem = pathStatus('existing', typed, fresh)
        if (problem?.blocking) throw new Error(`Cannot start in that folder. ${problem.text} Clear the folder to chat in a scratch area.`)
      }
      const summary = await startQuick({ prompt, ...(typed ? { folder: typed } : {}), team: chatChoices.team, allowEdits: chatChoices.allowEdits, ...(images ? { images } : {}), ...choicesToSend() })
      resetChoices()
      return summary
    },
    (summary) => summary.id
  )
  const startHelper = async (prompt: string, images: unknown[] | undefined): Promise<void> => {
    const instruction = prompt.trim()
    if (!instruction) throw new Error('Type what the helper should do.')
    if (instruction.length > HELPER_INSTRUCTION_MAX_CHARS) throw new Error(`That is too long (the limit is ${HELPER_INSTRUCTION_MAX_CHARS.toLocaleString()} characters). Shorten it and try again.`)
    if (images && images.length > 0) throw new Error('The helpers take text only. Remove the images and send again.')
    const { modelSelection, effort } = choicesToSend()
    const choices = { ...(modelSelection ? { modelSelection } : {}), ...(effort ? { effort } : {}) }
    if (id === 'harness') await startLibraryAssist(instruction, allowBuild, choices)
    else await startSkillAssist({ scope: 'library', instruction, ...choices })
    resetChoices()
  }

  const openDefaults = (): void => {
    requestAppSettingsSection(APP_SETTINGS_SECTIONS.assistantModels)
    setView('appSettings')
    window.dispatchEvent(new Event('orgai:settings-section'))
  }
  // The quiet way to change the default (Helpers.md 11: the old model line's "Change in App settings").
  const defaultsLink = (
    <button type="button" className={buttonClass('link', 'sm')} data-testid={chat ? 'chat-model-change' : 'assistant-model-change'} onClick={openDefaults}>
      Change the default model
    </button>
  )

  return (
    <div className="chat-col chat-box-col" ref={boxRef} onKeyDownCapture={guard}>
      <div className="chat-try" role="group" aria-label="Suggestions">
        {copy.chips.map((chip) => (
          // The Chip look on a native button (Chip takes no data attributes): fills and focuses the box, never sends.
          <button key={chip.id} type="button" className={chipClass()} data-testid="chat-example" data-example={chip.id} onClick={() => fill(chip.text)}>
            {chip.text}
          </button>
        ))}
      </div>
      <Composer
        form="page"
        draftKey={draftKey}
        modeLabel={copy.modeLabel}
        primaryLabel="Send"
        placeholder={copy.placeholder}
        hint={chat ? undefined : 'Enter to send · Shift+Enter for a new line'}
        autoFocus
        pasteAnywhere={chat}
        focusToken={focusToken}
        describedBy={todoDrafted ? todoNoteId : undefined}
        fieldTestId={chat ? undefined : 'assistant-instruction'}
        primaryTestId={chat ? undefined : 'assistant-start'}
        settings={
          <RunSettingsRow surface="start" up>
            <StartModelControl picked={pickedModel} defaultModel={defaultModel} ask mockProject={project.provider.id === 'mock'} onChange={setPickedModel} />
            {chat ? (
              <PermissionModeControl
                value={pickedMode ?? CHAT_BASELINE}
                choices={CHAT_MODES}
                baseline={CHAT_BASELINE}
                isDefault={pickedMode === null}
                defaultMode={CHAT_BASELINE}
                defaultLabel="Chat default"
                footer={pickedMode === null ? 'Every edit and command still asks first.' : 'Changed for this chat only. Every edit and command still asks first.'}
                onChoose={(m) => setPickedMode(m === CHAT_BASELINE ? null : m)}
              />
            ) : (
              <StaticSetting label="Permissions" value="Set by the helper" title={HELPER_MODE_NOTE} testId="run-permission-static" note={HELPER_MODE_NOTE} icon={ShieldCheck} />
            )}
            <EffortControl picked={pickedEffort} defaultEffort={undefined} adapter={adapter} onChange={setPickedEffort} />
          </RunSettingsRow>
        }
        onSubmit={chat ? startChat : startHelper}
      />
      {todoDrafted && <TodoDraftNote id={todoNoteId} sendLabel="Send" />}
      {chat ? (
        <ChatStartOptions value={chatChoices} onChange={setChatChoices} extra={defaultsLink} />
      ) : (
        <div className="chat-options">
          {/* The chip above says "Set by the helper"; this line says what that means, in view and not only in a hover title. */}
          <p className="chat-hint" data-testid="helper-mode-note">
            {HELPER_MODE_LINE}
          </p>
          {id === 'harness' && (
            <div className="chat-switch-row">
              <div className="chat-switch-text">
                <span aria-hidden="true">{HELPER_BUILD_LABEL}</span>
                <span className="chat-hint" id={buildHint}>
                  It asks before every command and edit.
                </span>
              </div>
              <Switch testId="mcp-allow-build" label={HELPER_BUILD_LABEL} describedBy={buildHint} checked={allowBuild} onChange={setAllowBuild} />
            </div>
          )}
          <div className="chat-options-line">{defaultsLink}</div>
        </div>
      )}
    </div>
  )
}

/** Window event the home screen dispatches to fill the start box (Improve on a skill tile). Detail: `{ id, text }`. */
export const ASSISTANT_FILL_EVENT = 'orgai:assistant-fill'
