import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ClipboardCopy, Download } from 'lucide-react'
import { USAGE_STATS_MAX_LIMIT } from '@shared/types'
import { ContextMenu, useContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { buttonClass } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { cleanIpcError } from '../../lib/ipcError'
import { copiedText, csvRowCount } from '../../lib/trends'
import type { HistoryPeriod } from '../../lib/runHistory'
import { historyCsvFileName, historyCsvQuery } from './historyView'

const BOM = /^﻿/

/** "Copied 2000 runs as CSV. Only the newest 2000 fit; older runs are left out." when main's row cap was reached. */
function capNote(rows: number): string {
  return rows >= USAGE_STATS_MAX_LIMIT ? ` Only the newest ${USAGE_STATS_MAX_LIMIT} fit; older runs are left out.` : ''
}

/**
 * Export in the Runs context row: a menu button with "Copy as CSV" and "Save CSV..." (the Trends wording). Both read
 * the project's usage CSV for the chosen period, every kind of run, from main (runs:usageCsv, at most
 * USAGE_STATS_MAX_LIMIT rows), which writes an unknown cost as an empty cell, never 0. Nothing is spent. The result is
 * said in a polite status line beside the button. While a CSV call runs the button stays focusable (aria-disabled), so
 * focus that the menu returns to it is not lost.
 */
export function HistoryExport({ projectId, projectName, period, disabled }: { projectId: string; projectName: string; period: HistoryPeriod; disabled: boolean }): ReactElement {
  const menu = useContextMenu<'export'>()
  const btn = useRef<HTMLButtonElement>(null)
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null)
  useEffect(() => setStatus(null), [projectId, period])

  const run = async (what: 'copy' | 'save'): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const csv = await window.orgai.runs.usageCsv(historyCsvQuery(projectId, period, Date.now()))
      const rows = csvRowCount(csv)
      if (what === 'copy') {
        // No BOM on the clipboard: pasted text would start with an invisible character.
        await navigator.clipboard.writeText(csv.replace(BOM, ''))
        setStatus({ text: copiedText(rows) + capNote(rows), failed: false })
      } else {
        // Exactly one BOM keeps spreadsheet apps from misreading non-ASCII titles.
        const url = URL.createObjectURL(new Blob(['﻿', csv.replace(BOM, '')], { type: 'text/csv;charset=utf-8' }))
        const a = document.createElement('a')
        a.href = url
        a.download = historyCsvFileName(projectName, period)
        document.body.appendChild(a)
        a.click()
        a.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
        // The renderer cannot see where or whether the download finishes, so the line says only what is known.
        setStatus({ text: 'Your browser is saving the CSV.' + capNote(rows), failed: false })
      }
    } catch (e) {
      setStatus({ text: `${what === 'copy' ? 'Could not copy' : 'Could not save'}: ${cleanIpcError(e)}`, failed: true })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const items = (): MenuEntry[] => [
    { id: 'copy', label: 'Copy as CSV', icon: ClipboardCopy, testId: 'history-copy-csv', onSelect: () => void run('copy') },
    { id: 'save', label: 'Save CSV...', icon: Download, testId: 'history-save-csv', onSelect: () => void run('save') }
  ]
  const open = menu.state !== null
  return (
    <>
      <p className={`hist-csv-status${status?.failed ? ' is-failed' : ''}`} role="status" data-testid="history-csv-status">
        {status?.text ?? ''}
      </p>
      <button
        ref={btn}
        type="button"
        className={buttonClass('secondary', 'sm')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={busy || undefined}
        aria-disabled={busy ? 'true' : undefined}
        disabled={disabled}
        title={disabled ? 'No runs to export' : "Export this project's usage for the chosen period, every kind of run, as CSV"}
        data-testid="history-export"
        onClick={(e) => {
          if (busyRef.current) return
          menu.openFrom(e.currentTarget, 'export', 'end', { fallbackFocus: () => btn.current })
        }}
      >
        Export
        <Icon icon={ChevronDown} size="xs" />
      </button>
      <ContextMenu control={menu} label="Export" items={items} testId="history-export-menu" />
    </>
  )
}
