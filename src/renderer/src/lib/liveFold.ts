/**
 * The run view's fold rule (docs/design/app-design-system/pages/Live.md N4): finished reports go quiet at once (their card
 * style), and only three or more finished under one lead fold into "+ N finished". lib/foldFinished.ts decides what is
 * settled and which ancestor a subtree folds under; this keeps its groups of three or more and puts smaller ones back on the
 * chart. Earlier sessions keep their one group each whatever their size. Pure.
 */
export const FOLD_MIN = 3

export function foldAtLeast<A extends { id: string }>(
  result: { visibleAgents: A[]; groups: Map<string, A[]> },
  isEarlierKey: (key: string) => boolean,
  min = FOLD_MIN
): { visibleAgents: A[]; groups: Map<string, A[]> } {
  const groups = new Map<string, A[]>()
  const back: A[] = []
  for (const [key, members] of result.groups) {
    if (isEarlierKey(key) || members.length >= min) groups.set(key, members)
    else back.push(...members)
  }
  if (back.length === 0) return { visibleAgents: result.visibleAgents, groups }
  return { visibleAgents: [...result.visibleAgents, ...back], groups }
}

/**
 * Leads the user unfolded that can be folded again ("Fold N finished"): each expanded key (not an earlier session) with
 * at least `min` settled reports shown directly under it.
 */
export function refoldable<A extends { id: string; parentId: string | null }>(
  visible: readonly A[],
  expanded: Readonly<Record<string, unknown>>,
  isSettled: (a: A) => boolean,
  isEarlierKey: (key: string) => boolean,
  min = FOLD_MIN
): Map<string, number> {
  const out = new Map<string, number>()
  for (const key of Object.keys(expanded)) {
    if (isEarlierKey(key) || !expanded[key]) continue
    const n = visible.filter((a) => a.parentId === key && isSettled(a)).length
    if (n >= min) out.set(key, n)
  }
  return out
}
