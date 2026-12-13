import { useCallback, useRef, useState } from 'react'
import type { UsageOverviewRow } from '@shared/types'
import { cleanIpcError } from '../../lib/ipcError'
import { copiedText, csvRowCount } from '../../lib/trends'
import { needsClientFold, overviewQuery, type UsageFilters } from '../../lib/usageOverview'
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
export function useUsageCsv(filters: UsageFilters, rows: readonly UsageOverviewRow[] | null): UsageCsv {
  const [status, setStatus] = useState<UsageCsv['status']>(null)
  const [busy, setBusy] = useState(false)
  const ref = useRef({ filters, rows })
  ref.current = { filters, rows }

  const fetchCsv = useCallback(async (): Promise<{ csv: string; now: number; rows: number; note: string }> => {
    const now = Date.now()
    const { filters: f, rows: shown } = ref.current
    const raw = await window.orgai.runs.usageOverviewCsv(overviewQuery(f, now))
    const notes = [CSV_UNKNOWN_NOTE]
    if (f.model || f.role) notes.push(CSV_WHOLE_RUNS_NOTE)
    if (!needsClientFold(f) || !shown) return { csv: raw, now, rows: csvRowCount(raw), note: notes.join(' ') }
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
