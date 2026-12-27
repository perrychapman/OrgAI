// Frozen offline holdout: questions and source anchors derived independently of the map.
export const holdoutCases = [
  { id: 'model-key', level: 'simple', question: 'Where is normalizeModelKey defined?', evidence: [
    { file: 'src/main/runtime/pricing.ts', contains: 'export function normalizeModelKey(model: string): string {' },
  ] },
  { id: 'todo-scope', level: 'simple', question: 'Where is the key for a to-do scope constructed?', evidence: [
    { file: 'src/shared/todos.ts', contains: 'export function todoScopeKey(scope: TodoScope): string {' },
  ] },
  { id: 'test-tick', level: 'simple', question: 'Where is the schedule test tick restricted to mock mode?', evidence: [
    { file: 'src/main/schedules/scheduler.ts', contains: "if (env.ORGAI_MOCK !== '1') return undefined" },
    { file: 'src/main/schedules/scheduler.test.ts', contains: "it('the test tick is honoured only with ORGAI_MOCK=1 and within bounds'" },
  ] },
  { id: 'cap-start', level: 'standard', question: 'Which code refuses a new run when a daily or monthly spending limit is reached, and where is that behavior tested?', evidence: [
    { file: 'src/main/runtime/spendGuard.ts', contains: 'const hit = capsReached(spend)[0]' },
    { file: 'src/main/runtime/spendGuard.test.ts', contains: "it('refuses a start at a reached cap with a plain sentence naming the limit; none without a cap or below it'" },
  ] },
  { id: 'path-rule', level: 'standard', question: 'Where are single-leading-slash edit and read permission rules rejected, and what test covers the distinction?', evidence: [
    { file: 'src/main/runtime/permissionRules.ts', contains: 'export function pathRuleRefusal(rule: string): string | null {' },
    { file: 'src/main/runtime/permissionRules.test.ts', contains: "it('refuses a single leading slash on edit and read path rules'" },
  ] },
  { id: 'prompt-fencing', level: 'standard', question: 'Where is the to-do breakdown goal fenced as data, and which test checks a goal containing delimiter-like text?', evidence: [
    { file: 'src/main/todos/breakDown.ts', contains: 'export function buildBreakDownPrompt(goal: string, openTitles: readonly string[]): string {' },
    { file: 'src/main/todos/breakDown.test.ts', contains: "it('fences the goal and the open titles as data and swaps angle brackets'" },
  ] },
  { id: 'scheduled-catchup', level: 'complex', question: 'Trace how a scheduler finds the latest missed slot after a long sleep through its timing calculation, and locate the catch-up test.', evidence: [
    { file: 'src/main/schedules/scheduler.ts', contains: 'const { slot, skippedEarlier } = latestDueSlot(s, s.nextRunAt, now)' },
    { file: 'src/main/schedules/scheduler.ts', contains: 'const next = compileScheduleTiming(s.timing)' },
    { file: 'src/shared/schedule.ts', contains: 'export function compileScheduleTiming(timing: ScheduleTiming):' },
    { file: 'src/main/schedules/scheduler.test.ts', contains: "it('after a long sleep starts one catch-up for the latest missed slot, after the boot delay'" },
  ] },
  { id: 'plan-path-impact', level: 'complex', question: 'If path normalization changes, trace its effect on deciding which plan steps can run concurrently, and find a test for equivalent path forms.', evidence: [
    { file: 'src/shared/planGraph.ts', contains: 'const x = normalizePlanPath(a)' },
    { file: 'src/shared/planGraph.ts', contains: 'const hit = firstOverlap(a.paths, b.paths)' },
    { file: 'src/shared/planGraph.ts', contains: 'for (const o of pathOverlaps(plan)) {' },
    { file: 'src/shared/planGraph.ts', contains: 'const views = stepViews(plan)' },
    { file: 'src/shared/planGraph.test.ts', contains: "it('normalises ./a, a/, backslashes and . before comparing'" },
  ] },
  { id: 'price-rollup', level: 'complex', question: 'Trace how per-model prices feed an agent usage total, and find the test for the order of price sources.', evidence: [
    { file: 'src/main/runtime/pricing.ts', contains: 'const resolved = resolvePrice(m.model, ctx)' },
    { file: 'src/main/runtime/pricing.ts', contains: 'const roll = rollupCosts(models)' },
    { file: 'src/main/runtime/pricing.test.ts', contains: "it('orders override > proxy > builtin'" },
  ] },
  { id: 'permission-filter', level: 'critical', question: 'If the filter for unsafe saved allow rules changes, trace how it affects the list of rules read from local settings and identify the regression test for hidden or broad rules.', evidence: [
    { file: 'src/main/runtime/permissionRules.ts', contains: "return !hiddenCharProblem('Permission rule', rule) && allowRuleRefusal(rule) === null" },
    { file: 'src/main/runtime/permissionRules.ts', contains: 'return uniqueRules(allowOf(readLocalSettings(target))).filter(readableRule)' },
    { file: 'src/main/runtime/permissionRules.ts', contains: 'return tooBroadRuleRefusal(rule)' },
    { file: 'src/main/runtime/permissionRules.test.ts', contains: "it('drops bare shells, destructive, too-broad and hidden-character rules, keeps safe ones, and leaves them in the file'" },
  ] },
  { id: 'todo-answer-validation', level: 'critical', question: 'Trace how a generated breakdown answer reaches shared title validation, including hidden-character checks, and find the invalid-title regression test.', evidence: [
    { file: 'src/main/todos/service.ts', contains: 'const parsed = parseBreakDown(answer.text, open)' },
    { file: 'src/main/todos/breakDown.ts', contains: 'const r = rec ? cleanTodoText({ title: rec.title }) : null' },
    { file: 'src/shared/todos.ts', contains: 'if (hasHidden(input.title)) return { ok: false' },
    { file: 'src/shared/view/hiddenChars.ts', contains: 'export function hasHidden(s: string | undefined | null): boolean {' },
    { file: 'src/main/todos/breakDown.test.ts', contains: "it('drops invalid titles, duplicates and open-item matches with notes, and caps the count'" },
  ] },
  { id: 'staffing-retry', level: 'critical', question: 'Where does a retry decision bind a plan step and resolve its model staffing, and which test guards against escalating after infrastructure failures?', evidence: [
    { file: 'src/main/runtime/staffingBook.ts', contains: 'const first = staffRequestForSpawn(plan ? { ...plan, steps: eligible } : undefined, slug, new Set(this.steps.keys()), onCall)' },
    { file: 'src/main/runtime/staffingBook.ts', contains: 'let resolved = resolveStaffing({' },
    { file: 'src/main/runtime/staffing.ts', contains: 'export function resolveStaffing(input: ResolveStaffingInput): ResolvedStaffing {' },
    { file: 'src/main/runtime/staffingBook.test.ts', contains: "it('holds tier and effort on a failed infrastructure attempt'" },
  ] },
]
