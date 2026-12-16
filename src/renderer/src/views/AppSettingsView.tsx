import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { FolderPlus, Plus } from 'lucide-react'
import type { AppearanceSettings, AppSettings, AppSettingsInfo, ModelPriceOverride } from '@shared/types'
import { DEFAULT_APPEARANCE } from '@shared/defaults'
import { useAppStore } from '../store/useAppStore'
import { setAppearance } from '../lib/theme'
import { Button } from '../components/ui/Button'
import { SettingRow, settingDescId } from '../components/ui/SettingRow'
import { Switch } from '../components/ui/Switch'
import { AppearanceSection } from '../components/settings/AppearanceSection'
import { AppGeneralPane, NEW_PROJECTS_ADVANCED_ID, SPENDING_SECTION_ID } from '../components/settings/AppGeneralPane'
import { AppAboutPane } from '../components/settings/AppAboutPane'
import { requestPaneAction } from '../components/settings/paneActions'
import { APP_MENU_PANES, APPEARANCE_PANE, appSettingsPaneFor } from '../lib/settingsMenu'
import { SettingsFrame } from '../components/settingsFrame/SettingsFrame'
import { SettingsRowsCard } from '../components/settingsFrame/SettingsBlocks'
import { TopBar } from '../components/ui/TopBar'
import {
  ADVANCED_SECTIONS,
  APP_SETTINGS_PANES,
  APP_SETTINGS_SECTIONS,
  focusPaneHeading,
  takeAppSettingsSection,
  clearTeamOrigin
} from '../lib/settingsTarget'
import { scrollWithin } from '../lib/scrollWithin'
import ConnectionsPanel from '../components/connections/ConnectionsPanel'
import { ModelPricesSection } from '../components/settings/ModelPricesSection'
import ToolsPane from '../components/connectors/ToolsPane'
import SkillLibrarySection from '../components/skills/SkillLibrarySection'
import TemplatesSection from '../components/templates/TemplatesSection'
import KitSection from '../components/kit/KitSection'
import { CanvasSection } from '../components/settings/CanvasSection'
import { mergePendingSettings } from '../lib/settingsMerge'
import { focusCheckedPreset } from '../components/canvas/CanvasPresetGroup'
import AppNavigateBanner from '../components/AppNavigateBanner'

/** Same debounce the project store uses for project saves. */
const SAVE_DELAY_MS = 350

/**
 * Deep-link targets that land on their section (scrolled to, title focused) rather than on the pane heading: sections
 * further down a pane (formerly inside the App panes' Advanced disclosures), the canvas section and General's Spending
 * card ("Warn me at", linked from a project's Spending limits pane). Other targets are panes, or sections whose own
 * component scrolls (connector tiles, the MCP library entry, Updates).
 */
const LANDING_SECTIONS = new Set<string>([...Object.keys(ADVANCED_SECTIONS), APP_SETTINGS_SECTIONS.canvas, SPENDING_SECTION_ID, NEW_PROJECTS_ADVANCED_ID])
/** Section ids this view knows that the atlas does not (yet): they live on General. */
const GENERAL_ONLY_SECTIONS = new Set<string>([SPENDING_SECTION_ID, NEW_PROJECTS_ADVANCED_ID])

function stripInfo(info: AppSettingsInfo): AppSettings {
  const { dataDir: _dataDir, appVersion: _appVersion, ...settings } = info
  return settings
}

/**
 * App settings (F8 settings frame, docs/design/app-design-system/pages/Settings.md): the seven App panes in the nav card,
 * the active pane beside it, the context row with the pane's sentence, settings search, the "Saved" note and the pane's
 * primary actions. A project's own panes live on its Settings tab (`SettingsView`), never here (SPEC 6f). The panes'
 * bodies are their own section components (P13): General, Appearance, Tools and services, Skills, Templates, About.
 */
export default function AppSettingsView(): ReactElement {
  const [info, setInfo] = useState<AppSettingsInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Set by a deep link; the first render that has the page loaded moves focus to the pane heading or the target.
  const pendingFocus = useRef<{ section?: string } | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<AppSettings | null>(null)
  /** The fields the queued save changed; a settings:changed from elsewhere keeps only these from `pending`. */
  const pendingKeys = useRef<Set<keyof AppSettings>>(new Set())
  const mcpFocus = useAppStore((st) => st.mcpFocus)
  const [pane, setPane] = useState<string>(() => (useAppStore.getState().mcpFocus?.kind === 'library' ? APP_SETTINGS_PANES.mcpLibrary : APP_SETTINGS_PANES.general))
  // Leaving App settings for good drops the "Back to Team" way back.
  // Deferred and checked against the view so StrictMode's simulated remount (dev) keeps it.
  useEffect(
    () => () => {
      setTimeout(() => {
        if (useAppStore.getState().view !== 'appSettings') clearTeamOrigin()
      }, 0)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  // A jump from elsewhere ("App settings > Connections") opens the pane that holds its section.
  useEffect(() => {
    const take = (): void => {
      const target = takeAppSettingsSection()
      if (target) {
        // A removed id (the old Defaults pane or its rows) opens General.
        setPane(GENERAL_ONLY_SECTIONS.has(target) ? APP_SETTINGS_PANES.general : (appSettingsPaneFor(target) ?? APP_SETTINGS_PANES.general))
        pendingFocus.current = { section: LANDING_SECTIONS.has(target) ? target : undefined }
        setFocusTick((t) => t + 1)
      }
    }
    take()
    // A jump requested while this page is already open (the MCP assistant dialog's model link).
    window.addEventListener('orgai:settings-section', take)
    return () => window.removeEventListener('orgai:settings-section', take)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // "Open in library" lands on the MCP library pane; the section there then scrolls to the entry.
  useEffect(() => {
    if (mcpFocus?.kind === 'library') {
      setPane(APP_SETTINGS_PANES.mcpLibrary)
    }
  }, [mcpFocus])
  const ready = info !== null
  useEffect(() => {
    const pf = pendingFocus.current
    if (!pf || !ready) return
    pendingFocus.current = null
    if (!pf.section) {
      focusPaneHeading()
      return
    }
    // A target further down the pane lands on its section: scrolled to, its section or card title focused.
    focusPaneHeading({ preventScroll: true })
    // Scroll only the settings scroller: scrollIntoView also shifted <html> and the app shell for a target near the end (N1).
    const land = (): void => scrollWithin(document.getElementById(pf.section!), 'start')
    land()
    // Panels above it load after the first paint and push it down, so the scroll is repeated once they settle.
    setTimeout(land, 350)
    setTimeout(land, 900)
    if (pf.section === APP_SETTINGS_SECTIONS.canvas) {
      // The canvas section lands on its checked style option.
      focusCheckedPreset(document.getElementById(pf.section))
      return
    }
    const title = document.getElementById(pf.section)?.querySelector('.settings-section-title, .settings-group-title, .ui-card-h > h2, .setting-row-title')
    title?.setAttribute('tabindex', '-1')
    ;(title as HTMLElement | null)?.focus({ preventScroll: true })
  }, [ready, pane, focusTick])
  const loadAppInfo = useAppStore((s) => s.loadAppInfo)
  useEffect(() => {
    void loadAppInfo()
  }, [loadAppInfo])

  useEffect(() => {
    window.orgai.settings
      .get()
      .then(setInfo)
      .catch((e: Error) => setError(e.message))
    // Another window or the sidebar mirror changed a setting: follow it unless we have an unsaved edit.
    return window.orgai.onSettingsChanged((s) => {
      if (!pending.current) setInfo(s)
      else {
        const merged = mergePendingSettings(pending.current, s, pendingKeys.current)
        pending.current = merged
        setInfo({ ...merged, dataDir: s.dataDir, appVersion: s.appVersion })
      }
    })
  }, [])

  const flush = async (): Promise<void> => {
    const next = pending.current
    pending.current = null
    pendingKeys.current = new Set()
    timer.current = null
    if (!next) return
    try {
      const result = await useAppStore.getState().trackSave(() => window.orgai.settings.set(next))
      setError(null)
      if (!pending.current) setInfo(result)
      // The auth pill depends on the global provider auth.
      const auth = await window.orgai.auth.status()
      useAppStore.setState({ auth })
    } catch (e) {
      setError((e as Error).message)
      void window.orgai.settings.get().then(setInfo).catch(() => undefined)
    }
  }

  // Flush any pending save when leaving the view.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current)
        void flush()
      }
    },
    []
  )

  if (!info) {
    return (
      <div className="settings-frame">
        <TopBar title="Settings" />
        <div className={`settings-loading${error ? ' is-error' : ''}`} role={error ? 'alert' : undefined}>
          {error ?? 'Loading…'}
        </div>
      </div>
    )
  }

  /** Queue a save. `immediate` skips the debounce (switches, segmented choices, the theme). */
  const patch = (p: Partial<AppSettings>, immediate = false): void => {
    const next: AppSettings = { ...(pending.current ?? stripInfo(info)), ...p }
    setInfo({ ...next, dataDir: info.dataDir, appVersion: info.appVersion })
    useAppStore.getState().setSaveStatus({ state: 'saving' })
    pending.current = next
    for (const key of Object.keys(p) as (keyof AppSettings)[]) pendingKeys.current.add(key)
    if (timer.current) clearTimeout(timer.current)
    if (immediate) void flush()
    else timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS)
  }

  /**
   * Save now (with any queued edit) and reject with the save error, for a row that shows its own failure ("Warn me at",
   * the Model prices form). On failure the page reloads the stored settings, so the control shows what is really saved.
   */
  const saveNow = async (p: Partial<AppSettings>): Promise<void> => {
    const base = pending.current ?? stripInfo(info)
    pending.current = null
    pendingKeys.current = new Set()
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    // Show the change at once, so an edit made while this save runs builds on it rather than on the old value.
    setInfo({ ...base, ...p, dataDir: info.dataDir, appVersion: info.appVersion })
    try {
      const result = await useAppStore.getState().trackSave(() => window.orgai.settings.set({ ...base, ...p }))
      if (!pending.current) setInfo(result)
      setError(null)
    } catch (e) {
      // Any edit queued with it was not saved either: say so on the page, and show what is really stored.
      setError((e as Error).message)
      void window.orgai.settings.get().then(setInfo).catch(() => undefined)
      throw e
    }
  }
  const saveModelPrices = (modelPrices: ModelPriceOverride[]): Promise<void> => saveNow({ modelPrices })

  const appearance: AppearanceSettings = info.appearance ?? DEFAULT_APPEARANCE
  const patchAppearance = (p: Partial<AppearanceSettings>, canvas?: Partial<AppearanceSettings['canvas']>): void => {
    const next: AppearanceSettings = { ...appearance, ...p, canvas: { ...appearance.canvas, ...canvas } }
    setAppearance(next)
    patch({ appearance: next }, true)
  }

  // The pane's primary actions in the context row (Settings.md 3): the pane's section component does the work.
  const actions =
    pane === APP_SETTINGS_PANES.mcpLibrary ? (
      <Button variant="primary" icon={Plus} testId="tools-add-service" onClick={() => requestPaneAction('service-add')}>
        Add a service
      </Button>
    ) : pane === APP_SETTINGS_PANES.skillLibrary ? (
      <>
        <Button icon={FolderPlus} testId="skill-library-add-folder" onClick={() => requestPaneAction('skill-add-folder')}>
          Add from folder
        </Button>
        <Button variant="primary" icon={Plus} testId="skill-library-new" onClick={() => requestPaneAction('skill-new')}>
          New skill
        </Button>
      </>
    ) : undefined

  return (
    <SettingsFrame
      idBase="app-settings"
      group="app"
      navLabel="Settings"
      panes={APP_MENU_PANES}
      active={pane}
      onSelect={setPane}
      top={<TopBar title="Settings" />}
      banner={<AppNavigateBanner />}
      actions={actions}
      error={error}
    >
      {pane === 'general' && (
        <AppGeneralPane
          info={info}
          patch={patch}
          saveNow={saveNow}
          onNameSaved={(displayName) => setInfo((i) => (i ? { ...i, displayName } : i))}
          onError={setError}
        />
      )}
      {pane === APPEARANCE_PANE && (
        <>
          <AppearanceSection appearance={appearance} onChange={(p) => patchAppearance(p)} />
          <CanvasSection canvas={appearance.canvas} onChange={(canvas) => patchAppearance({}, canvas)} />
        </>
      )}
      {pane === 'connections' && (
        <>
          <ConnectionsPanel runProvider={info.projectRunProvider} onRunProviderChange={(projectRunProvider) => saveNow({ projectRunProvider })} />
          <SettingsRowsCard id={APP_SETTINGS_SECTIONS.costs} title="Costs">
            <SettingRow
              id="community-prices-row"
              title="Community price list"
              description="Fetches public prices for models with none built in. Your prices win."
              control={
                <Switch
                  checked={info.communityPrices !== false}
                  label="Community price list"
                  testId="community-prices-switch"
                  describedBy={settingDescId('community-prices-row')}
                  onChange={(communityPrices) => patch({ communityPrices }, true)}
                />
              }
            />
          </SettingsRowsCard>
          <ModelPricesSection overrides={info.modelPrices ?? []} onSave={saveModelPrices} />
        </>
      )}
      {pane === 'mcp-library' && <ToolsPane />}
      {pane === 'skill-library' && <SkillLibrarySection />}
      {pane === 'kit' && <TemplatesSection />}
      {pane === 'kit' && <KitSection />}
      {pane === 'about' && <AppAboutPane autoCheck={info.autoUpdateCheck !== false} onAutoCheckChange={(autoUpdateCheck) => patch({ autoUpdateCheck }, true)} onError={setError} />}
    </SettingsFrame>
  )
}
