import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import type { AppSettings, AppSettingsInfo, PermissionMode } from '@shared/types'
import { PERMISSION_MODE_OPTIONS } from '@shared/types'
import { cleanDisplayName, DISPLAY_NAME_MAX_CHARS } from '@shared/displayName'
import { NAME_NOT_SAVED, NAME_REFUSED, saveDisplayName } from '../../lib/dashboardName'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { CopyButton } from '../ui/CopyButton'
import { Dialog } from '../ui/Dialog'
import { Input } from '../ui/Input'
import { ModelSelect } from '../ui/ModelSelect'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Select } from '../ui/Select'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Switch } from '../ui/Switch'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { SETTINGS_COPY } from '../../lib/settingsCopy'
import { PERMISSION_MODE_ORDER, permissionTitle } from '../../lib/permissionWords'
import { connectionLabel, defaultChangeAnnouncement } from '../../lib/connectionLabel'
import { PERMISSION_MODE_TRADEOFF } from '../../lib/permissionCopy'
import { modelSettingGroups, modelSources } from '../../lib/assistantModels'
import { APP_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { cleanIpcError } from '../../lib/ipcError'

/** DOM id of the General > Spending card ("Warn me at"); the project Spending limits pane links here. */
export const SPENDING_SECTION_ID = 'appsettings-section-spending'
/** DOM id of the tier rows inside the Advanced card (the former "New projects (advanced)" section). */
export const NEW_PROJECTS_ADVANCED_ID = 'appsettings-section-new-projects-advanced'
/** DOM id of the Advanced card (the assistant models row inside it keeps the atlas's `assistantModels` id). */
const ADVANCED_SECTION_ID = 'appsettings-section-general-advanced'

const WARN_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: '50', label: '50% of a limit' },
  { value: '80', label: '80% of a limit' },
  { value: '90', label: '90% of a limit' }
]
/** The provider select's value for "Automatic" (no stored choice; main picks the default). */
const AUTOMATIC = '__automatic__'

const NOTIFY_ROWS = [
  ['notifyApprovals', 'When an agent needs approval', 'A permission, rule or tool install is waiting.'],
  ['notifyQuestions', 'When a team asks me something', 'A question, a proposal or a review is waiting, or a plan is blocked.'],
  ['notifyTurnEnded', 'When the team replies and waits for me', 'The run is not done.'],
  ['notifyUsageLimit', 'When a usage limit pauses a run', 'It continues at the reset.'],
  ['notifyRunFinished', 'When a run finishes', undefined],
  ['notifyRunFailed', 'When a run fails', undefined],
  ['notifyScheduleFindings', 'When a schedule finds something', 'Quiet when there is nothing to report.']
] as const

/**
 * "Your name" (docs/design/dashboard-overhaul.md 4.1): the Home greeting's name. It saves on blur and Enter through
 * `saveDisplayName`, not the page's debounced patch, and shows an inline error under the field when that fails. While not
 * editing it follows the stored value. The name is never put in a log or error.
 */
function DisplayNameRow({ stored, onSaved }: { stored: string | undefined; onSaved: (name: string | undefined) => void }): ReactElement {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const commit = async (): Promise<void> => {
    if (draft === null) return
    const clean = cleanDisplayName(draft)
    if (draft.trim() !== '' && clean === undefined) {
      setError(NAME_REFUSED)
      return
    }
    if (clean === stored) {
      setDraft(null)
      setError(null)
      return
    }
    try {
      await saveDisplayName(clean ?? null)
      onSaved(clean)
      setDraft(null)
      setError(null)
    } catch {
      setError(`${NAME_NOT_SAVED} Try again.`)
    }
  }
  return (
    <SettingRow
      title="Your name"
      id="display-name-title"
      width="select"
      control={
        <Input
          data-testid="display-name-input"
          aria-labelledby="display-name-title"
          aria-describedby={error ? 'display-name-hint display-name-error' : 'display-name-hint'}
          value={draft ?? stored ?? ''}
          maxLength={DISPLAY_NAME_MAX_CHARS}
          autoComplete="off"
          spellCheck={false}
          invalid={error !== null}
          onChange={(v) => {
            setDraft(v)
            setError(null)
          }}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void commit()
          }}
        />
      }
      description={<span id="display-name-hint">Greets you on Home. Stays on this computer.</span>}
      hint={
        error ? (
          <span className="field-error" id="display-name-error" role="alert" data-testid="display-name-error">
            {error}
          </span>
        ) : undefined
      }
    />
  )
}

/**
 * "Warn me at" (AppSettings.spendWarnPercent, app-wide; its home per ProjectSettings.md 3.4, where P15 replaces the
 * project Spending limits row with a link to SPENDING_SECTION_ID). Saved at once through the page's tracked save; a failure keeps the earlier value and says why.
 */
function SpendWarnRow({ value: stored, onSave }: { value: number | null | undefined; onSave: (pct: number | null) => Promise<void> }): ReactElement {
  const [error, setError] = useState<string | null>(null)
  // The choice shows at once while it saves (never disabled: that would drop keyboard focus); a failure goes back to the stored value.
  const [saving, setSaving] = useState<number | null | undefined>(undefined)
  const value = saving !== undefined ? saving : stored
  const save = async (v: string): Promise<void> => {
    const pct = v === 'off' ? null : Number(v)
    setError(null)
    setSaving(pct)
    try {
      await onSave(pct)
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      setSaving(undefined)
    }
  }
  const options = value != null && !WARN_OPTIONS.some((o) => o.value === String(value)) ? [...WARN_OPTIONS, { value: String(value), label: `${value}% of a limit` }] : WARN_OPTIONS
  return (
    <SettingRow
      id="spend-warn-row"
      title="Warn me at"
      description="Warns in the run and in Needs you when spending reaches this share of a project's limit. Applies to every project."
      width="select"
      control={
        <Select
          label="Warn me at"
          testId="spend-warn-select"
          describedBy={error ? 'spend-warn-error' : settingDescId('spend-warn-row')}
          invalid={!!error}
          value={value == null ? 'off' : String(value)}
          options={options}
          onChange={(v) => void save(v)}
        />
      }
      hint={
        error ? (
          <span className="field-error" id="spend-warn-error" role="alert" data-testid="spend-warn-error">
            Not saved: {error}
          </span>
        ) : undefined
      }
    />
  )
}

/**
 * App settings > General (Settings.md Part 1): About you, Notifications (the master switch in the card head), While
 * OrgAI runs, New projects start with (AI provider and how much the team asks), Spending ("Warn me at") and Advanced
 * (assistant models behind Choose, the starting tiers, the data folder). Every change goes through the page's `patch`
 * (debounced, or at once for switches and segmented choices); the provider uses `connections:setDefault`.
 */
export function AppGeneralPane({
  info,
  patch,
  saveNow,
  onNameSaved,
  onError
}: {
  info: AppSettingsInfo
  patch: (p: Partial<AppSettings>, immediate?: boolean) => void
  /** Save one change now and reject with the error (for rows that show their own failure). */
  saveNow: (p: Partial<AppSettings>) => Promise<void>
  onNameSaved: (name: string | undefined) => void
  onError: (e: string | null) => void
}): ReactElement {
  const appInfo = useAppStore((s) => s.appInfo)
  const connections = useAppStore((s) => s.connections)
  const loadConnections = useAppStore((s) => s.loadConnections)
  const loadModels = useAppStore((s) => s.loadModels)
  // The effective default (connections:list isDefault); never the raw setting.
  const defaultConn = useAppStore((s) => s.defaultConnection) ?? 'anthropic'
  const chosen = useAppStore((s) => s.defaultConnectionChosen)
  const stored = useAppStore((s) => s.defaultConnectionStored)
  const loadDefaultConnection = useAppStore((s) => s.loadDefaultConnection)
  const defaultCatalog = useAppStore((s) => s.models[defaultConn])
  const allModels = useAppStore((s) => s.models)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [providerError, setProviderError] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  // A default set elsewhere (a provider card here, or another window through the settings watcher) makes an earlier
  // refusal here stale.
  const defaultChanges = useAppStore((s) => s.defaultConnectionChanges)
  useEffect(() => setProviderError(null), [defaultChanges, chosen, stored])
  useEffect(() => {
    void loadConnections()
    void loadDefaultConnection()
  }, [loadConnections, loadDefaultConnection])
  useEffect(() => {
    if (!defaultCatalog) void loadModels(defaultConn)
  }, [defaultCatalog, defaultConn, loadModels])
  // Every enabled connection's catalog feeds the model pickers.
  const enabledKey = (connections ?? []).map((c) => `${c.connection.id}:${c.connection.enabled}`).join()
  useEffect(() => {
    for (const c of connections ?? []) {
      if (c.connection.enabled && !useAppStore.getState().models[c.connection.id]) void loadModels(c.connection.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabledKey, loadModels])
  const sources = modelSources(connections, allModels)
  const resolveOn = sources.find((x) => x.id === defaultConn)
  const defaultConnLabel = connectionLabel(defaultConn)
  // Main writes the login item only for a packaged Windows or macOS install (appBehaviour.ts); elsewhere the switch is off with a reason.
  const loginCapable = !!appInfo?.packaged && (appInfo.platform === 'win32' || appInfo.platform === 'darwin')
  const notifyOff = info.notifications === false

  /** Tiers (with what each resolves to on the effective default connection), then the exact models. */
  const modelSelect = (label: string, rowId: string, value: string, allowInherit: boolean, onChange: (v: string) => void): ReactElement => (
    <ModelSelect label={label} hideLabel value={value} groups={modelSettingGroups(value, sources, allowInherit, resolveOn)} onChange={onChange} testId={`${rowId}-select`} />
  )

  // The provider select: Automatic, then every connected provider or proxy; the effective default is always listed.
  const usable = (connections ?? []).filter((c) => c.connection.enabled && (c.status.state === 'connected' || c.connection.id === defaultConn))
  const providerValue = chosen && stored ? stored : AUTOMATIC
  const providerOptions = [
    { value: AUTOMATIC, label: `Automatic (${defaultConnLabel})` },
    ...usable.map((c) => ({ value: c.connection.id, label: connectionLabel(c.connection.id) })),
    ...(providerValue !== AUTOMATIC && !usable.some((c) => c.connection.id === providerValue) ? [{ value: providerValue, label: connectionLabel(providerValue) }] : [])
  ]
  const pickProvider = async (v: string): Promise<void> => {
    const next = v === AUTOMATIC ? null : v
    setProviderError(null)
    try {
      await useAppStore.getState().setDefaultConnection(next)
      setSaid(defaultChangeAnnouncement(next, useAppStore.getState().defaultConnection))
    } catch (e) {
      // The refusal is readable ("OpenAI is not connected. ..."); the select keeps the stored value.
      setProviderError(cleanIpcError(e))
    }
  }

  return (
    <>
      <SettingsRowsCard id="app-settings-about-you" title="About you" testId="appsettings-section-about-you">
        <DisplayNameRow stored={info.displayName} onSaved={onNameSaved} />
      </SettingsRowsCard>

      <SettingsRowsCard
        id={APP_SETTINGS_SECTIONS.notifications}
        title="Notifications"
        hint={<span id={settingDescId('notifications-row')}>{notifyOff ? 'Off. Your choices below are kept for when you turn it on.' : 'Shown while OrgAI is in the background.'}</span>}
        action={
          <Switch
            checked={!notifyOff}
            label="Show notifications"
            testId="notifications-switch"
            describedBy={settingDescId('notifications-row')}
            onChange={(notifications) => patch({ notifications }, true)}
          />
        }
      >
        {NOTIFY_ROWS.map(([key, title, description]) => (
          <SettingRow
            key={key}
            id={`notify-${key}-row`}
            title={title}
            description={description}
            control={
              <Switch
                // Off at the master keeps the saved choice on show (dimmed, disabled), so "kept" is visible.
                checked={info[key] !== false}
                disabled={notifyOff}
                label={title}
                testId={`${key}-switch`}
                describedBy={[description ? settingDescId(`notify-${key}-row`) : '', notifyOff ? settingDescId('notifications-row') : ''].filter(Boolean).join(' ') || undefined}
                onChange={(v) => patch({ [key]: v }, true)}
              />
            }
          />
        ))}
        <SettingRow
          id="play-sound-row"
          title="Play a sound"
          description="A chime when a decision is waiting on you."
          control={<Switch checked={info.playSound === true} label="Play a sound" testId="play-sound-switch" describedBy={settingDescId('play-sound-row')} onChange={(playSound) => patch({ playSound }, true)} />}
        />
      </SettingsRowsCard>

      <SettingsRowsCard id="appsettings-section-running" title="While OrgAI runs" testId="appsettings-section-running">
        <SettingRow
          id="open-at-login-row"
          title="Open OrgAI when I sign in"
          description={loginCapable ? 'So schedules can run unattended.' : 'Installed Windows or macOS app only.'}
          control={
            <Switch
              disabled={!loginCapable}
              checked={loginCapable && info.openAtLogin === true}
              label="Open OrgAI when I sign in"
              testId="open-at-login-switch"
              describedBy={settingDescId('open-at-login-row')}
              onChange={(openAtLogin) => patch({ openAtLogin }, true)}
            />
          }
        />
        <SettingRow
          id="close-behavior-row"
          title="When I close the window"
          description="Keep running hides the window while runs or schedules are live. Quit still asks first during a run."
          width="select"
          control={
            <SegmentedControl
              label="When I close the window"
              value={info.closeBehavior ?? 'quit'}
              options={[
                { value: 'keepRunning', label: 'Keep running' },
                { value: 'quit', label: 'Quit' }
              ]}
              onChange={(closeBehavior) => patch({ closeBehavior }, true)}
            />
          }
        />
        <SettingRow
          id="keep-awake-row"
          title="Keep the computer awake during runs"
          control={<Switch checked={info.keepAwakeDuringRuns === true} label="Keep the computer awake during runs" testId="keep-awake-switch" onChange={(keepAwakeDuringRuns) => patch({ keepAwakeDuringRuns }, true)} />}
        />
      </SettingsRowsCard>

      <SettingsRowsCard id={APP_SETTINGS_SECTIONS.newProjects} title="New projects start with" hint="Projects can override these." testId="new-projects-section">
        <SettingRow
          id="default-provider-row"
          title="AI provider"
          description="Default for Chat, helpers and new projects."
          width="select"
          control={
            <Select
              label="AI provider"
              testId="default-provider-select"
              describedBy={providerError ? 'connection-default-error' : settingDescId('default-provider-row')}
              invalid={!!providerError}
              value={providerValue}
              options={providerOptions}
              disabled={connections === null}
              onChange={(v) => void pickProvider(v)}
            />
          }
          hint={
            providerError ? (
              <span className="field-error" id="connection-default-error" role="alert" data-testid="connection-default-error">
                {providerError}
              </span>
            ) : undefined
          }
        />
        <SettingRow
          id="default-mode-row"
          title={SETTINGS_COPY.permissionMode.label}
          description={PERMISSION_MODE_TRADEOFF[info.defaultPermissionMode]}
          width="select"
          control={
            <Select
              label={SETTINGS_COPY.permissionMode.label}
              testId="default-mode-select"
              describedBy={settingDescId('default-mode-row')}
              value={info.defaultPermissionMode}
              options={PERMISSION_MODE_ORDER.filter((m) => PERMISSION_MODE_OPTIONS.some((o) => o.value === m)).map((m) => ({ value: m, label: permissionTitle(m) }))}
              onChange={(v) => patch({ defaultPermissionMode: v as PermissionMode })}
            />
          }
        />
        <p className="sr-only" role="status" aria-live="polite" data-testid="default-provider-announce">
          {said}
        </p>
      </SettingsRowsCard>

      <SettingsRowsCard id={SPENDING_SECTION_ID} title="Spending" testId="appsettings-section-spending">
        <SpendWarnRow value={info.spendWarnPercent ?? null} onSave={(spendWarnPercent) => saveNow({ spendWarnPercent })} />
      </SettingsRowsCard>

      <SettingsRowsCard id={ADVANCED_SECTION_ID} title="Advanced" testId="appsettings-section-advanced">
        {/* The deep-link target of every "Change in App settings" model link: it lands on this row's title. */}
        <div id={APP_SETTINGS_SECTIONS.assistantModels}>
          <SettingRow
            id="assistant-models-row"
            title="Assistant models"
            description="Chat and the two helpers, and the model that sets up projects."
            control={
              <Button size="sm" testId="assistant-models-choose" ariaDescribedBy={settingDescId('assistant-models-row')} onClick={() => setModelsOpen(true)}>
                Choose
              </Button>
            }
          />
        </div>
        <div id={NEW_PROJECTS_ADVANCED_ID} className="settings-rows-group">
          <SettingRow
            id="default-root-model-row"
            title="Orchestrator starting tier"
            description="Leads each new project's runs."
            width="select"
            control={modelSelect('Orchestrator starting tier', 'default-root-model-row', info.defaultRootModel, false, (defaultRootModel) => patch({ defaultRootModel }))}
          />
          <SettingRow
            id="default-report-model-row"
            title="Report starting tier"
            description="For roles that report to the orchestrator."
            width="select"
            control={modelSelect('Report starting tier', 'default-report-model-row', info.defaultReportModel, true, (defaultReportModel) => patch({ defaultReportModel }))}
          />
        </div>
        {appInfo && (
          <SettingRow
            id="data-folder-row"
            title="Data folder"
            description={
              <span className="mono settings-path" title={appInfo.dataDir}>
                {appInfo.dataDir}
              </span>
            }
            control={
              <span className="settings-inline-value">
                <CopyButton text={appInfo.dataDir} label="Copy data folder path" />
                <Button
                  size="sm"
                  ariaLabel="Open data folder"
                  onClick={() =>
                    void window.orgai.app
                      .openPath(appInfo.dataDir)
                      .then((err) => err && onError(err))
                      .catch((e: Error) => onError(e.message))
                  }
                >
                  Open
                </Button>
              </span>
            }
          />
        )}
      </SettingsRowsCard>

      <Dialog
        open={modelsOpen}
        onClose={() => setModelsOpen(false)}
        title="Assistant models"
        description="Used now by every project."
        size="md"
        testId="assistant-models-dialog"
        footer={
          <Button variant="primary" autoFocusDialog onClick={() => setModelsOpen(false)}>
            Done
          </Button>
        }
      >
        <div className="settings-rows">
          <SettingRow
            id="setup-model-row"
            title="Setup model"
            description="Plans and revises org charts and reviews finished runs."
            width="select"
            control={modelSelect('Setup model', 'setup-model-row', info.setupModel, false, (setupModel) => patch({ setupModel }))}
          />
          <SettingRow
            id="mcp-assist-model-row"
            title="Tools helper model"
            description="Sets up and tests tools and services with you."
            width="select"
            control={modelSelect('Tools helper model', 'mcp-assist-model-row', info.mcpAssistModel, false, (mcpAssistModel) => patch({ mcpAssistModel }))}
          />
          <SettingRow
            id="skill-assist-model-row"
            title="Skills helper model"
            description="Writes and revises skills."
            width="select"
            control={modelSelect('Skills helper model', 'skill-assist-model-row', info.skillAssistModel ?? 'deep', false, (skillAssistModel) => patch({ skillAssistModel }))}
          />
          <SettingRow
            id="quick-run-model-row"
            title="Chat model"
            width="select"
            control={modelSelect('Chat model', 'quick-run-model-row', info.quickRunModel ?? 'everyday', false, (quickRunModel) => patch({ quickRunModel }))}
          />
        </div>
        <p className="settings-block-hint" data-testid="assistant-models-note">
          Chat and helpers run on {defaultConnLabel}, the default provider. Setup uses each project's provider.
        </p>
      </Dialog>
    </>
  )
}
