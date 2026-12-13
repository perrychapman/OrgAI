import type { ReactElement } from 'react'
import { useEffect, useId, useState } from 'react'
import type { Project, ProjectSpend } from '@shared/types'
import { SegmentedControl } from '../ui/SegmentedControl'
import { planGuardOf } from '@shared/defaults'
import { useAppStore } from '../../store/useAppStore'
import { projectMetering } from '../../lib/limits'
import { SETTINGS_COPY, planGuardLine } from '../../lib/settingsCopy'
import { requestAppSettingsSection } from '../../lib/settingsTarget'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Select } from '../ui/Select'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { MonthSpend } from '../limits/MonthSpend'
import { reachedText, spentText } from '../limits/limitCopy'

/** planGuardOf modes: Automatic (unset) engages on a plan with a weekly window or a warning status. */
const PLAN_GUARD_OPTIONS = [
  { value: 'auto', label: 'Automatic' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' }
]

/** The Limits card's longer explanation (behind "Learn more"; SPEC 6f: one line of hint per row). */
export const LIMITS_LEAD =
  'Limits use estimated API prices. Day and month limits count every run and schedule in this project, and new runs do not start once one is reached. Blank or 0: no limit. A run with an unknown price cannot be checked, so it does not start while a limit is set, and a live one is stopped. On a plan the per-run cap is a safety cap, not money billed.'

/**
 * A dollar amount typed freely and saved on blur or Enter (so "0.5" can be typed): empty, zero or not a number = no
 * limit (undefined). Nothing is saved while typing.
 */
function UsdInput({ id, label, describedBy, testId, value, onCommit }: { id: string; label: string; describedBy: string; testId: string; value: number | undefined; onCommit: (v: number | undefined) => void }): ReactElement {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (): void => {
    if (draft === null) return
    const n = Number(draft)
    const next = draft.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : undefined
    if (next !== value) onCommit(next)
    setDraft(null)
  }
  return (
    // The dollar sign is drawn beside the number (decorative: the label already says it is an amount in USD).
    <span className="usd-field">
      <span className="usd-sign" aria-hidden="true">
        $
      </span>
      <Input
        id={id}
        aria-label={label}
        aria-describedby={describedBy}
        data-testid={testId}
        type="number"
        min={0}
        step={0.5}
        value={draft ?? (value ?? '')}
        placeholder="No limit"
        onChange={setDraft}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
      />
    </span>
  )
}

/**
 * "Warn me at" (AppSettings.spendWarnPercent) applies to every project, so the design moves it to App settings > General >
 * Spending (stream P13, section 'appsettings-section-spending'). Until that card is on dev this pane keeps the row, so
 * the setting is never unreachable (Reviewer H1). When P13 lands, set this to true: the row goes and the link shows.
 */
export const WARN_ME_AT_IN_APP_SETTINGS = false

const WARN_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: '50', label: '50% of a limit' },
  { value: '80', label: '80% of a limit' },
  { value: '90', label: '90% of a limit' }
]

/**
 * "Warn me at" (app-wide): read and written through settings directly, since this pane belongs to a project. One notice
 * per run and limit once spending reaches the share. Desktop-only in main (desktopOnlySettingChanges).
 */
function SpendWarnRow(): ReactElement {
  const [value, setValue] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.orgai.settings
      .get()
      .then((s) => live && setValue(s.spendWarnPercent ?? null))
      .catch(() => live && setValue(null))
    const off = window.orgai.onSettingsChanged((s) => setValue(s.spendWarnPercent ?? null))
    return () => {
      live = false
      off()
    }
  }, [])
  const save = async (v: string): Promise<void> => {
    const pct = v === 'off' ? null : Number(v)
    const before = value
    setValue(pct)
    setError(null)
    try {
      const s = await window.orgai.settings.get()
      const { dataDir: _d, appVersion: _v, ...settings } = s
      await useAppStore.getState().trackSave(() => window.orgai.settings.set({ ...settings, spendWarnPercent: pct }))
    } catch (e) {
      setValue(before)
      setError((e as Error).message)
    }
  }
  const options = value != null && !WARN_OPTIONS.some((o) => o.value === String(value)) ? [...WARN_OPTIONS, { value: String(value), label: `${value}% of a limit` }] : WARN_OPTIONS
  return (
    <SettingRow
      id="spend-warn-row"
      title="Warn me at"
      description={error ?? 'Applies to every project.'}
      width="select"
      control={
        <Select
          label="Warn me at"
          describedBy={settingDescId('spend-warn-row')}
          value={value == null ? 'off' : String(value)}
          options={options}
          disabled={value === undefined}
          onChange={(v) => void save(v)}
        />
      }
    />
  )
}

/** App settings > General > Spending, where "Warn me at" lives (App settings stream P13). */
const APP_SPENDING_SECTION = 'appsettings-section-spending'

/**
 * Spending limits pane (ProjectSettings.md 3.4): this month's spend with the monthly meter, the limits a person sets
 * (per run, day, month, what happens at a cap), and on a subscription plan the plan guard. Raising or clearing a cap
 * is allowed here because this is the desktop window; main refuses it from any other surface (projectSaveGuard.ts).
 * "Warn me at" applies to every project: it moves to App settings and this pane links there once that card is on dev
 * (WARN_ME_AT_IN_APP_SETTINGS); until then the row stays in the Limits card.
 */
export function LimitsSection({ project, patch }: { project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const uid = useId()
  const connections = useAppStore((s) => s.connections)
  const setView = useAppStore((s) => s.setView)
  const metering = projectMetering(project, connections)
  const metered = metering === 'metered'
  const copy = SETTINGS_COPY
  const row = (name: string): string => `${uid}-${name}-row`
  const desc = (name: string): string => settingDescId(row(name))
  const leadId = `${uid}-period-limits-lead`

  const [spend, setSpend] = useState<ProjectSpend | null>(null)
  const [spendFailed, setSpendFailed] = useState(false)
  useEffect(() => {
    let live = true
    setSpend(null)
    setSpendFailed(false)
    window.orgai.runInsights
      .projectSpend(project.id)
      .then((v) => live && setSpend(v))
      .catch(() => live && setSpendFailed(true))
    return () => {
      live = false
    }
  }, [project.id, project.maxDailyUsd, project.maxMonthlyUsd])

  // RunManager enforces these (spendGuard.ts); on a plan sign-in the spend is an estimate, not a bill.
  const mode = project.onSpendLimit === 'stop' ? 'stop' : 'pause'
  return (
    <>
      <MonthSpend project={project} month={spend?.month} />

      <SettingsRowsCard
        id="settings-section-period-limits"
        title="Limits"
        testId="period-limits-section"
        action={<span className="settings-head-note">estimated prices</span>}
      >
        <SettingRow
          id={row('cost')}
          title={copy.costCap.label}
          description="Blank or 0: no cap. An unknown price also stops the run."
          width="number"
          control={<UsdInput id={`${uid}-cost`} label={copy.costCap.label} describedBy={`${desc('cost')} ${leadId}`} testId="limit-run-input" value={project.maxBudgetUsd} onCommit={(v) => patch({ maxBudgetUsd: v })} />}
        />
        {(
          [
            ['maxDailyUsd', 'One day', 'day'],
            ['maxMonthlyUsd', 'One month', 'month']
          ] as const
        ).map(([key, title, word]) => (
          <SettingRow
            key={key}
            id={row(key)}
            title={title}
            description={`${spentText(spend?.[word], spendFailed)} ${reachedText(spend?.[word], project[key], word, mode)}`.trim()}
            width="number"
            control={
              <UsdInput
                id={`${uid}-${key}`}
                label={`Spending limit for ${title.toLowerCase()}`}
                describedBy={`${desc(key)} ${leadId}`}
                testId={`limit-${word}-input`}
                value={project[key]}
                onCommit={(v) => patch({ [key]: v })}
              />
            }
          />
        ))}
        <SettingRow
          id={row('reached')}
          title="When a limit is reached"
          description="A paused run waits until the period resets or you raise the limit."
          width="select"
          control={
            <SegmentedControl
              label="When a limit is reached"
              value={project.onSpendLimit ?? 'pause'}
              options={[
                { value: 'pause', label: 'Pause and ask me' },
                { value: 'stop', label: 'Stop the run' }
              ]}
              onChange={(onSpendLimit) => patch({ onSpendLimit })}
            />
          }
        />
        {!WARN_ME_AT_IN_APP_SETTINGS && <SpendWarnRow />}
        <details className="setting-row-more settings-learn-more" data-testid="limits-learn-more">
          <summary>Learn more</summary>
          <p id={leadId} className="setting-row-more-body">
            {LIMITS_LEAD}
          </p>
        </details>
      </SettingsRowsCard>

      {!metered && (
        <SettingsRowsCard id="settings-section-plan-guard" title="Plan guard" testId="plan-guard-section">
          <SettingRow
            id={row('guard')}
            title={copy.planGuard.label}
            description="Uses the everyday tier past 80% of the weekly window."
            width="select"
            control={
              <Select
                label={copy.planGuard.label}
                describedBy={desc('guard')}
                value={planGuardOf(project)}
                options={PLAN_GUARD_OPTIONS}
                onChange={(v) => {
                  // Automatic clears both the field and its legacy mirror (reconcileNearLimitProject keeps them unset).
                  const value = v === 'on' ? true : v === 'off' ? false : undefined
                  patch({ preferEverydayNearLimit: value, preferSonnetNearLimit: value })
                }}
              />
            }
          />
          <SettingRow
            id={row('share')}
            title={copy.windowShare.label}
            description={copy.windowShare.description}
            width="number"
            control={
              <Input
                id={`${uid}-share`}
                aria-label={copy.windowShare.label}
                aria-describedby={desc('share')}
                type="number"
                min={1}
                max={100}
                placeholder="Off"
                value={project.maxWindowShare ?? ''}
                onChange={(e) => {
                  const v = Number(e)
                  patch({ maxWindowShare: e && Number.isFinite(v) && v > 0 ? Math.min(100, v) : undefined })
                }}
              />
            }
          />
          {metering === 'subscription' && (
            <p className="settings-block-hint" data-testid="plan-guard-line">
              {planGuardLine(planGuardOf(project), project.maxWindowShare)}
            </p>
          )}
        </SettingsRowsCard>
      )}

      {WARN_ME_AT_IN_APP_SETTINGS && (
      <p className="settings-pane-foot" data-testid="spend-warn-link-line">
        “Warn me at” applies to every project, so it lives in app settings.{' '}
        <Button
          variant="link"
          size="sm"
          testId="spend-warn-link"
          onClick={() => {
            requestAppSettingsSection(APP_SPENDING_SECTION)
            setView('appSettings')
          }}
        >
          App settings
        </Button>
      </p>
      )}
    </>
  )
}
