import type { Practice, ProjectMemory } from '@shared/projectMemory'

/** No extra UI for a routine assignment. Describe the one change the
 * lead made, with no claim of success while the worker is still active. */
export function practiceEvidence(practice: Practice | undefined, accepted = false): string {
  if (!practice?.examples) return ''
  if (practice.reason === 'changed') return accepted ? 'Rechecked changed sources' : 'Sources changed'
  if (practice.reason === 'feedback') return 'Applied previous feedback'
  return 'Reused a prior check'
}

export function memoryReview(rows: readonly ProjectMemory[]): string {
  const accepted = rows.filter(row=>row.result !== 'rejected')
  const revised = accepted.filter(row=>row.result === 'revised').length
  if (!accepted.length) return 'No checks accepted by the lead'
  const label = accepted.length === 1 ? '1 check' : `${accepted.length} checks`
  return `${label} accepted by the lead${revised ? ` · ${revised} revised` : ''}`
}
