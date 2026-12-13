import type { ReactElement } from 'react'
import { useId, useMemo, useState } from 'react'
import type { ImageAttachment } from '@shared/types'
import { newRunDraftKey, useAppStore } from '../../store/useAppStore'
import Composer, { holdEnterAfterHandoff } from '../Composer'
import { Chip } from '../ui/Chip'
import { Selector } from '../ui/Selector'
import { useDashboard } from './DashboardContext'
import { useAllSummaries } from './useDashboardData'
import { continueProjectId } from '../../lib/dashboardBrief'
import { HERO_CHAT_TARGET, HERO_HEADING, heroScopeLabel, heroTargets, pickHeroTarget } from '../../lib/dashboardHero'
import { permissionTitle } from '../../lib/permissionWords'
import { modKeyLabel, currentPlatform } from '../../lib/platform'

/** The store draft of Home's ask box (its own key: nothing is a run's or a project's draft until it is handed over). */
export const HOME_ASK_DRAFT = 'home:ask'

/** The note the box is described by: what its button does. Nothing is sent from Home. */
export const HOME_START_NOTE = 'Opens New run with this message. Nothing is sent yet.'
export const HOME_CHAT_NOTE = 'Opens a new Chat with this message.'

/** A Chat start carries text only: images stay in the box with this reason. */
export const CHAT_TEXT_ONLY = 'A new Chat starts from text only. Remove the images, or pick a project to take them to New run.'

/**
 * Home's ask box (app redesign pages/Main.md "Ask box"): the shared message box (F7 Composer, page form) with the target
 * selector (every stored project and Chat, default the pinned or most recent project), the project's team scope and
 * permission setting as read-only chips, and one primary button. It never sends or spends: for a project, "Review and
 * start" writes the task (and any images) in front of that project's New run draft and opens New run, where the run
 * settings, the spending limits and the start confirmations live; for Chat, "Start chat" opens a new Chat seeded with the
 * text. Enter and Ctrl/Cmd+Enter do the same as the button, once per press (the Composer's key-repeat guard), and the
 * hand-off holds Enter for a moment so a held key cannot send on the page it opened.
 */
export function HomeHero(): ReactElement {
  const projects = useAppStore((s) => s.projects)
  const { layout } = useDashboard()
  const summaries = useAllSummaries()
  const [chosen, setChosen] = useState<string | null>(null)
  const noteId = useId()

  const targets = useMemo(() => heroTargets(projects), [projects])
  const preferred = useMemo(() => continueProjectId(layout.pinned, projects, summaries), [layout.pinned, projects, summaries])
  const targetId = pickHeroTarget(chosen, preferred, targets)
  const chat = targetId === HERO_CHAT_TARGET
  const project = chat ? undefined : projects.find((p) => p.id === targetId)
  const scope = heroScopeLabel(project)
  const permission = project ? permissionTitle(project.permissionMode) : ''
  const mod = modKeyLabel(currentPlatform())

  const start = async (text: string, images: ImageAttachment[] | undefined): Promise<void> => {
    const task = text.trim()
    // Images alone are not a task: refuse, so the Composer puts the draft (and its images) back.
    if (!task) throw new Error('Describe the task first. The images stay in the box.')
    const st = useAppStore.getState()
    if (chat) {
      if (images && images.length > 0) throw new Error(CHAT_TEXT_ONLY)
      holdEnterAfterHandoff()
      await st.openAssistant('quick', { fresh: true, instruction: task })
      return
    }
    if (!project) throw new Error('Pick a project or Chat first.')
    const key = newRunDraftKey(project.id)
    // Keep what was already typed on that project's New run page; the task goes in front of it, images after its own.
    const before = st.composerDrafts[key]
    st.selectProject(project.id)
    st.setComposerDraft(key, { text: before?.text.trim() ? `${task}\n\n${before.text}` : task, images: [...(before?.images ?? []), ...(images ?? [])] })
    // A held or repeated Enter must not send from the New run box before its settings are even seen.
    holdEnterAfterHandoff()
    st.openDraft()
    st.focusComposer()
  }

  return (
    <div className="hp-ask" data-testid="home-hero">
      <Composer
        form="page"
        draftKey={HOME_ASK_DRAFT}
        modeLabel="Ask the team"
        primaryLabel={chat ? 'Start chat' : 'Review and start'}
        primaryTestId="home-start"
        fieldTestId="home-task"
        testId="home-ask"
        placeholder={HERO_HEADING}
        fieldLabel="Message"
        hint={`Enter or ${mod} + Enter`}
        describedBy={noteId}
        onSubmit={start}
        settings={
          <span className="ui-line hp-ask-chips">
            <Selector
              label="Where to start it"
              value={targetId}
              valueLabel={chat ? 'Chat (no project)' : (project?.name ?? '')}
              groups={[{ options: targets.map((t) => ({ value: t.id, label: t.kind === 'chat' ? 'Chat (no project)' : t.label })) }]}
              onChange={setChosen}
              compact
              testId="home-target"
              menuTestId="home-target-menu"
            />
            {scope && (
              <Chip as="span" data-testid="home-scope" title="Set in the project's team. The New run page can narrow it.">
                {scope}
              </Chip>
            )}
            {permission && (
              <Chip as="span" data-testid="home-permission" title="The project's permission setting. The New run page can change it for one run.">
                {permission}
              </Chip>
            )}
          </span>
        }
      />
      <p className="sr-only" id={noteId} data-testid="home-start-note">
        {chat ? HOME_CHAT_NOTE : HOME_START_NOTE}
      </p>
    </div>
  )
}
