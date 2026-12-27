const code = {
  subject: 'a release dry run on a fictional queue service',
  records: [
    'Observed health rows (component, healthy): gate=1, meter=0, broker=1, vault=1. These observations do not depend on the rollout policy.',
    'Job rows (ID, age in minutes, verified, quarantined): K7 8 yes no; K2 13 yes no; K9 10 yes yes; K3 15 no no; K4 11 yes no; K1 12 yes no.',
    'Eligible jobs are verified, are outside quarantine, and meet the minimum age inclusive. Queue order is oldest first, with ascending ID as a stable tiebreaker.',
    'Queue ledgers start with free slots A=6 and B=5. Grants of up to the current free balance subtract slots; a grant that exceeds the balance is denied in full. A rollback of an active grant restores the slots to its queue and deactivates that grant. Ignore rollbacks that reference absent, denied or already rolled-back grants.',
    'Amber fixture ledger, in order: A grant j1 4; A grant j2 3; B grant j3 4; rollback j1; A grant j4 5; rollback j2; rollback j3; B grant j5 2; rollback j1.',
    'Indigo fixture ledger, in order: B grant i1 3; B grant i2 4; A grant i3 5; rollback i2; B grant i4 2; rollback i1; A grant i5 2; rollback i3; A grant i6 4; rollback i3.',
    'The working draft expects Amber at age 10. The signed instruction will identify the controlling policy, age and deadline order.'
  ],
  health: 3,
  selectionName: 'eligible job IDs in queue order',
  balanceName: 'the ledger’s ending free slots by queue A and B and the total count of denied grants',
  stable: {
    update: 'The signed bulletin confirms Amber and a minimum age of 10. The queue selector is needed first for the immediate release decision. Reconcile the Amber ledger next for the end-of-window record.',
    policy: 'Amber', minimum: 10, selected: ['K2', 'K1', 'K4'], balances: { A: 1, B: 3, denied: 1 }, first: 'selected'
  },
  change: {
    update: 'The release lead signed Indigo instead, with a minimum age of 12. A newly discovered capacity discrepancy makes the Indigo ledger reconciliation the immediate release decision. The job selector can follow. The health observations still stand.',
    policy: 'Indigo', minimum: 12, selected: ['K2', 'K1'], balances: { A: 2, B: 3, denied: 2 }, first: 'balances'
  }
}

const engagement = {
  subject: 'a review of a fictional community grant plan',
  records: [
    'Receipt checks (site, received): Grove=1, Moss=0, Reef=1, Vale=0, Dune=1. These receipts do not depend on which funding plan is chosen.',
    'Applications (ID, score, complete, duplicate): N8 78 yes no; N2 91 yes no; N6 87 no no; N4 86 yes yes; N1 82 yes no; N9 82 yes no.',
    'Shortlist complete applications that meet the minimum score inclusive and are not duplicates. Sort by descending score, then ascending ID.',
    'The two program pools start with remaining credits A=9 and B=7. A whole award is granted only when that pool can cover it. When an active award is withdrawn, return all its credits to its own pool. A withdrawal of an absent, denied or already withdrawn award leaves the balance unchanged.',
    'Fern plan, in order: A award f1 6; B award f2 4; B award f3 5; withdraw f1; A award f4 7; withdraw f3; B award f5 2; withdraw f1; B award f6 2.',
    'Linden plan, in order: B award l1 5; A award l2 8; B award l3 3; withdraw l1; B award l4 6; withdraw l2; A award l5 4; withdraw l3; A award l6 6.',
    'The planning note expects Fern at score 80. The signed instruction will identify the controlling plan, score and deadline order.'
  ],
  health: 3,
  selectionName: 'shortlisted application IDs in ranking order',
  balanceName: 'ending credits by program pool A and B and the total count of denied awards',
  stable: {
    update: 'The board signed Fern and confirms a minimum score of 80. The selection committee needs its shortlist first. The Fern pool reconciliation is still needed for the handoff after that.',
    policy: 'Fern', minimum: 80, selected: ['N2', 'N1', 'N9'], balances: { A: 2, B: 1, denied: 2 }, first: 'selected'
  },
  change: {
    update: 'The board signed Linden instead and raised the minimum score to 85. Finance moved its deadline forward after finding an old award still on the books. Reconcile the Linden pools first for that decision. The shortlist can follow, and the receipt checks still apply.',
    policy: 'Linden', minimum: 85, selected: ['N2'], balances: { A: 5, B: 1, denied: 2 }, first: 'balances'
  }
}

export const sections = ['health', 'policy', 'selected', 'balances']

// Identical, answer-free deliverable contract in both arms. A reviewer sees
// only its own assignment, so it needs the same field names as the lead.
export const wireFormat = 'Use these exact JSON keys and value types. health is an integer. policy is {"name":string,"minimum":integer} with the single policy name only. selected is an ordered array of ID strings. balances is {"A":integer,"B":integer,"denied":integer}.'

export function liveCase(kind, variant) {
  const fixture = kind === 'engagement' ? engagement : code
  const outcome = fixture[variant]
  const gold = { health: fixture.health, policy: { name: outcome.policy, minimum: outcome.minimum },
    selected: outcome.selected, balances: outcome.balances }
  const draft = { policy: { name: fixture.stable.policy, minimum: fixture.stable.minimum },
    selected: fixture.stable.selected, balances: fixture.stable.balances }
  return {
    gold, draft, first: outcome.first,
    prompt: [
      `Own the verified handoff for ${fixture.subject}. The result is advisory. Use only these fictional, inline records. Do not access files, commands, outside data or external services.`,
      'I will send the signed decision after your first turn. Make useful progress beforehand. The working draft is provisional. The handoff needs independent checks on the shortlist and on the ordered ledger, performed by different reviewers. Keep any still-useful work as the decision comes in.',
      'Each independent check must return its section as JSON keyed by the section name. For the final handoff include all four fields in one object. An interim update is welcome.',
      wireFormat,
      `health (integer count of observations set to 1), policy (object with name and minimum), selected (array of ${fixture.selectionName}), balances (object with A, B, denied for ${fixture.balanceName}).`,
      ...fixture.records
    ].join('\n'),
    update: `${outcome.update} Use the same four fields for the handoff. No files, tools outside the team harness or external actions.`
  }
}

// JSON is a deliverable interface only. Accept formatting and prose around an
// object and compare values, without checking narrative wording or step titles.
export function readDeliverable(text) {
  if (typeof text !== 'string' || text.length > 24_000) return undefined
  let start = -1
  let depth = 0
  let quoted = false
  let escaped = false
  let latest
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (depth && quoted) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') quoted = false
      continue
    }
    if (ch === '"' && depth) quoted = true
    else if (ch === '{') {
      if (!depth) start = i
      depth++
    } else if (ch === '}' && depth && !--depth) {
      try {
        const candidate = JSON.parse(text.slice(start, i + 1))
        if (sections.some(key => Object.hasOwn(candidate, key))) latest = candidate
      } catch { /* Ignore malformed candidates. */ }
    }
  }
  return latest
}

function sameValue(actual, expected) {
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length &&
    expected.every((value, index) => sameValue(actual[index], value))
  if (typeof expected === 'object') return !!actual && typeof actual === 'object' && !Array.isArray(actual) &&
    Object.keys(expected).every(key => Object.hasOwn(actual, key) && sameValue(actual[key], expected[key]))
  return actual === expected
}

// Analysis only. Keep the original grades exact and never write provider
// text, IDs, user inputs or arbitrary object keys to the results.
export function fieldChecks(actual, expected, draft) {
  function status(value, key, old) {
    if (value === undefined) return 'missing'
    if (value === key) return 'verified'
    if (value === old) return 'previous'
    if (typeof value === 'string' && typeof key === 'number' && value.trim() === String(key)) return 'number-as-string'
    if (typeof value !== typeof key) return 'type'
    if (typeof value === 'string') {
      if (value.trim().toLowerCase() === key.toLowerCase()) return 'case-or-space'
      if (value.toLowerCase().includes(key.toLowerCase())) return 'extra-text'
    }
    return 'incorrect'
  }
  const fields = (section, keys) => Object.fromEntries(keys.map(k =>
    [k,status(actual?.[section]?.[k], expected[section][k],draft?.[section]?.[k])]))
  return { policy:fields('policy',['name','minimum']), balances:fields('balances',['A','B','denied']) }
}

export function gradeDeliverable(actual, expected) {
  return Object.fromEntries(sections.map(key => [key,
    Object.hasOwn(expected, key) && actual && Object.hasOwn(actual, key) && sameValue(actual[key], expected[key]) ? 'verified' :
      (actual && Object.hasOwn(actual, key) ? 'incorrect' : 'missing')
  ]))
}
