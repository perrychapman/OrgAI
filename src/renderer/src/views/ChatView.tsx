import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { Project, VirtualProjectId } from '@shared/types'
import { todoScopeFor, todosCountLabel } from '@shared/view/todos'
import { activeRun, useAppStore, useProjectSummaries } from '../store/useAppStore'
import { useOpenTodoCount } from '../store/todosStore'
import { assistantLabel } from '../lib/assistants'
import { ASSISTANT_SCREEN_COPY } from '../lib/assistantHome'
import { chainKeyOf } from '../lib/runChains'
import { useNavButtons } from '../lib/useNavHistory'
import { TopBar } from '../components/ui/TopBar'
import { Button, buttonClass } from '../components/ui/Button'
import AssistantHome from '../components/assistants/AssistantHome'
import AssistantStartBox from '../components/assistants/AssistantStartBox'
import AssistantThread from '../components/assistants/AssistantThread'
import '../styles/assistants.css'

/**
 * Chat, the Tools helper and the Skills helper as one screen each (docs/design/app-design-system/pages/Chat.md, Helpers.md):
 * the top bar (Back / Forward, the title, To-dos for Chat, New chat or New session), then the middle, which is either the
 * greeting with recent sessions or one conversation opened in place, and the box at the foot. The screen never switches:
 * opening a session, sending and "‹ Chats" swap only the middle. Which session shows is the store's (openAssistant's choice:
 * the one that needs you, else the last viewed, else an open one, else the greeting).
 */
export default function ChatView({ project }: { project: Project }): ReactElement {
  const id = project.id as VirtualProjectId
  const copy = ASSISTANT_SCREEN_COPY[id]
  const runId = useAppStore((s) => activeRun(s)?.summary.id)
  const hasWorkspace = useAppStore((s) => !!s.draftPage[id] || !!s.activeRunByProject[id])
  const ensureWorkspace = useAppStore((s) => s.ensureWorkspace)
  const openAssistant = useAppStore((s) => s.openAssistant)
  const openDraft = useAppStore((s) => s.openDraft)
  const setView = useAppStore((s) => s.setView)
  const summaries = useProjectSummaries()
  const nav = useNavButtons()
  const todoScope = todoScopeFor(id)
  const openTodos = useOpenTodoCount(todoScope) ?? 0
  // The session the user just left with "‹ Chats": its row arrives washed at the top of the list.
  const [fresh, setFresh] = useState<string | null>(null)
  // A successor run (a continue, a provider handoff) can be shown a moment before its summary joins the chain: keep the last
  // known chain's key until then, so the conversation does not remount twice (Reviewer M3).
  const lastChain = useRef<{ runId: string; key: string } | null>(null)
  const known = !!runId && summaries.some((s) => s.id === runId)
  const chainKey = !runId ? null : known || !lastChain.current ? chainKeyOf(summaries, runId) : lastChain.current.key
  if (!runId) lastChain.current = null
  else if (chainKey && known) lastChain.current = { runId, key: chainKey }

  useEffect(() => {
    if (!hasWorkspace) void ensureWorkspace()
  }, [id, hasWorkspace, ensureWorkspace])

  // The middle fades in (motion-view) only when it swaps in place under the user (a send, a row, "‹ Chats"), never on first paint.
  const shown = chainKey ? `thread:${chainKey}` : 'home'
  const seen = useRef(shown)
  const [swapped, setSwapped] = useState(false)
  if (seen.current !== shown) {
    seen.current = shown
    if (!swapped) setSwapped(true)
  }
  useEffect(() => {
    if (chainKey) setFresh(null)
  }, [chainKey])

  return (
    <div className="chat-page" data-assistant={id} data-testid={runId ? 'assistant-session' : `assistant-start-${id}`}>
      <TopBar
        title={assistantLabel(id)}
        back={nav.back}
        forward={nav.forward}
        end={
          <>
            {todoScope && (
              <button type="button" className={buttonClass('ghost', 'sm', 'chat-todos')} data-testid="assistant-todos" onClick={() => setView('todos')}>
                To-dos
                {openTodos > 0 && (
                  <span className="ui-count" data-testid="todos-tab-count" aria-label={todosCountLabel(openTodos)}>
                    {openTodos}
                  </span>
                )}
              </button>
            )}
            <Button size="sm" testId="assistant-new" onClick={() => void openAssistant(id, { fresh: true })}>
              {copy.newLabel}
            </Button>
          </>
        }
      />
      <div className="chat-page-body">
        <div className={`chat-middle${swapped ? ' motion-view' : ''}`} key={shown} data-middle={runId ? 'thread' : 'home'}>
          {runId ? (
            <AssistantThread
              id={id}
              project={project}
              runId={runId}
              onBack={(left) => {
                setFresh(left)
                openDraft()
              }}
            />
          ) : (
            <AssistantHome id={id} fresh={fresh} />
          )}
        </div>
        {!runId && (
          <div className="chat-box">
            <AssistantStartBox key={id} id={id} project={project} />
          </div>
        )}
      </div>
    </div>
  )
}
