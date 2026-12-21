import type { ImageAttachment, StartRunInput } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { setupPending } from '@shared/setup'
import { newRunDraftKey, useAppStore } from '../../store/useAppStore'
import { draftAfterHandoff } from '../../lib/projectHome'
import { linkedStart } from '../../lib/todoStart'
import { holdEnterAfterHandoff } from '../Composer'

/**
 * Opens the project's New run page with the project's New run draft (Configure run, and every case where Start run may
 * not start at once). Nothing is sent: the user starts the run there, with the run settings in view. Home's box writes
 * that same draft (text and images), so it hands over `text` ''; a quick start hands over its words, added after the
 * draft on a new line unless they are already its end. Images are never dropped.
 *
 * `mode` is a one-shot for this opening (store `newRunMode`): the page opens in it, reads it once and clears it, and the
 * user's own sticky Team / Ask choice in storage is never touched.
 */
export function openNewRunWith(projectId: string, text: string, mode?: 'team' | 'ask', surface?: 'jarvis'): void {
  const st = useAppStore.getState()
  if (st.selectedProjectId !== projectId) st.selectProject(projectId)
  const key = newRunDraftKey(projectId)
  const next = draftAfterHandoff(useAppStore.getState().composerDrafts[key], text)
  if (next) useAppStore.getState().setComposerDraft(key, next)
  useAppStore.getState().setNewRunMode(projectId, mode ?? null, surface === 'jarvis')
  // A quick second Enter (chat habit) must not send from the New run box before its settings are even seen.
  holdEnterAfterHandoff()
  useAppStore.getState().openDraft()
  if (!surface) requestAnimationFrame(() => requestAnimationFrame(() => useAppStore.getState().focusComposer()))
}

/** Projects with a Start run in flight: a second press, a double click or a repeated key while one is going starts nothing. */
const starting = new Set<string>()

/** True while a Start run of this project is in flight. */
export function isStarting(projectId: string): boolean {
  return starting.has(projectId)
}

/** The one start call: the store's `startRun`, the same path New run uses, so every main-side check applies. */
type Preview = Pick<StartRunInput, 'expectedRunProvider' | 'expectedProjectConnection'>
export type StartRunCall = (prompt: string, opts: Preview & { images?: ImageAttachment[]; team?: 'single' }) => Promise<void>

/** Thrown when a start is refused before it reaches main (the draft comes back, the sentence is shown in the box). */
export class StartRefused extends Error {}

/**
 * Start run on a project home (app redesign Project.md section 5.1; the owner's decision in SPEC.md section 9): starts a
 * live run at once with the project's own saved defaults and opens Live.
 *
 * - It passes the text, the images and, for an engagement's One assistant mode, `team: 'single'`, and routing preconditions only. No
 *   model, effort, permission mode, excluded roles, run limit, planning or goal. Main then applies the project's own
 *   settings (the chips beside the box), so a start from here can never ask for more than the project allows: not a
 *   wider permission mode, not a larger per-run limit (main caps the run at `Project.maxBudgetUsd`), not a pricier model.
 * - It goes through `useAppStore.startRun` → `runs.start`, the path New run uses: main's daily and monthly caps, the
 *   unpriced-model-under-a-cap refusal, trust and folder checks, spawn caps and askBeforeStrongerModel all apply there,
 *   before a run exists. A refusal throws main's sentence; nothing starts and the caller keeps the draft.
 * - The empty text, an assistant, a project that is not the selected one or a project with setup pending are refused
 *   here (the caller shows New run for those; `startGate` in homeModel.ts decides that before this is ever called).
 * - One start at a time per project (`starting`): a double click, a held key or a second press while one is in flight
 *   is dropped. After a start `holdEnterAfterHandoff()` keeps a held Enter from sending into the Live composer.
 * - A to-do whose text was put in the draft is linked to the run it started (`linkedStart`, as New run does).
 *
 * Resolves with the new run's id (undefined when the store shows no new run). A repeat while one start is in flight is
 * refused with StartRefused.
 */
export async function startRunWithDefaults(
  projectId: string,
  text: string,
  images: ImageAttachment[] | undefined,
  opts: { ask?: boolean; start?: StartRunCall; preview?: Preview } = {}
): Promise<string | undefined> {
  const prompt = text.trim()
  if (!prompt) throw new StartRefused('Type what the team should do first.')
  if (isVirtualProjectId(projectId)) throw new StartRefused('Runs for this assistant start from its own page.')
  const st = useAppStore.getState()
  const project = st.projects.find((p) => p.id === projectId)
  if (!project) throw new StartRefused('This project is no longer here.')
  // `startRun` starts for the selected project: refuse rather than start somewhere else.
  if (st.selectedProjectId !== projectId) throw new StartRefused('Open this project first, then start the run.')
  if (setupPending(project)) throw new StartRefused('Setup is not finished. Use Configure run to start without setup.')
  // A second start while one is in flight (a remounted box, a racing key): refuse, so the caller keeps its draft.
  if (starting.has(projectId)) throw new StartRefused('A run is already starting for this project.')
  starting.add(projectId)
  const start: StartRunCall = opts.start ?? ((p, o) => useAppStore.getState().startRun(p, o))
  let runId: string | undefined
  try {
    const go = linkedStart(
      newRunDraftKey(projectId),
      async (t: string, imgs: ImageAttachment[] | undefined) => {
        const before = useAppStore.getState().activeRunByProject[projectId]
        await start(t, { ...opts.preview, ...(imgs && imgs.length > 0 ? { images: imgs } : {}), ...(opts.ask ? { team: 'single' as const } : {}) })
        const shown = useAppStore.getState().activeRunByProject[projectId]
        runId = shown !== before ? shown : undefined
        return runId
      },
      (id) => id
    )
    await go(prompt, images)
    // Focus is going to the Live composer: a held or repeated Enter must not send there.
    holdEnterAfterHandoff()
    return runId
  } finally {
    starting.delete(projectId)
  }
}
