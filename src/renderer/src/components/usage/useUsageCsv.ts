import { useCallback, useRef, useState } from 'react'
import type { UsageOverviewRow } from '@shared/types'
import { cleanIpcError } from '../../lib/ipcError'
import { copiedText, csvRowCount } from '../../lib/trends'
import { overviewQuery, type UsageFilters } from '../../lib/usageOverview'
import { narrowCsv } from '../../lib/usageCsv'
import { usageCsvFileName } from '../../lib/usagePage'

/** A model or role chip picks runs, but a CSV row is a whole run: its figures are not that model's or role's alone. */
export const CSV_WHOLE_RUNS_NOTE = 'Rows are whole runs: their figures are not narrowed to the model or role.'
/** Unknown cost is an empty cost_usd cell, never 0; cost_partial marks a lower bound. */
export const CSV_UNKNOWN_NOTE = 'An empty cost means not priced.'

export interface UsageCsv {
  status: { text: string; failed: boolean } | null
  busy: boolean
  copy: () => Promise<void>
  save: () => Promise<void>
}

/**
 * Copy as CSV / Save CSV... (the Export menu). Main writes the CSV for the period, kinds and projects
 * (runs:usageOverviewCsv); when the page narrows further (chips), only the runs the page lists are kept
 * (lib/usageCsv.ts narrowCsv), so the file holds what the page shows.
 */
export function useUsageCsv(filters: UsageFilters, rows: readonly UsageOverviewRow[] | null, shownAt: number | null): UsageCsv {
  const [status, setStatus] = useState<UsageCsv['status']>(null)
  const [busy, setBusy] = useState(false)
  const ref = useRef({ filters, rows, shownAt })
  ref.current = { filters, rows, shownAt }

  const fetchCsv = useCallback(async (): Promise<{ csv: string; now: number; rows: number; note: string }> => {
    const now = Date.now()
    const { filters: f, rows: shown, shownAt: at } = ref.current
    // The span the page's data was fetched for, so a run that started since is not written (it is not on the page yet).
    const raw = await window.orgai.runs.usageOverviewCsv(overviewQuery(f, at ?? now))
    const notes = [CSV_UNKNOWN_NOTE]
    if (f.model || f.role) notes.push(CSV_WHOLE_RUNS_NOTE)
    if (!shown) return { csv: raw, now, rows: csvRowCount(raw), note: notes.join(' ') }
    // Keep only the runs the page lists (every chip applied; main applies only period, kinds and projects).
    const n = narrowCsv(raw, shown)
    return { csv: n.csv, now, rows: n.kept, note: notes.join(' ') }
  }, [])

  const copy = useCallback(async () => {
    setBusy(true)
    try {
      const { csv, rows, note } = await fetchCsv()
      // No BOM on the clipboard: pasted text would start with an invisible character.
      await navigator.clipboard.writeText(csv.replace(/^﻿/, ''))
      setStatus({ text: `${copiedText(rows)} ${note}`, failed: false })
    } catch (e) {
      setStatus({ text: `Could not copy: ${cleanIpcError(e)}`, failed: true })
    } finally {
      setBusy(false)
    }
  }, [fetchCsv])

  const save = useCallback(async () => {
    setBusy(true)
    try {
      const { csv, now, note } = await fetchCsv()
      // Exactly one BOM (main already writes one) keeps spreadsheet apps from misreading non-ASCII titles.
      const url = URL.createObjectURL(new Blob(['﻿', csv.replace(/^﻿/, '')], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = usageCsvFileName(ref.current.filters.period, now)
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      // The renderer cannot see where or whether the download finishes, so the notice says only what is known.
      setStatus({ text: `Your browser is saving the CSV. ${note}`, failed: false })
    } catch (e) {
      setStatus({ text: `Could not save: ${cleanIpcError(e)}`, failed: true })
    } finally {
      setBusy(false)
    }
  }, [fetchCsv])

  return { status, busy, copy, save }
}
