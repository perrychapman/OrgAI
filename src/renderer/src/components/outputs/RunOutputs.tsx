import type { ReactElement } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { RunOutput } from '@shared/types'
import { chainKeyOf, chainOf } from '../../lib/runChains'
import { outputsOfRuns } from '../../lib/outputs'
import { RUN_ROW_THUMB_KINDS, currentProvenance, isNewVersion, rowMetaLine } from '../../lib/outputsList'
import { OutputBadges, OutputThumb } from './OutputThumb'
import { useOutputThumb } from './useOutputThumb'
import { showHidden } from '../../lib/hiddenChars'
import { runTag } from '../../lib/runLabels'
import { EMPTY_OUTPUT_PANE, useAppStore, useProjectSummaries, useRunIndexes } from '../../store/useAppStore'
import OutputActions from './OutputActions'
import { confirmLeaveOutput } from './OutputDetail'
import OutputKindIcon from './OutputKindIcon'
import ExtBadge from './ExtBadge'
import '../../styles/outputs.css'

/** How long a notice line stays. */
const NOTICE_MS = 8000

const rowShow = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid=run-output-row][data-id="${id}"] [data-testid=run-output-show]`)

/**
 * The run side tab "Files" (docs/design/outputs.md section 3, outputs-viewer.md 1.2): every output of the conversation
 * (every member run, every agent), newest first. It is the index only: Show opens the output pane beside the chat
 * (`OutputPane`), which replaced the tab's inline detail. The row of the output shown in the pane is `aria-current`.
 */
export default function RunOutputs({ runId, projectId }: { runId: string; projectId: string }): ReactElement {
  const summaries = useProjectSummaries()
  const chain = useMemo(() => chainOf(summaries, runId), [summaries, runId])
  const chainIds = useMemo(() => chain.map((m) => m.id), [chain])
  const chainKey = useMemo(() => chainKeyOf(summaries, runId), [summaries, runId])
  const all = useAppStore((s) => s.outputsByProject[projectId])
  const loadOutputs = useAppStore((s) => s.loadOutputs)
  const pane = useAppStore((s) => s.outputPaneByChain[chainKey] ?? EMPTY_OUTPUT_PANE)
  const indexes = useRunIndexes()
  const list = useMemo(() => outputsOfRuns(all, chainIds), [all, chainIds])
  const shownId = pane.open ? pane.shownId : null
  const tagOf = useCallback((id: string) => indexes.get(id), [indexes])

  useEffect(() => {
    if (all === undefined) void loadOutputs(projectId)
  }, [all, loadOutputs, projectId])

  // ---- notice (polite) ----
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const say = useCallback((text: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    // Clear first so the same sentence twice is heard twice.
    setNotice('')
    requestAnimationFrame(() => setNotice(text))
    noticeTimer.current = setTimeout(() => setNotice(''), NOTICE_MS)
  }, [])
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current)
    },
    []
  )

  // Show opens the pane (an explicit open: it clears "closed by you"). Leaving the shown output asks first while it has
  // unsaved edits or a mark not kept (outputs-2 9, outputs-viewer 5.5).
  const show = (id: string, keyboard: boolean): void => {
    const open = (): void => useAppStore.getState().openOutputPane(runId, id, { by: 'user', keyboard })
    if (pane.open && pane.shownId === id) {
      open()
      return
    }
    void confirmLeaveOutput().then((ok) => {
      if (ok) open()
    })
  }
  const removed = (id: string): void => {
    const at = list.findIndex((o) => o.id === id)
    const next = list[at + 1] ?? list[at - 1]
    requestAnimationFrame(() => {
      const el = next ? rowShow(next.id) : document.querySelector<HTMLElement>('[data-testid=run-outputs-empty]')
      el?.focus({ preventScroll: true })
    })
  }

  return (
    <div className="run-outputs" data-testid="run-outputs" data-mode="list">
      <p className="output-notice" data-testid="output-notice" role="status" aria-live="polite">
        {notice}
      </p>
      {list.length === 0 ? (
        <p className="run-outputs-empty" data-testid="run-outputs-empty" tabIndex={-1}>
          No files yet.
        </p>
      ) : (
        <ul className="run-outputs-list" data-testid="run-outputs-list" tabIndex={-1} aria-label="Files">
          {list.map((o) => (
            <OutputRow key={o.id} output={o} current={o.id === shownId} tagOf={tagOf} onShow={(kb) => show(o.id, kb)} onNotice={say} onRemoved={removed} />
          ))}
        </ul>
      )}
    </div>
  )
}

function OutputRow({
  output,
  current,
  tagOf,
  onShow,
  onNotice,
  onRemoved
}: {
  output: RunOutput
  current: boolean
  /** The run's tag number (R1 = 1) for a run id: the maker or the run that wrote the current version. */
  tagOf: (runId: string) => number | undefined
  onShow: (keyboard: boolean) => void
  onNotice: (text: string) => void
  onRemoved: (id: string) => void
}): ReactElement {
  const title = showHidden(output.title)
  const seen = useAppStore((s) => s.outputSeenVersion)
  const wantsThumb = RUN_ROW_THUMB_KINDS.has(output.kind)
  const { ref, thumb } = useOutputThumb({ ...output, missing: output.missing || !wantsThumb ? true : undefined })
  const meta = rowMetaLine(output)
  const uid = useId()
  return (
    <li
      className="run-output-row"
      data-testid="run-output-row"
      data-id={output.id}
      data-kind={output.kind}
      data-missing={output.missing ? 'true' : undefined}
      data-current={current ? 'true' : undefined}
    >
      {/* The row itself opens the output (one native button over icon and text); More is the row's one visible control.
          Named "Show <title>" plus its badges from the content; meta and provenance describe it. */}
      <button
        type="button"
        className="run-output-show"
        data-testid="run-output-show"
        aria-labelledby={`${uid}-verb ${uid}-title ${uid}-badges`}
        aria-describedby={`${uid}-meta ${uid}-prov`}
        aria-current={current ? 'true' : undefined}
        onClick={(e) => onShow(e.detail === 0)}
      >
        <span className="sr-only" id={`${uid}-verb`}>
          Show
        </span>
        <span className="run-output-icon" ref={ref}>
          {wantsThumb ? <OutputThumb thumb={thumb} kind={output.kind} size="run" /> : <OutputKindIcon kind={output.kind} />}
        </span>
        <span className="run-output-text">
          <span className="run-output-head">
            <span className="run-output-title" id={`${uid}-title`} title={title}>
              {title}
            </span>
            <span className="run-output-badges" id={`${uid}-badges`}>
              <ExtBadge fileName={output.fileName} />
              <OutputBadges openNotes={output.openNoteCount ?? 0} isNew={isNewVersion(output, seen)} />
            </span>
          </span>
          <span className="run-output-meta" id={`${uid}-meta`}>{output.missing ? `File missing · ${meta}` : meta}</span>
          <span className="run-output-prov" id={`${uid}-prov`}>{currentProvenance(output, (id) => { const n = tagOf(id); return n !== undefined ? runTag(n) : undefined })}</span>
        </span>
      </button>
      <div className="run-output-actions">
        <OutputActions output={output} onNotice={onNotice} onRemoved={onRemoved} />
      </div>
    </li>
  )
}
