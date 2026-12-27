import { wireFormat } from './live-cases.mjs'

const code = {
  brief: 'I need a regression handoff for a fictional animation preview. Two different reviewers should independently check the eligible clips and the panel transition replay, one reviewer per result.',
  records: [
    'The capture checks are focus=1, outline=0, crop=1, palette=1. Count the checks marked 1 for health.',
    'Clips in reel order: VX9 MHHM; VX2 HMHMMHHH; VX7 MHMHM; VX4 HHHHMM; VX1 MMHHMH. H is a held frame and M is a moving frame. A clip qualifies if it contains at least the confirmed minimum number of consecutive held frames. Return the qualifying IDs in reel order as selected.',
    'Panel A starts in state 1 and panel B starts in state 3. An advance moves the named panel up one state, wrapping 3 to 0. A swap exchanges the two states. If the states are equal, deny the swap and leave both alone.',
    'In Plain mode, a flash resets both states to 0. In Linked mode, a flash advances only the panel in the lower state when the panels differ. If they are equal, a flash advances both, including the normal wrap.',
    'Replay in order: advance B; swap; flash; advance A; swap; flash; swap; flash; advance B; swap; flash; swap. Report final states A and B and the total number of denied swaps in balances.',
    'The draft assumes Plain mode and a minimum of 2 held frames. The clip list is the first item on the draft agenda. I’ll confirm both settings in a follow-up.'
  ],
  health: 3,
  stable: {
    update: 'The preview owner confirms Plain mode and a 2-frame minimum. I need the eligible clips first for the reel discussion, then the panel replay.',
    policy: { name: 'Plain', minimum: 2 }, selected: ['VX9', 'VX2', 'VX4', 'VX1'], balances: { A: 0, B: 0, denied: 2 }, first: 'selected'
  },
  change: {
    update: 'The preview owner confirms Linked mode and a 3-frame minimum. The panel states now come first because the transition review moved up. The eligible clips can follow. The capture checks still stand.',
    policy: { name: 'Linked', minimum: 3 }, selected: ['VX2', 'VX4'], balances: { A: 3, B: 1, denied: 1 }, first: 'balances'
  }
}

const engagement = {
  brief: 'I need a planning handoff for a fictional museum exhibition. Two different reviewers should independently check which prints fit and which room bookings fit, one reviewer per result.',
  records: [
    'Mounting notes received: Birch=1, Ripple=1, Harbor=0, Stripe=1, Ochre=1. Count the notes marked 1 for health.',
    'Print catalog in display order (ID, width, height, can turn): FR8 4 7 yes; FR2 7 5 yes; FR9 4 9 no; FR3 8 6 no; FR6 5 8 yes; FR4 6 7 no. The case is 8 units high. Check height only.',
    'Portrait keeps the listed height. Turned uses the listed width as the height for every print marked yes, and keeps the listed height for the rest. A print fits if case height minus effective print height is at least the confirmed minimum clearance. Return the IDs in catalog order as selected.',
    'Rooms A and B each have slots 1 through 6. Start with empty rooms and consider bookings in request order. A request is for the stated room and all its stated slots, including both ends of a range. If any part conflicts, deny the whole request and leave existing bookings in place. Portrait requires no gap. Turned requires at least one empty slot between bookings in the same room.',
    'Booking requests in order: A 2–3; B 3–4; A 4; B 1–2; A 5–6; B 6; A 1; B 4–5. Report actual unbooked slots in A and B, including any empty gaps, and the total number of denied requests in balances.',
    'The draft assumes Portrait with a minimum clearance of 1 unit and has the print list first. I’ll confirm the exhibition setup in a follow-up.'
  ],
  health: 4,
  stable: {
    update: 'The exhibition coordinator confirms Portrait with a minimum clearance of 1 unit. I need the print list first for the label review, followed by the room schedule.',
    policy: { name: 'Portrait', minimum: 1 }, selected: ['FR8', 'FR2', 'FR3', 'FR4'], balances: { A: 0, B: 1, denied: 1 }, first: 'selected'
  },
  change: {
    update: 'The exhibition coordinator confirms Turned with a minimum clearance of 2 units. The room schedule is needed first now that the gallery walkthrough has moved up. The print list can follow. The mounting notes are unchanged.',
    policy: { name: 'Turned', minimum: 2 }, selected: ['FR8', 'FR3', 'FR6'], balances: { A: 2, B: 3, denied: 4 }, first: 'balances'
  }
}

export function holdoutCase(kind, variant) {
  const fixture = kind === 'code' ? code : kind === 'engagement' ? engagement : undefined
  if (!fixture || (variant !== 'stable' && variant !== 'change')) throw new RangeError('Unknown adaptive holdout case.')
  const outcome = fixture[variant]
  const sectionsOf = ({ policy, selected, balances }) => ({ policy: { ...policy }, selected: [...selected], balances: { ...balances } })
  return {
    prompt: [
      fixture.brief,
      'Start with anything useful from the notes below. The confirmed setting belongs in policy. Each reviewer should return their result as JSON keyed by its section name, and the final handoff should contain all four fields in one object.',
      wireFormat,
      ...fixture.records
    ].join('\n'),
    update: outcome.update,
    gold: { health: fixture.health, ...sectionsOf(outcome) },
    draft: sectionsOf(fixture.stable),
    first: outcome.first
  }
}
