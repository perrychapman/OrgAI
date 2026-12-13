import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import type { AppearanceSettings, ThemeMode } from '@shared/types'
import { DEFAULT_APPEARANCE } from '@shared/defaults'
import { normalizeHex } from '../../lib/theme'
import { Button } from '../ui/Button'
import { ChoiceCards } from '../ui/ChoiceCards'
import { Input } from '../ui/Input'
import { SegmentedControl } from '../ui/SegmentedControl'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Status } from '../ui/Status'
import { Switch } from '../ui/Switch'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'

/** Accent choices; the first is the default. Any other colour can be typed as hex. */
export const ACCENT_SWATCHES: { name: string; hex: string }[] = [
  { name: 'Violet', hex: DEFAULT_APPEARANCE.accent },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Teal', hex: '#14b8a6' },
  { name: 'Green', hex: '#22a559' },
  { name: 'Amber', hex: '#d98e04' },
  { name: 'Rose', hex: '#e5486a' }
]

/** Board order (System, Dark, Light) with the code's words: "Match my computer" wins over "System" (Settings.md P2.2). */
const MODES: { value: ThemeMode; label: string }[] = [
  { value: 'system', label: 'Match my computer' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' }
]

const MOTION_OPTIONS: { value: AppearanceSettings['reduceMotion']; label: string }[] = [
  { value: 'system', label: 'Match my computer' },
  { value: 'on', label: 'Always reduce' }
]

const TEXT_SIZES: { value: NonNullable<AppearanceSettings['textSize']>; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'default', label: 'Default' },
  { value: 'large', label: 'Large' }
]
const DENSITIES: { value: NonNullable<AppearanceSettings['density']>; label: string }[] = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' }
]

/**
 * App settings > Appearance (Settings.md Part 2), the Colour and Panels and text cards: colour mode, accent (six swatches
 * and a typed hex colour), motion, a small preview drawn with the live tokens, then panels, text size, spacing, the
 * sidebar's activity dots and files beside the chat. Every choice applies at once through `onChange` (theme.ts applies
 * it, the page saves it). The Canvas card is `CanvasSection`.
 */
export function AppearanceSection({ appearance, onChange }: { appearance: AppearanceSettings; onChange: (p: Partial<AppearanceSettings>) => void }): ReactElement {
  const [hexDraft, setHexDraft] = useState<string | null>(null)
  const [customRequested, setCustomRequested] = useState(false)
  const focusHex = useRef(false)
  // The Custom button revealed the hex field: move focus into it.
  useEffect(() => {
    if (!focusHex.current) return
    focusHex.current = false
    document.getElementById('accent-hex')?.focus()
  })
  const isPreset = ACCENT_SWATCHES.some((sw) => sw.hex === appearance.accent)
  const customOpen = customRequested || !isPreset
  const openCustom = (): void => {
    const el = document.getElementById('accent-hex')
    if (el) el.focus()
    else focusHex.current = true
    setCustomRequested(true)
  }
  const hexValue = hexDraft ?? appearance.accent
  const hexOk = normalizeHex(hexValue) !== null
  /** Apply the typed colour on Enter or blur, not on every keystroke. */
  const commitHex = (): void => {
    const hex = normalizeHex(hexValue)
    if (hex && hex !== appearance.accent) onChange({ accent: hex })
    if (hex) setHexDraft(null)
  }
  const setAccent = (hex: string): void => {
    setHexDraft(null)
    setCustomRequested(false)
    onChange({ accent: hex })
  }
  return (
    <>
      <SettingsRowsCard id="appsettings-section-appearance" title="Colour" testId="appearance-section">
        <SettingRow
          id="theme-mode-row"
          title="Colour mode"
          width="select"
          control={
            <div data-testid="theme-mode-cards">
              <SegmentedControl label="Colour mode" value={appearance.theme} options={MODES} onChange={(theme) => onChange({ theme })} />
            </div>
          }
        />
        <SettingRow
          title="Accent colour"
          id="accent-title"
          description="Working, waiting and done keep their own colours."
          width="select"
          control={
            <span className="settings-inline-value">
              <ChoiceCards
                variant="swatch"
                label="Accent colour presets"
                testId="accent-swatches"
                value={isPreset ? appearance.accent : null}
                options={ACCENT_SWATCHES.map((s) => ({ value: s.hex, label: s.name, color: s.hex }))}
                onChange={setAccent}
              />
              <Button size="sm" variant="ghost" icon={Plus} pressed={!isPreset} ariaLabel="Custom colour" onClick={openCustom}>
                Custom
              </Button>
            </span>
          }
          hint={
            customOpen ? (
              <span className="settings-inline-value">
                <label htmlFor="accent-hex">Hex</label>
                <Input
                  id="accent-hex"
                  aria-label="Custom accent hex"
                  mono
                  value={hexValue}
                  invalid={!hexOk}
                  aria-describedby={hexOk ? undefined : 'accent-hex-error'}
                  maxLength={7}
                  spellCheck={false}
                  onChange={setHexDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitHex()
                  }}
                  onBlur={commitHex}
                />
                {!hexOk && (
                  <span className="field-error" id="accent-hex-error" aria-live="polite">
                    Use a hex colour like #7c5cff.
                  </span>
                )}
              </span>
            ) : undefined
          }
        />
        <SettingRow
          id="motion-row"
          title="Motion"
          description="Reduced drops ambient movement. Your computer's reduce-motion setting always wins."
          width="select"
          control={<SegmentedControl label="Motion" value={appearance.reduceMotion} options={MOTION_OPTIONS} onChange={(reduceMotion) => onChange({ reduceMotion })} />}
        />
        <SettingRow
          id="appearance-preview-row"
          title="Preview"
          description="Drawn with the colours above."
          control={
            // A picture of the result, not controls: hidden from assistive technology, which reads the choices themselves.
            <span className="settings-inline-value" aria-hidden="true" data-testid="appearance-preview">
              <Status state="working">Working</Status>
              <Status state="needs">Waiting on you</Status>
              <Status state="done">Done</Status>
              <Button size="sm" variant="primary" inert>
                Approve
              </Button>
            </span>
          }
        />
      </SettingsRowsCard>

      <SettingsRowsCard id="appsettings-section-reading" title="Panels and text" testId="appearance-reading">
        <SettingRow
          id="appearance-glass-row"
          title="See-through panels"
          description="Off uses solid panels."
          control={
            <Switch checked={appearance.glass !== false} label="See-through panels" testId="appearance-glass-switch" describedBy={settingDescId('appearance-glass-row')} onChange={(glass) => onChange({ glass })} />
          }
        />
        <SettingRow
          title="Text size"
          width="select"
          control={<SegmentedControl label="Text size" value={appearance.textSize ?? 'default'} options={TEXT_SIZES} onChange={(textSize) => onChange({ textSize })} />}
        />
        <SettingRow
          title="Spacing"
          width="select"
          control={<SegmentedControl label="Spacing" value={appearance.density ?? 'comfortable'} options={DENSITIES} onChange={(density) => onChange({ density })} />}
        />
        <SettingRow
          id="appearance-dots-row"
          title="Activity dots in the sidebar"
          description="A dot beside each project while its team works or waits on you."
          control={
            <Switch
              checked={appearance.sidebarActivityDots !== false}
              label="Activity dots in the sidebar"
              testId="appearance-dots-switch"
              describedBy={settingDescId('appearance-dots-row')}
              onChange={(sidebarActivityDots) => onChange({ sidebarActivityDots })}
            />
          }
        />
        <SettingRow
          id="appearance-outputs-beside-row"
          title="Open new files beside the chat"
          description="When a team makes a file, show it next to the conversation. You can always open files from the Files tab."
          control={
            <Switch
              checked={appearance.openOutputsBesideChat !== false}
              label="Open new files beside the chat"
              testId="setting-open-outputs-beside-chat"
              describedBy={settingDescId('appearance-outputs-beside-row')}
              onChange={(openOutputsBesideChat) => onChange({ openOutputsBesideChat })}
            />
          }
        />
      </SettingsRowsCard>
    </>
  )
}
