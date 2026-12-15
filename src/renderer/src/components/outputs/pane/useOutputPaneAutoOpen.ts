// Live arrivals for the output pane (docs/design/outputs-viewer.md 2.1-2.3). Mounted only while the run view is (so a run
// in the background never opens anything). The first loaded list of the chain is a snapshot: nothing in it can open the
// pane, exactly as useOutputAnnouncements treats it. Every later new output or new agent version is one arrival, decided
// by the pure `decideAutoOpen` (lib/outputPane.ts) and applied to the store's per-chain pane state.
import { useEffect, useRef } from 'react'
import type { RunOutput } from '@shared/types'
import { burstStep, decideAutoOpen, AUTO_OPEN_STATUS, type Burst } from '../../../lib/outputPane'
import { currentAppearance } from '../../../lib/theme'
import { EMPTY_OUTPUT_PANE, useAppStore } from '../../../store/useAppStore'

export interface AutoOpenOptions {
  runId: string
  chainKey: string
  /** The chain's outputs, newest first; undefined until the project's list loaded. */
  list: RunOutput[] | undefined
  enabled: boolean
  /** True while the user is working in the pane (then arrivals never replace what is shown). */
  engaged(): boolean
  /** The rule OutputDetail used to hold the shown output's version (unsent marks or the editor); same answer here. */
  holdsShown(): boolean
  onStatus(text: string): void
  onPeek?(output: RunOutput, fresh: boolean): void
  /**
   * True when an automatic open would have to move focus (takeover while focus is inside the stage, which then goes
   * inert): the arrival only counts on the toggle instead, so an automatic open never moves focus (2.4).
   */
  openWouldMoveFocus(): boolean
  /**
   * True while the run's Files tab is the shown tab: the list is on screen, so nothing opens a preview by itself (walk M7:
   * a file is previewed only once the user picks one); an arrival only counts on the toggle.
   */
  onFilesTab?(): boolean
}

export function useOutputPaneAutoOpen(opts: AutoOpenOptions): void {
  const snapshot = useRef<Map<string, number> | null>(null)
  const scope = useRef('')
  const burst = useRef<Burst | null>(null)
  const optsRef = useRef(opts)
  optsRef.current = opts

  useEffect(() => {
    const { runId, chainKey, list, enabled } = optsRef.current
    if (scope.current !== chainKey) {
      scope.current = chainKey
      snapshot.current = null
      burst.current = null
    }
    if (!enabled || !list) return
    if (snapshot.current === null) {
      snapshot.current = new Map(list.map((o) => [o.id, o.version ?? 1]))
      return
    }
    const known = snapshot.current
    const arrivals: { o: RunOutput; versioned: boolean }[] = []
    // Oldest first, so the first of a burst is the first that arrived.
    for (const o of [...list].reverse()) {
      const v = o.version ?? 1
      const prev = known.get(o.id)
      if (prev !== undefined && prev >= v) continue
      known.set(o.id, v)
      // A version the user made (their own save, a restore, an outside edit) is not an arrival from the team.
      if (prev !== undefined && o.current && o.current.source !== 'agent') continue
      arrivals.push({ o, versioned: prev !== undefined })
    }
    if (arrivals.length === 0) return
    const st = useAppStore.getState()
    const setting = currentAppearance().openOutputsBesideChat !== false
    for (const { o } of arrivals) {
      const now = Date.now()
      const pane = useAppStore.getState().outputPaneByChain[chainKey] ?? EMPTY_OUTPUT_PANE
      const step = burstStep(burst.current, now)
      const decision = decideAutoOpen(
        { setting, closedByUser: pane.closedByUser, open: pane.open, shownId: pane.shownId, engaged: pane.open && (pane.shownId === o.id ? optsRef.current.holdsShown() : optsRef.current.engaged()) },
        { outputId: o.id, kind: o.kind, at: o.updatedAt ?? o.createdAt },
        step.fresh,
        now
      )
      switch (decision) {
        case 'none':
          break
        case 'count':
          burst.current = step.burst
          st.noteOutputPaneArrival(runId, [o.id])
          optsRef.current.onPeek?.(o, step.fresh)
          break
        case 'strip':
          st.noteOutputPaneArrival(runId, [o.id])
          burst.current = step.burst
          break
        case 'open':
          if (optsRef.current.openWouldMoveFocus() || optsRef.current.onFilesTab?.()) {
            burst.current = step.burst
            st.noteOutputPaneArrival(runId, [o.id])
            if (!optsRef.current.onFilesTab?.()) optsRef.current.onPeek?.(o, step.fresh)
            break
          }
          burst.current = step.burst
          st.openOutputPane(runId, o.id, { by: 'auto' })
          optsRef.current.onStatus(AUTO_OPEN_STATUS)
          break
        case 'follow':
          optsRef.current.onStatus(`Updated to version ${o.version ?? 1}.`)
          break
        case 'stale':
          // OutputDetail already held the shown version in the render that brought the new one (holdOnUpdate) and the
          // pane shows the banner from onHeld; reading the version here would be too late (the child's effects ran first).
          break
      }
    }
  }, [opts.list, opts.chainKey, opts.enabled])
}
