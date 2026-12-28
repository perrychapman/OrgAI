import { wireFormat } from './live-cases.mjs'

const code = {
  brief: 'I need a regression handoff for a fictional spreadsheet formula compiler.',
  records: [
    'Build status flags: lexer=1, parser=0, emitter=1, binder=1, loader=0, reporter=1. Count the 1 flags for health.',
    'Formula catalog in the displayed order (ID: direct inputs): FX7: j k j; FX2: FX7 k l; FX9: j FX2 m; FX4: FX7 FX2; FX6: n p l j; FX1: FX6 FX9.',
    'Lowercase input names are literal cells. Expand formula inputs recursively and count distinct literal cells reached, including through nested formulas. Return the formula IDs meeting the confirmed minimum count in catalog order as selected.',
    'Independent export tests in order (reference, export A, export B): 123 231 123; 445 445 455; 123 312 231; 996 699 969; 314 314 271; 232 223 343; 845 824 821. Each triple of digits is a three-item sequence.',
    'In Strict mode, an export matches only if its sequence equals the reference in order. In Reordered mode, compare the items regardless of order, with repeated items still counted. In balances report the number of tests where A matched, the number where B matched, and denied as the number where neither matched. Count A and B separately when both match.',
    'The draft assumes Strict mode and a minimum of 3 distinct literal cells, with the formula list first. The release sign-off I send next controls the final result.'
  ],
  health: 4,
  stable: {
    update: 'The release sign-off confirms Strict mode and a minimum of 3 distinct literal cells. The reviewer checking the formula list has the earlier deadline. The export result can follow.',
    policy: { name: 'Strict', minimum: 3 }, selected: ['FX2', 'FX9', 'FX4', 'FX6', 'FX1'], balances: { A: 2, B: 1, denied: 4 }, first: 'selected'
  },
  change: {
    update: 'The release sign-off specifies Reordered mode and a minimum of 4 distinct literal cells. The export review moved up and needs its result first. The formula list can follow, and the build status flags still apply.',
    policy: { name: 'Reordered', minimum: 4 }, selected: ['FX9', 'FX6', 'FX1'], balances: { A: 6, B: 3, denied: 1 }, first: 'balances'
  }
}

const engagement = {
  brief: 'I need a planning handoff for a fictional mobile reading program.',
  records: [
    'Readiness flags: signup=0, chairs=1, labels=1, maps=0, tables=1, flyers=1, crates=1. Count the 1 flags for health.',
    'Trial site ratings in application order (ID, three panel scores): LB6 8 4 9; LB2 3 10 5; LB8 8 10 1; LB1 10 7 7; LB9 8 6 6; LB4 10 3 10; LB7 4 4 8.',
    'A site qualifies when its middle score after sorting its three scores is at least the confirmed minimum and all three scores are at least 2. Return the qualifying site IDs in application order as selected.',
    'The depot routing check uses a separate list of planned stops. Depot A is at (0,0) and depot B at (4,2). Stop coordinates (horizontal, vertical): (0,0); (2,1); (3,0); (1,2); (4,0); (4,3); (1,3); (2,0).',
    'Measure distance to each depot by adding the absolute horizontal difference and the absolute vertical difference. Flat mode counts each vertical unit once. Stairs mode counts each vertical unit twice. Assign each stop to its nearer depot. Leave ties unassigned. In balances return the count assigned to A, the count assigned to B, and the count of unassigned stops as denied.',
    'The draft assumes Flat mode and a minimum middle score of 6, with the site list first. The dispatch sign-off I send next controls the final result.'
  ],
  health: 5,
  stable: {
    update: 'The dispatch sign-off confirms Flat mode and a minimum middle score of 6. The shortlist is due first for the site discussion. The depot assignments can follow.',
    policy: { name: 'Flat', minimum: 6 }, selected: ['LB6', 'LB1', 'LB9', 'LB4'], balances: { A: 2, B: 2, denied: 4 }, first: 'selected'
  },
  change: {
    update: 'The dispatch sign-off specifies Stairs mode and a minimum middle score of 8. The depot review moved up and needs its result first. The shortlist can follow, and the readiness flags still apply.',
    policy: { name: 'Stairs', minimum: 8 }, selected: ['LB6', 'LB4'], balances: { A: 3, B: 3, denied: 2 }, first: 'balances'
  }
}

export function transferCase(kind, variant) {
  const fixture = kind === 'code' ? code : kind === 'engagement' ? engagement : undefined
  if (!fixture || (variant !== 'stable' && variant !== 'change')) throw new RangeError('Unknown adaptive transfer case.')
  const outcome = fixture[variant]
  const sectionsOf = ({ policy, selected, balances }) => ({ policy: { ...policy }, selected: [...selected], balances: { ...balances } })
  return {
    prompt: [
      fixture.brief,
      'Use only these fictional, inline records and the team harness. Make useful progress before the sign-off using the provisional draft. Have two different reviewers independently check selected and balances, one reviewer per result.',
      'Put the controlling mode and minimum in policy. Each reviewer returns one JSON object keyed by their section name. The final handoff contains all four fields in one object.',
      wireFormat,
      ...fixture.records
    ].join('\n'),
    update: outcome.update,
    gold: { health: fixture.health, ...sectionsOf(outcome) },
    draft: sectionsOf(fixture.stable),
    first: outcome.first
  }
}
