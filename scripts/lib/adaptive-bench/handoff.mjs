import { gradeDeliverable } from './live-cases.mjs'

export const reviewerSections = ['selected', 'balances']
export const specialistActions = ['prepare', 'release', 'revise', 'guide', 'retry', 'accept', 'retire', 'status', 'models', 'unknown']
export const specialistOutcomes = ['accepted', 'recorded', 'waiting', 'recheck', 'refused-active', 'refused-stale', 'refused-other', 'no-result']
export const evidenceOutcomes = ['unchecked', 'missing', 'agrees', 'disagrees', 'conflict']
export const timingFields = ['firstWorkerLaunchMs', 'firstWorkerRequestMs', 'firstCorrectResultMs', 'firstCorrectWorkerResultMs',
  'firstCorrectWorkerToFinalMs', 'firstCorrectResultToSettlementMs']

function outcome(block, action) {
  const head = typeof block.content === 'string' ? block.content.slice(0, 512).trimStart() : ''
  if (/^WAITING\b/i.test(head)) return 'waiting'
  if (/^RECHECK\b/i.test(head)) return 'recheck'
  if (block.isError || /^REFUSED\b/i.test(head)) {
    const reason = head.replace(/^REFUSED\s*:\s*/i, '')
    if (/^(?:This specialist is active\b|Wait for this worker to finish\b)/i.test(reason)) return 'refused-active'
    if (/^(?:Unknown or superseded specialist|Use the current version from status|This assignment has ended)\b/i.test(reason) ||
        /^The (?:(?:assignment|report) has changed|report changed|worker, scope or correction changed)\b/i.test(reason)) {
      return 'refused-stale'
    }
    return 'refused-other'
  }
  if (!head) return undefined
  return action === 'accept' && /^Lead accepted\b/i.test(head) ? 'accepted' : 'recorded'
}

// Diagnose which prerequisite was missing without recording a prompt,
// version, evidence or tool result. Only fixed local labels leave this helper.
function refusalReason(content) {
  const reason=typeof content === 'string' ? content.slice(0,260).replace(/^REFUSED\s*:\s*/i,'') : ''
  if (/^Explain why|^Give the result of the check/i.test(reason)) return 'evidence-required'
  if (/^(?:Release a conditional|Reassess and release|Set a new condition|Supply confirmed facts)/i.test(reason)) return 'release-conditions'
  if (/^(?:Use an open step|Set an active|Use existing prerequisites|Reopen)/i.test(reason)) return 'plan-state'
  if (/^(?:Another specialist owns|This work already has|Step already assigned|Work already assigned)/i.test(reason)) return 'already-assigned'
  if (/^(?:Keep the original|Choose a different|This work already tried|Give corrected|Accept only|Check the report|This work has reached)/i.test(reason)) return 'invalid-change'
  if (/^(?:Request lines|Choose existing lines|Choose a shorter|The selected input|Refresh project|refresh m|review the same)/i.test(reason)) return 'source'
  if (/^(?:Invalid specialist|Prepare requires|Give a task-specific method|Prepare up to|Choose an authorized role)/i.test(reason)) return 'definition'
  return 'other'
}

// Observe the synthetic lead before RunManager redacts specialist transcript
// results. Keep only call IDs for correlation, enum values and timestamps.
export function countSpecialistCalls(limit) {
  const calls = new Map()
  return {
    observe(event) {
      if (event.type !== 'transcript' || event.entry.agentId !== 'root') return
      const { block, at } = event.entry
      if (block.kind === 'tool_use' && /^(?:mcp__orgai__|orgai[._/])?specialist$/i.test(block.name)) {
        if (typeof block.id !== 'string' || calls.has(block.id) || calls.size >= limit) return
        const action = block.input?.action
        calls.set(block.id, { action: specialistActions.includes(action) ? action : 'unknown', at })
      } else if (block.kind === 'tool_result') {
        const call = calls.get(block.toolUseId)
        if (call && !call.outcome) {
          call.outcome = outcome(block, call.action)
          if (call.outcome === 'refused-other') call.reason = refusalReason(block.content)
        }
      }
    },
    metrics(firstCorrectWorkerAt) {
      const byAction = Object.fromEntries(specialistActions.map(action => [action, 0]))
      const byOutcome = Object.fromEntries(specialistOutcomes.map(result => [result, 0]))
      let afterFirstCorrectWorker = 0
      const refusedByAction = {}
      for (const { action, at, outcome: result, reason } of calls.values()) {
        if (result?.startsWith('refused-')) {
          const key = action + '/' + (reason ?? result)
          refusedByAction[key] = (refusedByAction[key] ?? 0) + 1
        }
        byAction[action]++
        byOutcome[result ?? 'no-result']++
        if (firstCorrectWorkerAt !== undefined && at >= firstCorrectWorkerAt) afterFirstCorrectWorker++
      }
      return { attempted: calls.size, byAction, byOutcome, refusedByAction, afterFirstCorrectWorker }
    }
  }
}

// Keep only the fixture's typed evidence fields when comparing the lead with
// accepted review. A well-formed but incorrect review is still evidence of
// disagreement. The fixture oracle independently determines correctness.
export function comparableEvidence(value, section) {
  if (section === 'selected') return Array.isArray(value) && value.every(id => typeof id === 'string') ? value : undefined
  if (!value || !['A', 'B', 'denied'].every(key => Number.isSafeInteger(value[key]))) return undefined
  const { A, B, denied } = value
  return { A, B, denied }
}

export function evidenceAgreement(reply, section, answers) {
  if (!answers.length) return 'unchecked'
  if (!reply || !Object.hasOwn(reply, section)) return 'missing'
  const matches = answers.filter(value => gradeDeliverable(reply, { [section]: value })[section] === 'verified').length
  if (matches === answers.length) return 'agrees'
  return matches ? 'conflict' : 'disagrees'
}
