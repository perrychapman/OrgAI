import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useId, useMemo, useState } from 'react'
import { AudioLines } from 'lucide-react'
import type { Project, ProjectSpend } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { setupPending } from '@shared/setup'
import { newRunDraftKey, useAppStore } from '../../store/useAppStore'
import Composer from '../Composer'
import { useVoiceState } from '../voice/voiceSession'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { projectStartRefusal } from '../../lib/remap'
import { defaultRunModel } from '../../lib/runSettings'
import { useProjectRunProvider } from '../../lib/useProjectRunProvider'
import { heroScopeLabel } from '../../lib/dashboardHero'
import { permissionTitle } from '../../lib/permissionWords'
import { hasFolderTrustField } from '../../lib/folderTrust'
import { modKeyLabel, currentPlatform } from '../../lib/platform'
import { capReachedText, hasSpendCap, leadModelChip, runLimitChip, startGate, type StartGate } from './homeModel'
import { StartRefused, openNewRunWith, startRunWithDefaults } from './startRun'
import { useProjectDecisionCount } from './useHomeArrival'

/** What the box says Start run does (its description), and what it says when Start run opens New run instead. */
export const START_NOTE = 'Starts a run with these settings and opens Live. Configure run opens New run.'
export const CONFIGURE_NOTE = 'Opens New run with this message. Nothing is sent yet.'

/** Enter or Space held on a button of the box: the browser repeats the click; only the first press counts. */
function dropRepeatedPress(e: KeyboardEvent<HTMLDivElement>): void {
  if (!e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return
  if ((e.target as HTMLElement).closest('button')) e.preventDefault()
}

/**
 * The ask box of a project home (app redesign Project.md section 3 "Ask box" and section 5.1, Engagement.md "Ask box"):
 * the shared message box (F7 Composer, page form) on the project's New run draft (`newRunDraftKey`), so the text and
 * images are the very draft New run shows. Its foot row holds the project's defaults as read-only chips (team, lead
 * model, permission mode, per-run limit: exactly what Start run uses), Configure run and Start run.
 *
 * Start run starts at once with the project's defaults (`startRunWithDefaults`) when `startGate` allows it; in every
 * other case (setup pending, no usable default, a cap already reached, an open decision, folder settings to review,
 * spend unreadable under a cap) the button reads "Review and start", the reason is shown above the box, and it opens
 * New run with the draft like Configure run. It starts only from an explicit click or Enter / Space on the button, or
 * Enter / Ctrl+Enter in the field (the Composer's once-per-press guard); a held key, a repeated press, a double click and
 * a press while a start is in flight start nothing more. A refusal from main is shown in the box as main's sentence
 * (`role="alert"`), the draft is kept and nothing starts.
 */
export function HomeAskBox({
  project,
  spend,
  ask = false,
  modeLabel,
  modeSwitch,
  placeholder,
  fieldLabel,
  testId,
  fieldTestId,
  startTestId,
  configureTestId,
  after
}: {
  project: Project
  /** `useProjectSpend`: undefined while loading, null when it could not be read. */
  spend: ProjectSpend | null | undefined
  /** Engagement "One assistant": the run is an Ask run (`team: 'single'`) under the same caps. */
  ask?: boolean
  modeLabel: string
  modeSwitch?: ReactNode
  placeholder: string
  fieldLabel?: string
  testId: string
  fieldTestId: string
  startTestId: string
  configureTestId: string
  /** Under the box (the quick starts). */
  after?: ReactNode
}): ReactElement {
  const noteId = useId()
  const voice = useVoiceState()
  const { preview, blocked, retry, project: runProject, provider, label, unavailable, connections, catalog, tierModels, quickRunModel } = useProjectRunProvider(project)
  const selectedId = useAppStore((s) => s.selectedProjectId)
  const [busy, setBusy] = useState(false)
  const virtual = isVirtualProjectId(project.id)

  const lead = useMemo(() => defaultRunModel(runProject, { ask, quickRunModel, tierModels, catalog }), [runProject, ask, quickRunModel, tierModels, catalog])
  const decisions = useProjectDecisionCount(project.id)
  const gate: StartGate = startGate({
    virtual,
    setupPending: setupPending(project),
    selected: selectedId === project.id,
    startRefusal: unavailable ?? (virtual || ask ? null : projectStartRefusal(runProject, connections, catalog ?? [])),
    capText: capReachedText(spend),
    spendUnknownWithCap: spend === null && hasSpendCap(project),
    spendLoadingWithCap: spend === undefined && hasSpendCap(project),
    openDecisions: decisions,
    folderUntrusted: hasFolderTrustField(project) && project.folderConfigTrust?.state === 'untrusted'
  })
  // 'wait' keeps Start run (it is about to be allowed) but refuses a press until the spend is read.
  const startsNow = gate.kind === 'start' || gate.kind === 'wait'
  const mod = modKeyLabel(currentPlatform())
  const mode = ask ? 'ask' : 'team'

  const onSubmit = async (text: string, images: Parameters<typeof startRunWithDefaults>[2]): Promise<void> => {
    if (!startsNow) {
      openNewRunWith(project.id, '', mode)
      return
    }
    if (gate.kind === 'wait') throw new StartRefused(gate.text)
    // Synchronous up to the start call: the to-do link of the draft is taken before anything awaits (linkedStart).
    setBusy(true)
    try {
      await startRunWithDefaults(project.id, text, images, { ask, preview })
    } finally {
      setBusy(false)
    }
  }

  const chips = (
    <span className="ui-line hp-ask-chips" data-testid="home-defaults">
      <Chip as="span" data-testid="home-scope">
        {ask ? 'One assistant' : heroScopeLabel(project)}
      </Chip>
      <Chip as="span" data-testid="home-model" title={lead ? `${lead.label} (${lead.model})` : "The connection's default model"}>
        {leadModelChip(lead?.label)}
      </Chip>
      {provider && <Chip as="span" data-testid="home-run-provider">{label}</Chip>}
      <Chip as="span" data-testid="home-permission">
        {permissionTitle(project.permissionMode)}
      </Chip>
      <Chip as="span" data-testid="home-run-limit">
        {runLimitChip(project.maxBudgetUsd)}
      </Chip>
    </span>
  )

  return (
    // data-paste-scope: an image pasted anywhere on Home (focus on a card's button, or nowhere) joins the box's draft.
    <div className="hp-ask" data-testid={testId} data-gate={gate.kind} data-reason={gate.kind === 'configure' ? gate.reason : undefined} aria-busy={busy || undefined} onKeyDownCapture={dropRepeatedPress}>
      {blocked && !unavailable && <Banner tone="info">{blocked} {retry && <Button variant="link" size="sm" onClick={retry}>Retry</Button>}</Banner>}
      {gate.kind === 'configure' && (
        <Banner tone="warning" testId="home-start-refusal">
          {gate.text}
          {gate.reason === 'cap' && (
            <>
              {' '}
              <Button
                variant="link"
                size="sm"
                testId="home-start-limits"
                onClick={() => {
                  useAppStore.getState().setProjectSettingsPane(project.id, 'limits')
                  useAppStore.getState().setView('settings')
                }}
              >
                Spending limits
              </Button>
            </>
          )}
        </Banner>
      )}
      <Composer
        form="page"
        draftKey={newRunDraftKey(project.id)}
        modeLabel={modeLabel}
        modeSwitch={modeSwitch}
        primaryLabel={startsNow ? 'Start run' : 'Review and start'}
        primaryTestId={startTestId}
        fieldTestId={fieldTestId}
        fieldLabel={fieldLabel}
        testId={`${testId}-composer`}
        placeholder={placeholder}
        hint={`Enter or ${mod} + Enter`}
        describedBy={noteId}
        handoff={!startsNow}
        sendBlocked={blocked}
        pasteAnywhere
        onSubmit={onSubmit}
        settings={
          <>
            {chips}
            {!virtual && !setupPending(project) && voice?.phase === 'ready' && voice.speakers.length > 0 &&
              <Button icon={AudioLines} testId="home-open-jarvis" inert={busy} title="Open the voice canvas with your draft. The microphone stays off."
                onClick={() => openNewRunWith(project.id, '', mode, 'jarvis')}>Open Voice Assistant</Button>}
            <Button variant="secondary" testId={configureTestId} ariaDescribedBy={noteId} onClick={() => openNewRunWith(project.id, '', mode)}>
              Configure run
            </Button>
          </>
        }
      />
      <p className="sr-only" id={noteId} data-testid="home-start-note">
        {startsNow ? START_NOTE : CONFIGURE_NOTE}
      </p>
      {after}
    </div>
  )
}
