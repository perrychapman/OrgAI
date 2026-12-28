import { describe, expect, it } from 'vitest'
import { claudeToolSizes, codexToolSizes, measureCase, sumChars, type MeasureSlug } from './toolDefinitionSize'

/**
 * Budget on the harness tool definitions (name + description + input schema as JSON) the default chart sends with
 * every model request (docs/design/orchestration-efficiency.md 4.6). Same builders and fixture as
 * scripts/measure-prompt-size.mjs, which prints the per-tool breakdown.
 *
 * Phase 0 (fd6a420d) -> after the tool-definition diet:
 *   team root          Claude 28,718 -> 16,699   Codex 31,298 -> 18,581
 *   writing report     Claude 10,119 ->  5,981   Codex 10,980 ->  6,484
 *   single assistant   Claude 15,420 ->  9,197   Codex 16,335 ->  9,754
 * Each bound is about 5% above the figure after the diet. Raising a bound is a deliberate decision: say in the
 * change why the new tool text earns its place on every request, and update the figures here.
 *
 * Plan graph (set_plan / update_plan take after, paths and staff {role, tier enum, effort enum}; orchestration-efficiency
 * 4.2): +1,060 chars on both adapters, because staff is declared in full in three places (set_plan steps, update_plan
 * steps and add) so the model sees the allowed tiers and efforts and every provider's schema conversion keeps them.
 *   team root          Claude 16,699 -> 17,759   Codex 18,581 -> 19,641
 *   single assistant   Claude  9,197 -> 10,257   Codex  9,754 -> 10,814
 *   writing report     unchanged (no plan tools)
 * Bounds rose to the next 50 above the new figure (about 0.3% to 1.5% headroom). The fields earn their place because
 * the ready lines and the ready nudge need them to let the root start independent steps together.
 *
 * spawn_report tier and effort (Codex only; the Claude Agent tool is the SDK's own; orchestration-efficiency 4.3): +247 chars,
 * two enums with a few words each, so the orchestrator can state a pick on the call itself, which wins over its plan step.
 *   team root          Codex 19,641 -> 19,888 (Claude unchanged)
 *   writing report, single assistant: unchanged (no spawn_report)
 * The Codex team-root bound rose to 19,950 (about 0.3% headroom).
 *
 * spawn_report files (Codex only; context pack, split-execution 3.2): +126 chars, one optional string array whose
 * description states the limits, so a lead can hand its report the files it already read and save the report's first
 * round trips (a report's cold start is on the critical path of every split).
 *   team root          Codex 19,888 -> 20,014 (Claude unchanged)
 *   writing report, single assistant: unchanged (no spawn_report)
 * The Codex team-root bound rose to 20,050 (about 0.2% headroom).
 */
/*
 * Lean surface (reports of a code project get no output tools or app_reference; the single assistant has no
 * plan `staff` field; produce_output's description is shorter). Codex keeps
 * list_skills / load_skill even with no skills at start (a skill approved mid-run must be loadable):
 *   team root          Claude 17,759 -> 17,657   Codex 19,888 -> 19,950
 *   writing report     Claude  5,981 ->    442   Codex  6,484 ->    921 (request_permission_rules and the skill tools)
 *   single assistant   Claude 10,257 ->  9,441   Codex 10,814 ->  9,998 (engagement_context kept for the context notes)
 */
/*
 * Schedules (docs/design/schedules.md 4): list_schedules (246 chars) and propose_schedule (2,159 chars, a compact flat
 * schema with five actions, the target, the four timing kinds and the optional run settings) are offered to the root of
 * work and single runs so a project run can schedule itself; reports get neither. +2,405 chars on both adapters:
 *   team root          Claude 17,657 -> 20,066   Codex 19,950 -> 22,367
 *   single assistant   Claude  9,441 -> 11,846   Codex  9,998 -> 12,415
 *   writing report     unchanged
 * Bounds rose to the next 50 above the new figure.
 */
/*
 * To-dos (docs/design/todos.md): todo_list (about 555 chars: one action enum and three optional strings) on the root of
 * work and single runs (and Chat), only where RunManager bound the run's list. It earns its place because the user's
 * casual "put that on my to-do list" must work in any project conversation without a card. +531 / +537 chars:
 *   team root          Claude 20,066 -> 20,597   Codex 22,367 -> 22,904
 *   single assistant   Claude 11,846 -> 12,399   Codex 12,415 -> 12,974
 *   writing report     unchanged (root only)
 * Bounds rose to the next 50 above the new figure.
 */
/*
 * read_document (documentAccess.ts): one tool (453 chars Claude, 459 Codex: a path, a sheet name and five unconstrained
 * numbers, readDocument.ts clamps them) listed for every role, reports included (a role without Read is refused at call
 * time; setup-like runs and build sessions do not list it). It earns its place because the providers' own Read refuses
 * xlsx, docx and pptx, so without it no agent can read the office files a task names.
 *   team root          Claude 20,597 -> 21,050   Codex 22,904 -> 23,363
 *   writing report     Claude    442 ->    895   Codex    921 ->  1,380
 *   single assistant   Claude 12,399 -> 12,852   Codex 12,974 -> 13,433
 * Bounds rose to the next 50 above the new figure.
 */
/*
 * edit_document (documentEdit.ts, outputs/editDocument.ts): one tool of 885 chars (Codex; Claude adds its prefix), a path
 * and a loose operations array whose fields the description names in one line per format (the editors check every
 * field, so the schema stays small). Same audience as the output tools: the root of a code project, every role of an
 * engagement, the single assistant; reports of a code project do not get it. It earns its place because the owner asked
 * that agents read, write and edit Excel, Word and PowerPoint files with no skill installed; without it an agent must
 * rewrite a whole file through produce_output (losing what it cannot express) or write scripts. Reviewer to confirm.
 *   team root          Claude 21,050 -> 21,966   Codex 23,363 -> 24,252
 *   single assistant   Claude 12,852 -> 13,731   Codex 13,433 -> 14,318
 *   writing report     unchanged
 * Bounds rose to the next 50 above the new figure.
 */
/*
 * Formatting-preserving edits, templates and the styles view (documentAccess.ts readTemplateForAgent, documentStyles.ts): +400 chars
 * on both adapters for the root and the single assistant, +100 for a report that only reads:
 *   edit_document   +180 (set_style, copy_format, append_rows plain, replace_text scope, set_paragraph_style, "keeping its formatting")
 *   produce_output  +120 (`template` string and its one-clause description, `layoutName` on a deck slide)
 *   read_document   +100 (`view` enum and one clause)
 *   team root          Claude 21,966 -> 22,366   Codex 24,252 -> 24,652
 *   single assistant   Claude 13,731 -> 14,131   Codex 14,318 -> 14,718
 *   writing report     Claude    895 ->    995   Codex  1,380 ->  1,480 (read_document only)
 * The fields earn their place because an edit that drops a cell's style, and a new file that ignores the user's template,
 * are the two ways an agent's Office output looks wrong next to the user's own files; the ops cannot be guessed. Bounds
 * rose to the next 50 above the new figure; the edit_document bound to 1,100 (it measures 1,059 / 1,065).
 */
const BUDGET: Record<string, { claude: number; codex: number }> = {
  // Root only. close_run and cleanup_worktrees put explicit one-time consent ahead of stopping a peer or
  // deleting a merged report. Measured with measure-prompt-size.mjs at 22,785 / 25,089 total (+641 / +653).
  // #119. The same six typed scheduling fields must be visible at plan
  // creation, revision and append so leads can adapt without extra calls.
  // Measured 23,892 / 26,186. A six-step tool replay (plan, update and
  // specialist definitions, loop guidance, seven receipts) dropped from
  // 1,932 to 1,746 o200k tokens on Claude. Worker and single budgets stand.
  orchestrator: { claude: 23_900, codex: 26_200 },
  implementer: { claude: 1_000, codex: 1_500 },
  single: { claude: 14_150, codex: 14_750 }
}

const CASES: { label: string; slug: MeasureSlug; opts: { isolation: boolean; arch: boolean } }[] = [
  { label: 'team root', slug: 'orchestrator', opts: { isolation: true, arch: true } },
  { label: 'writing report', slug: 'implementer', opts: { isolation: true, arch: true } },
  { label: 'single assistant', slug: 'single', opts: { isolation: false, arch: true } }
]

describe('harness tool definition budget (default chart)', () => {
  for (const c of CASES) {
    it(`${c.label}: Claude and Codex tool definitions stay within budget`, () => {
      const mc = measureCase(c.slug, c.opts)
      const claude = claudeToolSizes(mc)
      const codex = codexToolSizes(mc)
      expect(claude.length).toBeGreaterThan(0)
      expect(codex.length).toBeGreaterThanOrEqual(claude.length)
      expect(sumChars(claude)).toBeLessThanOrEqual(BUDGET[c.slug].claude)
      expect(sumChars(codex)).toBeLessThanOrEqual(BUDGET[c.slug].codex)
    })
  }

  it('measures the tools each agent really gets: only the root and the single assistant save outputs, only the root proposes changes', () => {
    const names = (slug: MeasureSlug, opts = { isolation: true, arch: true }) => codexToolSizes(measureCase(slug, opts)).map((t) => t.name)
    expect(names('orchestrator')).toEqual(expect.arrayContaining(['produce_output', 'propose_mcp_servers', 'propose_org_change', 'spawn_report', 'orgai_update_plan']))
    // A report on a code project saves nothing itself: the orchestrator produces the deliverables.
    for (const tool of ['close_run', 'cleanup_worktrees']) {
      expect(names('orchestrator')).toContain(tool)
      expect(names('implementer')).not.toContain(tool)
      expect(names('single')).not.toContain(tool)
    }
    expect(names('implementer')).not.toContain('produce_output')
    expect(names('implementer')).not.toContain('register_output')
    expect(names('implementer')).not.toContain('read_output')
    expect(names('implementer')).not.toContain('app_reference')
    expect(names('implementer')).not.toContain('propose_mcp_servers')
    expect(names('single', { isolation: false, arch: true })).toContain('set_plan')
    expect(claudeToolSizes(measureCase('implementer', { isolation: true, arch: true })).map((t) => t.name)).not.toContain('mcp__orgai__produce_output')
    // The single assistant works alone, so it keeps the outputs tools and engagement_context (the context notes), but not the plan staff field.
    const single = names('single', { isolation: false, arch: true })
    expect(single).toContain('produce_output')
    expect(single).toContain('engagement_context')
  })

  it('edit_document stays small and reaches only the root of a code project and the single assistant', () => {
    const one = (slug: MeasureSlug, opts = { isolation: true, arch: true }) => codexToolSizes(measureCase(slug, opts)).find((t) => t.name === 'edit_document')
    expect(one('orchestrator')?.chars).toBeLessThanOrEqual(1_100)
    expect(one('single', { isolation: false, arch: true })?.chars).toBeLessThanOrEqual(1_100)
    expect(claudeToolSizes(measureCase('orchestrator', { isolation: true, arch: true })).find((t) => t.name === 'mcp__orgai__edit_document')?.chars).toBeLessThanOrEqual(1_100)
    expect(one('implementer')).toBeUndefined()
  })

  it('todo_list stays small and reaches only the root', () => {
    const one = (slug: MeasureSlug, opts = { isolation: true, arch: true }) => codexToolSizes(measureCase(slug, opts)).find((t) => t.name === 'todo_list')
    expect(one('orchestrator')?.chars).toBeLessThanOrEqual(600)
    expect(one('single', { isolation: false, arch: true })?.chars).toBeLessThanOrEqual(600)
    expect(claudeToolSizes(measureCase('orchestrator', { isolation: true, arch: true })).find((t) => t.name === 'mcp__orgai__todo_list')?.chars).toBeLessThanOrEqual(600)
    expect(one('implementer')).toBeUndefined()
  })
})
