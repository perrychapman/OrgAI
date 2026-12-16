// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { newProject } from '@shared/defaults'
import type { Project } from '@shared/types'
import { SETTINGS_COPY } from '@shared/view/settingsCopy'
import { RunsSection } from './RunsSection'
import { StaffingSettings } from './StaffingSettings'
import { singleFlight } from './singleFlight'

const project = (p: Partial<Project> = {}): Project => ({ ...newProject({ name: 'Demo', path: '/tmp/demo', brief: '' }), ...p })
const noop = (): void => {}

/** aria-checked of the switch with this test id, from static markup. */
function switchState(html: string, testId: string): string | null {
  const tag = html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? ''
  return tag.match(/aria-checked="(true|false)"/)?.[1] ?? null
}

describe('Runs pane', () => {
  it('always shows "Keep going until the plan is complete" with its stored state (unset is on)', () => {
    expect(switchState(renderToStaticMarkup(<RunsSection project={project()} patch={noop} />), 'auto-continue-switch')).toBe('true')
    expect(switchState(renderToStaticMarkup(<RunsSection project={project({ autoContinue: true })} patch={noop} />), 'auto-continue-switch')).toBe('true')
    expect(switchState(renderToStaticMarkup(<RunsSection project={project({ autoContinue: false })} patch={noop} />), 'auto-continue-switch')).toBe('false')
  })

  it('shows the thinking switch with its stored state (unset is off) and the shared copy', () => {
    const off = renderToStaticMarkup(<RunsSection project={project()} patch={noop} />)
    expect(switchState(off, 'show-thinking-switch')).toBe('false')
    const text = off.replace(/&#x27;/g, "'")
    expect(text).toContain(SETTINGS_COPY.showThinking.label)
    expect(text).toContain(SETTINGS_COPY.showThinking.description)
    expect(switchState(renderToStaticMarkup(<RunsSection project={project({ showThinking: true })} patch={noop} />), 'show-thinking-switch')).toBe('true')
    expect(switchState(renderToStaticMarkup(<RunsSection project={project({ showThinking: false })} patch={noop} />), 'show-thinking-switch')).toBe('false')
    // An engagement carries the same row.
    expect(switchState(renderToStaticMarkup(<RunsSection project={project({ kind: 'engagement', showThinking: true })} patch={noop} />), 'show-thinking-switch')).toBe('true')
  })

  it('shows "Most agents in one run" only while a limit is stored, with the stored number', () => {
    const off = renderToStaticMarkup(<RunsSection project={project()} patch={noop} />)
    expect(switchState(off, 'agents-per-run-switch')).toBe('false')
    expect(off).not.toContain('Most agents in one run')
    const on = renderToStaticMarkup(<RunsSection project={project({ maxAgentsPerRun: 37 })} patch={noop} />)
    expect(switchState(on, 'agents-per-run-switch')).toBe('true')
    expect(on).toMatch(/aria-label="Most agents in one run"[^>]*value="37"|value="37"[^>]*aria-label="Most agents in one run"/)
  })

  it('carries the Team assistant section id and select, and the moved run-size and housekeeping rows', () => {
    const html = renderToStaticMarkup(<RunsSection project={project()} patch={noop} />)
    expect(html).toContain('id="settings-section-team-assistant"')
    expect(html).toContain('data-testid="team-assistant-select"')
    for (const label of ['Max subagent depth', 'Max concurrent subagents', 'Limit how many agents one run starts', 'Runs to keep', 'Let runs message each other']) {
      expect(html).toContain(label)
    }
    expect(html).not.toContain('settings-advanced')
  })
})

describe('Run staffing card (Models)', () => {
  it('shows "Ask before using a more capable model" with its stored state, unset as off', () => {
    expect(switchState(renderToStaticMarkup(<StaffingSettings project={project()} patch={noop} />), 'ask-stronger-switch')).toBe('false')
    expect(switchState(renderToStaticMarkup(<StaffingSettings project={project({ askBeforeStrongerModel: true })} patch={noop} />), 'ask-stronger-switch')).toBe('true')
  })
})

describe('singleFlight (Delete branch key-repeat guard)', () => {
  it('refuses a second call while the first is open, then allows the next one', async () => {
    const guard = singleFlight()
    let release: () => void = noop
    let runs = 0
    const first = guard.run(async () => {
      runs++
      await new Promise<void>((r) => (release = r))
      return 'deleted'
    })
    // Held Enter: repeated presses while the confirm is open.
    const repeats = await Promise.all([guard.run(async () => runs++), guard.run(async () => runs++)])
    expect(repeats).toEqual([undefined, undefined])
    expect(guard.busy()).toBe(true)
    release()
    expect(await first).toBe('deleted')
    expect(runs).toBe(1)
    expect(guard.busy()).toBe(false)
    expect(await guard.run(async () => 'again')).toBe('again')
  })

  it('frees the guard after a failure', async () => {
    const guard = singleFlight()
    await expect(guard.run(async () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(guard.busy()).toBe(false)
  })
})
