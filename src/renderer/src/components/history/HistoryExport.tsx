import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ClipboardCopy, Download } from 'lucide-react'
import { ContextMenu, useContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { buttonClass } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { cleanIpcError } from '../../lib/ipcError'
import { copiedText, csvRowCount } from '../../lib/trends'
import type { HistoryPeriod } from '../../lib/runHistory'
import { historyCsvFileName, historyCsvQuery } from './historyView'

/**
 * Export in the Runs context row: a menu button with "Copy as CSV" and "Save CSV..." (the Trends wording). Both read
 * the project's usage CSV for the chosen period from main (runs:usageCsv), which writes an unknown cost as an empty cell,
 * never 0. Nothing is spent. The result is said in a status line beside the button.
 */
export function HistoryExport({ projectId, projectName, period, disabled }: { projectId: string; projectName: string; period: HistoryPeriod; disabled: boolean }): ReactElement {
  const menu = useContextMenu<'export'>()
  const btn = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null)
  useEffect(() => setStatus(null), [projectId, period])

  const copy = async (): Promise<void> => {
    setBusy(true)
    try {
      const csv = await window.orgai.runs.usageCsv(historyCsvQuery(projectId, period, Date.now()))
      // No BOM on the clipboard: pasted text would start with an invisible character.
      await navigator.clipboard.writeText(csv.replace(/^﻿/, ''))
      setStatus({ text: copiedText(csvRowCount(csv)), failed: false })
    } catch (e) {
      setStatus({ text: `Could not copy: ${cleanIpcError(e)}`, failed: true })
    } finally {
      setBusy(false)
    }
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const csv = await window.orgai.runs.usageCsv(historyCsvQuery(projectId, period, Date.now()))
      // Exactly one BOM keeps spreadsheet apps from misreading non-ASCII titles.
      const url = URL.createObjectURL(new Blob(['﻿', csv.replace(/^﻿/, '')], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = historyCsvFileName(projectName, period)
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      // The renderer cannot see where or whether the download finishes, so the line says only what is known.
      setStatus({ text: 'Your browser is saving the CSV.', failed: false })
    } catch (e) {
      setStatus({ text: `Could not save: ${cleanIpcError(e)}`, failed: true })
    } finally {
      setBusy(false)
    }
  }
  const items = (): MenuEntry[] => [
    { id: 'copy', label: 'Copy as CSV', icon: ClipboardCopy, testId: 'history-copy-csv', onSelect: () => void copy() },
    { id: 'save', label: 'Save CSV...', icon: Download, testId: 'history-save-csv', onSelect: () => void save() }
  ]
  const open = menu.state !== null
  const off = disabled || busy
  return (
    <>
      <p key={status?.failed ? 'failed' : 'ok'} className={`hist-csv-status${status?.failed ? ' is-failed' : ''}`} role={status?.failed ? 'alert' : 'status'} data-testid="history-csv-status">
        {status?.text ?? ''}
      </p>
      <button
        ref={btn}
        type="button"
        className={buttonClass('secondary', 'sm')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={busy || undefined}
        disabled={off}
        title={disabled ? 'No runs to export' : 'Export the usage of these runs as CSV'}
        data-testid="history-export"
        onClick={(e) => menu.openFrom(e.currentTarget, 'export', 'end', { fallbackFocus: () => btn.current })}
      >
        Export
        <Icon icon={ChevronDown} size="xs" />
      </button>
      <ContextMenu control={menu} label="Export" items={items} testId="history-export-menu" />
    </>
  )
}
