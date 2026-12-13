import type { ReactElement } from 'react'
import { useState } from 'react'
import { devBuildLabel, isDevBuild } from '../../lib/buildChannel'
import { askOrgAI, openKeyboardShortcuts } from '../../lib/menuActions'
import { APP_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { useAppStore } from '../../store/useAppStore'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { CopyButton } from '../ui/CopyButton'
import { ExtLink } from '../ui/ExtLink'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { UpdatesSection } from '../updates/UpdatesSection'
import { CliCommandRow } from './CliCommandRow'

const MAKER_NAME = 'Cybrid Software LLC'
const MAKER_URL = 'https://cybridsoftware.com'

/**
 * App settings > About and updates (Settings.md Part 6): Updates, Help, About OrgAI. The Terminal command row moved here
 * from General (the board's "Terminal command"), with every state it had. Report opens the new-issue page in the browser
 * (version and platform only; nothing is sent until you submit there); support details are copied (no project content).
 */
export function AppAboutPane({ autoCheck, onAutoCheckChange, onError }: { autoCheck: boolean; onAutoCheckChange: (on: boolean) => void; onError: (e: string | null) => void }): ReactElement | null {
  const appInfo = useAppStore((s) => s.appInfo)
  const [copied, setCopied] = useState(false)
  if (!appInfo) return null
  const copyDetails = async (): Promise<void> => {
    try {
      const d = await window.orgai.about.supportDetails()
      await navigator.clipboard.writeText(d.text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (e) {
      onError((e as Error).message)
    }
  }
  // Only a failure touches the page's error line; opening a folder never clears an unrelated error.
  const openPath = (path: string): void =>
    void window.orgai.app
      .openPath(path)
      .then((err) => err && onError(err))
      .catch((e: Error) => onError(e.message))
  return (
    <>
      <UpdatesSection autoCheck={autoCheck} onAutoCheckChange={onAutoCheckChange} />

      <SettingsRowsCard id="appsettings-section-help" title="Help" testId="about-help">
        <SettingRow
          id="ask-orgai-row"
          title="Ask how OrgAI works"
          description="Opens Chat with OrgAI's own help."
          control={
            <Button size="sm" testId="ask-orgai-button" onClick={() => void askOrgAI()}>
              Ask OrgAI about itself
            </Button>
          }
        />
        <SettingRow
          id="shortcuts-row"
          title="Keyboard shortcuts"
          control={
            <Button size="sm" testId="about-shortcuts" onClick={openKeyboardShortcuts}>
              Show shortcuts
            </Button>
          }
        />
        <SettingRow
          id="report-problem-row"
          title="Report a problem"
          description="Opens a prefilled issue (version, system) in your browser. Nothing is sent until you submit."
          control={
            <Button size="sm" testId="about-report" ariaDescribedBy={settingDescId('report-problem-row')} onClick={() => void window.orgai.about.reportProblem().catch((e: Error) => onError(e.message))}>
              Report
            </Button>
          }
        />
        <SettingRow
          id="support-details-row"
          title="Details for support"
          description="Version, system and provider status. No project content."
          control={
            <Button size="sm" testId="about-support-copy" ariaDescribedBy={settingDescId('support-details-row')} onClick={() => void copyDetails()}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          }
        />
        <p className="sr-only" role="status" aria-live="polite">
          {copied ? 'Support details copied' : ''}
        </p>
      </SettingsRowsCard>

      <SettingsRowsCard id={APP_SETTINGS_SECTIONS.about} title="About OrgAI" testId="about-block">
        <SettingRow
          id="about-version-row"
          title="Version"
          description={
            <span className="settings-inline-value">
              <span>{appInfo.version}</span>
              {isDevBuild(appInfo.version) && (
                <span title={devBuildLabel(appInfo.version)}>
                  <Badge tone="info">Dev build</Badge>
                </span>
              )}
              {appInfo.mockAdapter && (
                <span title="This build can run scripted projects without a connection.">
                  <Badge tone="accent">Mock adapter</Badge>
                </span>
              )}
            </span>
          }
          control={null}
        />
        <SettingRow
          id="about-maker-row"
          title="Made by"
          control={
            <ExtLink href={MAKER_URL} testId="about-maker">
              {MAKER_NAME}
            </ExtLink>
          }
        />
        <SettingRow id="about-platform-row" title="Platform" description={`${appInfo.platform} · ${appInfo.packaged ? 'packaged' : 'development'}`} control={null} />
        {(
          [
            ['Data folder', appInfo.dataDir],
            ['Logs folder', appInfo.logsDir]
          ] as const
        ).map(([name, path]) => (
          <SettingRow
            key={name}
            title={name}
            description={
              <span className="about-path">
                <span className="mono settings-path" title={path}>
                  {path}
                </span>
              </span>
            }
            control={
              <span className="settings-inline-value">
                <CopyButton text={path} label={`Copy ${name.toLowerCase()} path`} />
                <Button size="sm" ariaLabel={`Open ${name.toLowerCase()}`} onClick={() => openPath(path)}>
                  Open
                </Button>
              </span>
            }
          />
        ))}
        <SettingRow
          id="licences-row"
          title="Licences"
          description="Electron and Chromium."
          control={
            <Button
              size="sm"
              testId="about-licences"
              ariaDescribedBy={settingDescId('licences-row')}
              onClick={() =>
                void window.orgai.about
                  .openLicences()
                  .then((err) => err && onError(err))
                  .catch((e: Error) => onError(e.message))
              }
            >
              View
            </Button>
          }
        />
        <div id="appsettings-section-terminal">
          <CliCommandRow />
        </div>
      </SettingsRowsCard>
    </>
  )
}
