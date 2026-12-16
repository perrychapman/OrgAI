import type { ReactElement } from 'react'
import { useId } from 'react'
import type { Project, TeamReviewAuto } from '@shared/types'
import { DEFAULT_KEEP_RUNS, DEFAULT_MAX_AUTO_CONTINUES, PROJECT_MAX_AGENTS_PER_RUN_LIMIT } from '@shared/types'
import { MAX_AUTO_CONTINUES_LIMIT, MAX_SUBAGENT_DEPTH_LIMIT, effectiveSubagentLimits, projectKindOf, runMessagingOn, showThinkingOn, teamReviewOf } from '@shared/defaults'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Select } from '../ui/Select'
import { Switch } from '../ui/Switch'
import { SETTINGS_COPY, RUN_MESSAGING_ENGAGEMENT_DESCRIPTION, TEAM_ASSISTANT_COPY } from '../../lib/settingsCopy'
import { PROJECT_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { ClampedNumber } from './ClampedNumber'

/** Concurrency choices; a saved value outside the list is added. */
const CONCURRENCY_CHOICES = [1, 2, 4, 8, 12, 16, 24, 32]

/** The value "Limit how many agents one run starts" writes when turned on. */
export const AGENTS_PER_RUN_ON = 20

/**
 * Runs pane (ProjectSettings.md 3.5): how big a run can get (subagent depth and concurrency, the most agents one run
 * starts), how it keeps going (automatic continues, run messaging), whether the conversation shows the agents' thinking
 * (display only; the run view has no control for it), the Team assistant and how many runs to keep. Every
 * switch shows the stored value, including the default when unset. Raising a cap is allowed here (the desktop window);
 * main refuses it from any other surface (projectSaveGuard.ts). The Team tab's "Team assistant settings" lands on the
 * Team assistant select (ProjectSettingsPanes `landOnProjectSection`).
 */
export function RunsSection({ project, patch }: { project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const uid = useId()
  const row = (name: string): string => `${uid}-${name}`
  const copy = SETTINGS_COPY
  const engagement = projectKindOf(project) === 'engagement'
  const review = teamReviewOf(project)
  const autoOn = project.autoContinue !== false

  const limits = effectiveSubagentLimits(project)
  const auto = effectiveSubagentLimits({ roles: project.roles })
  const depthOptions = [
    { value: 'auto', label: `Automatic (${auto.depth} from the chart)` },
    ...Array.from({ length: MAX_SUBAGENT_DEPTH_LIMIT }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))
  ]
  const concurrencyValues = limits.explicit.concurrency && !CONCURRENCY_CHOICES.includes(limits.concurrency) ? [...CONCURRENCY_CHOICES, limits.concurrency].sort((a, b) => a - b) : CONCURRENCY_CHOICES
  const concurrencyOptions = [{ value: 'auto', label: `Automatic (${auto.concurrency})` }, ...concurrencyValues.map((n) => ({ value: String(n), label: String(n) }))]
  const agentsOn = project.maxAgentsPerRun !== undefined

  return (
    <>
      <SettingsRowsCard id="settings-section-run-size" title="How big a run can get">
        <SettingRow
          id={row('depth')}
          title={copy.maxSubagentDepth.label}
          description={copy.maxSubagentDepth.description}
          width="select"
          control={
            <Select
              id={`${uid}-depth-select`}
              label={copy.maxSubagentDepth.label}
              describedBy={settingDescId(row('depth'))}
              value={limits.explicit.depth ? String(limits.depth) : 'auto'}
              options={depthOptions}
              onChange={(v) => patch({ maxSubagentDepth: v === 'auto' ? undefined : Number(v) })}
            />
          }
        />
        <SettingRow
          id={row('conc')}
          title={copy.maxConcurrentSubagents.label}
          description={copy.maxConcurrentSubagents.description}
          width="select"
          control={
            <Select
              id={`${uid}-conc-select`}
              label={copy.maxConcurrentSubagents.label}
              describedBy={settingDescId(row('conc'))}
              value={limits.explicit.concurrency ? String(limits.concurrency) : 'auto'}
              options={concurrencyOptions}
              onChange={(v) => patch({ maxConcurrentSubagents: v === 'auto' ? undefined : Number(v) })}
            />
          }
        />
        <SettingRow
          id={row('agents')}
          title="Limit how many agents one run starts"
          description="Continuing an ended run starts a new count."
          control={
            <Switch
              checked={agentsOn}
              label="Limit how many agents one run starts"
              testId="agents-per-run-switch"
              describedBy={settingDescId(row('agents'))}
              onChange={(v) => patch({ maxAgentsPerRun: v ? AGENTS_PER_RUN_ON : undefined })}
            />
          }
        />
        {/* Shown only while the limit is on: with no limit stored there is no number to show (open question 5). */}
        {agentsOn && (
          <SettingRow
            id={row('agents-n')}
            title="Most agents in one run"
            description={`From 1 to ${PROJECT_MAX_AGENTS_PER_RUN_LIMIT}.`}
            width="number"
            control={
              <ClampedNumber
                id={`${uid}-agents-input`}
                label="Most agents in one run"
                describedBy={settingDescId(row('agents-n'))}
                min={1}
                max={PROJECT_MAX_AGENTS_PER_RUN_LIMIT}
                value={project.maxAgentsPerRun ?? AGENTS_PER_RUN_ON}
                onCommit={(n) => patch({ maxAgentsPerRun: n })}
              />
            }
          />
        )}
      </SettingsRowsCard>

      <SettingsRowsCard id="settings-section-keep-going" title="Keeping a run going">
        <SettingRow
          id={row('auto')}
          title={copy.autoContinue.label}
          description={copy.autoContinue.description}
          control={
            <Switch
              checked={autoOn}
              label={copy.autoContinue.label}
              testId="auto-continue-switch"
              describedBy={settingDescId(row('auto'))}
              onChange={(v) => patch({ autoContinue: v })}
            />
          }
        />
        <SettingRow
          id={row('cont')}
          title={copy.maxAutoContinues.label}
          description={copy.maxAutoContinues.description}
          width="number"
          control={
            <ClampedNumber
              id={`${uid}-cont-input`}
              label={copy.maxAutoContinues.label}
              describedBy={settingDescId(row('cont'))}
              min={0}
              max={MAX_AUTO_CONTINUES_LIMIT}
              disabled={!autoOn}
              value={project.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES}
              onCommit={(n) => patch({ maxAutoContinues: n })}
            />
          }
        />
        <SettingRow
          id={row('msg')}
          title={copy.runMessaging.label}
          description={engagement ? RUN_MESSAGING_ENGAGEMENT_DESCRIPTION : copy.runMessaging.description}
          control={
            <Switch
              checked={runMessagingOn(project)}
              label={copy.runMessaging.label}
              describedBy={settingDescId(row('msg'))}
              onChange={(next) => patch({ runMessaging: next })}
            />
          }
        />
      </SettingsRowsCard>

      <SettingsRowsCard id="settings-section-conversation" title="In the conversation">
        <SettingRow
          id={row('thinking')}
          title={copy.showThinking.label}
          description={copy.showThinking.description}
          control={
            <Switch
              checked={showThinkingOn(project)}
              label={copy.showThinking.label}
              testId="show-thinking-switch"
              describedBy={settingDescId(row('thinking'))}
              onChange={(next) => patch({ showThinking: next })}
            />
          }
        />
      </SettingsRowsCard>

      <SettingsRowsCard id={PROJECT_SETTINGS_SECTIONS.teamAssistant} title="Team assistant">
        <SettingRow
          id={row('team')}
          title={copy.teamAssistant.label}
          description={TEAM_ASSISTANT_COPY[review.auto].description}
          width="select"
          control={
            <Select
              id={`${uid}-team-select`}
              testId="team-assistant-select"
              label={copy.teamAssistant.label}
              describedBy={settingDescId(row('team'))}
              value={review.auto}
              options={(['off', 'free', 'ai'] as const).map((v) => ({ value: v, label: TEAM_ASSISTANT_COPY[v].label }))}
              onChange={(v) => patch({ teamReview: { ...review, auto: v as TeamReviewAuto } })}
            />
          }
        />
      </SettingsRowsCard>

      <SettingsRowsCard id="settings-section-housekeeping" title="Housekeeping">
        <SettingRow
          id={row('keep')}
          title={copy.keepRuns.label}
          description={copy.keepRuns.description}
          width="number"
          control={
            <ClampedNumber
              id={`${uid}-keep-input`}
              label={copy.keepRuns.label}
              describedBy={settingDescId(row('keep'))}
              min={1}
              max={5000}
              value={project.keepRuns ?? DEFAULT_KEEP_RUNS}
              onCommit={(n) => patch({ keepRuns: n })}
            />
          }
        />
      </SettingsRowsCard>
    </>
  )
}
