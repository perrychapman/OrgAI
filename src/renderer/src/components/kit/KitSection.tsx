import type { ReactElement } from 'react'
import { useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { clampLabel } from '../../lib/clampLabel'
import { showHidden } from '../../lib/hiddenChars'
import { kitApi, type KitApplyResult, type KitExportResult, type KitImportPreview } from '../../lib/kitApi'
import { KIT_LAST_KEY, importedCount, importedLine, kitLastLine, needsSecretsLine, parseKitLast, type KitLast } from '../../lib/kit'
import { openToolsAndServices } from './openToolsAndServices'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CopyButton } from '../ui/CopyButton'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import KitExportDialog from './KitExportDialog'
import KitImportDialog from './KitImportDialog'
import '../../styles/kit.css'

function readLast(): KitLast | null {
  try {
    return parseKitLast(localStorage.getItem(KIT_LAST_KEY))
  } catch {
    return null
  }
}

function writeLast(kind: KitLast['kind'], count: number): KitLast {
  const last: KitLast = { kind, count, at: Date.now() }
  try {
    localStorage.setItem(KIT_LAST_KEY, JSON.stringify(last))
  } catch {
    /* storage unavailable: the line just shows for this session */
  }
  return last
}

/** App settings > Templates and kit > Practice kit (engagement-2 section 8). Absent when the build has no kit runtime. */
export default function KitSection(): ReactElement | null {
  const api = kitApi()
  const [exporting, setExporting] = useState(false)
  const [preview, setPreview] = useState<KitImportPreview | null>(null)
  const [saved, setSaved] = useState<KitExportResult | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [notice, setNotice] = useState<KitApplyResult | null>(null)
  const [last, setLast] = useState<KitLast | null>(readLast)
  const [picking, setPicking] = useState(false)

  if (!api) return null

  const startImport = async (): Promise<void> => {
    setRefusal(null)
    setPicking(true)
    try {
      const path = await api.pickImportPath()
      if (!path) return
      setPreview(await api.previewImport({ path }))
    } catch (e) {
      setRefusal(cleanIpcError(e))
    } finally {
      setPicking(false)
    }
  }

  const openConnectors = (): void => openToolsAndServices()

  return (
    <>
    <SettingsRowsCard
      id="appsettings-section-kit"
      title="Practice kit"
      hint="Skills, custom servers, presets and templates in one file. Secret values and sign-ins never go in it."
      testId="kit-section"
    >
      <SettingRow
        id="kit-export-row"
        title="Export your kit"
        description="Templates, skills, presets and your own tools in one file."
        control={
          <Button size="sm" icon={Upload} testId="kit-export" ariaDescribedBy={settingDescId('kit-export-row')} onClick={() => { setSaved(null); setRefusal(null); setExporting(true) }}>
            Export...
          </Button>
        }
      />
      <SettingRow
        id="kit-import-row"
        title="Import a kit"
        description="What it holds is shown before anything is added."
        control={
          <Button size="sm" icon={Download} loading={picking} testId="kit-import" ariaDescribedBy={settingDescId('kit-import-row')} onClick={() => void startImport()}>
            Import...
          </Button>
        }
      />
      {(last || refusal) && (
        <div className="stack-2">
          {last && (
            <p className="settings-block-hint" data-testid="kit-last">
              {kitLastLine(last)}
            </p>
          )}
          {refusal && (
            <p className="field-error" role="alert" data-testid="kit-refusal">
              {refusal}
            </p>
          )}
        </div>
      )}
      {/* Always mounted so what it says is announced; an empty region takes no room in the card (settings.css). */}
      <div className="settings-rows-live stack-2" role="status" aria-live="polite" data-testid="kit-status">
        {notice && <p className="sr-only">{importedLine(importedCount(notice))}</p>}
        {saved && (
          <>
            <p className="settings-inline-value">
              <span>Saved the kit to {clampLabel(showHidden(saved.path), 200)}.</span>
              <CopyButton text={saved.path} label="Copy the kit's path" />
            </p>
            {saved.notes.length > 0 && (
              <ul className="settings-plain-list" aria-label="Left out of the kit">
                {saved.notes.map((n, i) => (
                  <li key={i}>{clampLabel(showHidden(n), 240)}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {notice && <ImportNotice result={notice} onOpenConnectors={openConnectors} onDismiss={() => setNotice(null)} />}
    </SettingsRowsCard>
      {exporting && (
        <KitExportDialog
          onClose={() => setExporting(false)}
          onSaved={(result) => {
            setExporting(false)
            setSaved(result)
            setLast(writeLast('exported', result.counts.skills + result.counts.mcpServers + result.counts.connectorPresets + result.counts.templates))
          }}
        />
      )}
      {preview && (
        <KitImportDialog
          preview={preview}
          onClose={() => setPreview(null)}
          onApplied={(result) => {
            setPreview(null)
            setNotice(result)
            setLast(writeLast('imported', importedCount(result)))
            void useAppStore.getState().loadTemplates()
          }}
        />
      )}
    </>
  )
}

function ImportNotice({ result, onOpenConnectors, onDismiss }: { result: KitApplyResult; onOpenConnectors: () => void; onDismiss: () => void }): ReactElement {
  const secrets = needsSecretsLine(result.needsSecrets)
  return (
    <Banner
      tone="success"
      title={importedLine(importedCount(result))}
      onDismiss={onDismiss}
      label="Import result"
      testId="kit-import-notice"
      actions={
        result.needsSecrets.length > 0 ? (
          <Button size="sm" testId="kit-open-connectors" onClick={onOpenConnectors}>
            Open Tools and services
          </Button>
        ) : undefined
      }
    >
      {result.failed.length > 0 && (
        <ul className="kit-failed" aria-label="Items that could not be imported">
          {result.failed.map((f) => (
            <li key={f.key}>
              {clampLabel(showHidden(f.name), 80)} was not imported: {clampLabel(showHidden(f.reason), 200)}
            </li>
          ))}
        </ul>
      )}
      {secrets && <p>{clampLabel(showHidden(secrets), 600)}</p>}
      {result.notes.length > 0 && (
        <ul className="kit-left-out">
          {result.notes.map((n, i) => (
            <li key={i}>{clampLabel(showHidden(n), 240)}</li>
          ))}
        </ul>
      )}
    </Banner>
  )
}
