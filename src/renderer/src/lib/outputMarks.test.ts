import { describe, expect, it } from 'vitest'
import type { OutputKind, OutputNote, OutputNoteAnchor, OutputReviseOptions } from '@shared/types'
import {
  HELD_SENTENCE,
  LIST_MAX,
  LIST_MIN,
  NONE_SENTENCE,
  PREVIEW_FLOOR,
  PREVIEW_FLOOR_DRAFT,
  SENT_TO_TEAM_WITH_DRAFT,
  askMarkCount,
  listRoom,
  REASON_DRAW_CELLS,
  REASON_DRAW_TEXT,
  REASON_LOADING,
  REASON_SHAPES,
  activeTool,
  askPlan,
  askTeamLabel,
  inkDescription,
  isTextualAnchor,
  loadingTools,
  marksStatusLine,
  marksSummaryLine,
  refusalView,
  strokeCountLine,
  toolAnnouncement,
  toolChangeNeedsGuard,
  toolState,
  toolsFor
} from './outputMarks'

const ids = (kind: OutputKind): string[] => (toolsFor(kind) ?? []).filter((t) => t.enabled).map((t) => t.id)

describe('toolsFor (the 4.2 table)', () => {
  it('shows drawing tools for PDF and hides the strip for unviewable files', () => {
    expect(toolsFor('pdf')?.filter((tool) => tool.enabled).map((tool) => tool.id)).toEqual(['select', 'highlight', 'draw', 'erase', 'box', 'circle'])
    expect(toolsFor('other')).toBeNull()
  })

  it('lists the six tools in strip order', () => {
    expect(toolsFor('markdown')?.map((t) => t.id)).toEqual(['select', 'highlight', 'draw', 'erase', 'box', 'circle'])
    expect(toolsFor('markdown')?.map((t) => t.label)).toEqual(['Select', 'Highlight', 'Draw', 'Erase', 'Box', 'Circle'])
  })

  it('text kinds and docx: Select and Highlight only, with the text reasons', () => {
    for (const kind of ['markdown', 'text', 'json', 'docx'] as OutputKind[]) {
      expect(ids(kind)).toEqual(['select', 'highlight'])
      const t = toolsFor(kind)!
      expect(t.find((x) => x.id === 'draw')?.reason).toBe(REASON_DRAW_TEXT)
      expect(t.find((x) => x.id === 'erase')?.reason).toBe(REASON_DRAW_TEXT)
      expect(t.find((x) => x.id === 'box')?.reason).toBe(REASON_SHAPES)
      expect(t.find((x) => x.id === 'circle')?.reason).toBe(REASON_SHAPES)
      expect(t.find((x) => x.id === 'select')?.reason).toBeNull()
    }
  })

  it('sheets: the cells wording for Draw and Erase', () => {
    for (const kind of ['csv', 'xlsx'] as OutputKind[]) {
      expect(ids(kind)).toEqual(['select', 'highlight'])
      const t = toolsFor(kind)!
      expect(t.find((x) => x.id === 'draw')?.reason).toBe(REASON_DRAW_CELLS)
      expect(t.find((x) => x.id === 'erase')?.reason).toBe(REASON_DRAW_CELLS)
      expect(t.find((x) => x.id === 'box')?.reason).toBe(REASON_SHAPES)
    }
    expect(REASON_DRAW_CELLS).toBe('Drawing works on slides, images, diagrams and SVG. Select cells to highlight them.')
  })

  it('drawing kinds enable every tool', () => {
    for (const kind of ['pptx', 'image', 'svg', 'mermaid'] as OutputKind[]) {
      expect(ids(kind)).toEqual(['select', 'highlight', 'draw', 'erase', 'box', 'circle'])
      expect(toolsFor(kind)!.every((t) => t.reason === null)).toBe(true)
    }
  })

  it('every tool has a tooltip', () => {
    const tips = Object.fromEntries(toolsFor('image')!.map((t) => [t.id, t.tooltip]))
    expect(tips).toEqual({
      select: 'Select (default)',
      highlight: 'Highlight text, cells or an area',
      draw: 'Draw with a pen',
      erase: 'Erase a drawn stroke you have not kept',
      box: 'Mark a box',
      circle: 'Mark a circle'
    })
  })

  it('loadingTools turns everything off with the loading reason', () => {
    const t = loadingTools('image')!
    expect(t.every((x) => !x.enabled && x.reason === REASON_LOADING)).toBe(true)
    expect(REASON_LOADING).toBe('Loading the file.')
    expect(loadingTools('other')).toBeNull()
  })
})

describe('toolState and activeTool', () => {
  it('maps each tool onto regionTool and markMode', () => {
    expect(toolState('select', 'markdown')).toEqual({ regionTool: 'off', markMode: 'select' })
    expect(toolState('highlight', 'markdown')).toEqual({ regionTool: 'off', markMode: 'highlight' })
    expect(toolState('highlight', 'xlsx')).toEqual({ regionTool: 'off', markMode: 'highlight' })
    expect(toolState('highlight', 'image')).toEqual({ regionTool: 'highlighter', markMode: 'select' })
    expect(toolState('draw', 'pptx')).toEqual({ regionTool: 'pen', markMode: 'select' })
    expect(toolState('erase', 'svg')).toEqual({ regionTool: 'erase', markMode: 'select' })
    expect(toolState('box', 'mermaid')).toEqual({ regionTool: 'box', markMode: 'select' })
    expect(toolState('circle', 'image')).toEqual({ regionTool: 'ellipse', markMode: 'select' })
  })

  it('round-trips: exactly the chosen tool is active', () => {
    const kinds: OutputKind[] = ['markdown', 'docx', 'csv', 'pptx', 'image', 'svg', 'mermaid']
    for (const kind of kinds) {
      for (const t of toolsFor(kind)!.filter((x) => x.enabled)) {
        const s = toolState(t.id, kind)
        expect(activeTool(kind, s.regionTool, s.markMode)).toBe(t.id)
      }
    }
  })

  it('text kinds ignore a stale region tool', () => {
    expect(activeTool('markdown', 'box', 'select')).toBe('select')
    expect(activeTool('markdown', 'off', 'highlight')).toBe('highlight')
  })
})

describe('toolAnnouncement', () => {
  it('uses the 6.2 sentences', () => {
    expect(toolAnnouncement('select', 'image')).toBe('Select on.')
    expect(toolAnnouncement('highlight', 'markdown')).toBe('Highlight on. Select text, then Enter to mark it.')
    expect(toolAnnouncement('highlight', 'xlsx')).toBe('Highlight on. Select cells, then Enter to mark them.')
    expect(toolAnnouncement('draw', 'image')).toBe('Draw on. Drag on the drawing, or press Enter to place an area.')
    expect(toolAnnouncement('erase', 'image')).toBe('Erase on. Drag across a stroke you have not kept.')
  })
})

describe('toolChangeNeedsGuard', () => {
  const ink = (tool: 'pen' | 'highlighter'): OutputNoteAnchor => ({ type: 'ink', tool, strokes: [[[0.1, 0.1], [0.2, 0.2]]] })
  const region: OutputNoteAnchor = { type: 'region', shape: 'box', x: 0.1, y: 0.1, w: 0.2, h: 0.2 }
  it('never without a draft', () => {
    expect(toolChangeNeedsGuard(null, 'pen', 'box')).toBe(false)
  })
  it('erase and the same ink tool keep an ink draft', () => {
    expect(toolChangeNeedsGuard(ink('pen'), 'pen', 'erase')).toBe(false)
    expect(toolChangeNeedsGuard(ink('pen'), 'erase', 'pen')).toBe(false)
    expect(toolChangeNeedsGuard(ink('pen'), 'pen', 'pen')).toBe(false)
  })
  it('another tool would drop an ink draft', () => {
    expect(toolChangeNeedsGuard(ink('pen'), 'pen', 'highlighter')).toBe(true)
    expect(toolChangeNeedsGuard(ink('pen'), 'pen', 'box')).toBe(true)
    expect(toolChangeNeedsGuard(ink('highlighter'), 'highlighter', 'off')).toBe(true)
  })
  it('a region draft is replaced by any other tool but not by erase', () => {
    expect(toolChangeNeedsGuard(region, 'box', 'ellipse')).toBe(true)
    expect(toolChangeNeedsGuard(region, 'box', 'off')).toBe(true)
    expect(toolChangeNeedsGuard(region, 'box', 'pen')).toBe(true)
    expect(toolChangeNeedsGuard(region, 'box', 'erase')).toBe(false)
    expect(toolChangeNeedsGuard(region, 'box', 'box')).toBe(false)
  })
  it('a highlighted selection survives', () => {
    expect(toolChangeNeedsGuard({ type: 'text', start: 0, end: 4, quote: 'abcd' }, 'off', 'off')).toBe(false)
    expect(toolChangeNeedsGuard({ type: 'cells', sheet: '', r1: 0, c1: 0, r2: 0, c2: 0 }, 'off', 'off')).toBe(false)
  })
})

describe('mark card helpers', () => {
  it('textual anchors', () => {
    expect(isTextualAnchor({ type: 'text', start: 0, end: 1, quote: 'a' })).toBe(true)
    expect(isTextualAnchor({ type: 'block', index: 0, start: 0, end: 1, quote: 'a' })).toBe(true)
    expect(isTextualAnchor({ type: 'cells', sheet: '', r1: 0, c1: 0, r2: 0, c2: 0 })).toBe(true)
    expect(isTextualAnchor({ type: 'region', shape: 'box', x: 0, y: 0, w: 1, h: 1 })).toBe(false)
    expect(isTextualAnchor({ type: 'whole' })).toBe(false)
  })

  it('the stroke counter appears only after 24 strokes', () => {
    const strokes = (n: number): [number, number][][] => Array.from({ length: n }, () => [[0.1, 0.1], [0.2, 0.2]])
    expect(strokeCountLine({ type: 'ink', tool: 'pen', strokes: strokes(23) })).toBeNull()
    expect(strokeCountLine({ type: 'ink', tool: 'pen', strokes: strokes(24) })).toBe('24 of 32 strokes')
    expect(strokeCountLine({ type: 'ink', tool: 'pen', strokes: strokes(26) })).toBe('26 of 32 strokes')
    expect(strokeCountLine({ type: 'whole' })).toBeNull()
  })

  it('inkDescription is the ink words', () => {
    expect(inkDescription({ slide: 2, tool: 'pen', strokes: [[[0.8, 0.1], [0.9, 0.2]]] })).toBe('Slide 2, pen drawing at top right')
    expect(inkDescription({ tool: 'highlighter', strokes: [[[0.45, 0.45], [0.55, 0.55]]] })).toBe('Highlight in the middle')
  })
})

describe('marksStatusLine and askTeamLabel', () => {
  it('words the count', () => {
    expect(marksStatusLine(0)).toBe('No marks yet. Choose a tool, then mark the file.')
    expect(marksStatusLine(1)).toBe('1 mark ready to send.')
    expect(marksStatusLine(3)).toBe('3 marks ready to send.')
  })
  it('names the button with the count', () => {
    expect(askTeamLabel(0)).toBe('Ask the team')
    expect(askTeamLabel(1)).toBe('Ask the team about 1 mark')
    expect(askTeamLabel(3)).toBe('Ask the team about 3 marks')
  })
})

describe('marksSummaryLine', () => {
  it('says what is ready, what was sent, or that there is nothing', () => {
    expect(marksSummaryLine(2, 1)).toBe('2 marks ready to send.')
    expect(marksSummaryLine(0, 1)).toBe('1 mark sent to the team.')
    expect(marksSummaryLine(0, 3)).toBe('3 marks sent to the team.')
    expect(marksSummaryLine(0, 0)).toBe('No marks yet. Choose a tool, then mark the file.')
  })
})

describe('askPlan', () => {
  const note = (id: string, status: OutputNote['status'] = 'open'): OutputNote => ({ id, outputId: 'o', version: 1, anchor: { type: 'whole' }, text: '', status, createdAt: 1 })
  const opts = (runs: OutputReviseOptions['runs'], newRunAllowed = false): OutputReviseOptions => ({ runs, newRunAllowed })
  const live = { runId: 'r1', label: 'R1', state: 'live' as const, madeCurrent: true }

  it('nothing to send without open notes', () => {
    expect(askPlan([], opts([live]), 'r1').kind).toBe('empty')
    expect(askPlan([note('a', 'sent'), note('b', 'resolved')], opts([live]), 'r1').kind).toBe('empty')
  })

  it('sends straight to the run in view when it is live', () => {
    expect(askPlan([note('a'), note('b', 'sent'), note('c')], opts([live]), 'r1')).toEqual({ kind: 'direct', runId: 'r1', noteIds: ['a', 'c'] })
  })

  it('sends straight to a continuable run in view', () => {
    expect(askPlan([note('a')], opts([{ ...live, state: 'continuable' }]), 'r1')).toEqual({ kind: 'direct', runId: 'r1', noteIds: ['a'] })
  })

  it('refuses a held run in view without sending', () => {
    const plan = askPlan([note('a')], opts([{ ...live, state: 'held' }], true), 'r1')
    expect(plan).toEqual({ kind: 'held', sentence: `${HELD_SENTENCE} Your marks are kept.` })
    expect(HELD_SENTENCE).toBe('The team is waiting for your answer to a question first.')
  })

  it('opens the dialog when the run in view is not offered but another target is', () => {
    expect(askPlan([note('a')], opts([{ ...live, runId: 'r2' }]), 'r1')).toEqual({ kind: 'dialog', noteIds: ['a'] })
    expect(askPlan([note('a')], opts([], true), 'r1')).toEqual({ kind: 'dialog', noteIds: ['a'] })
  })

  it('says so when nothing can take it', () => {
    expect(askPlan([note('a')], opts([], false), 'r1')).toEqual({ kind: 'none', sentence: 'No run can take this right now.' })
    expect(NONE_SENTENCE).toBe('No run can take this right now.')
  })
})

describe('refusalView', () => {
  it('keeps main\'s sentence verbatim and adds the marks line', () => {
    expect(refusalView('OrgAI is quitting.')).toEqual({ text: 'OrgAI is quitting. Your marks are kept.', goto: false })
  })
  it('adds a full stop when main left it off', () => {
    expect(refusalView('That run is not available').text).toBe('That run is not available. Your marks are kept.')
  })
  it('usage limit wording', () => {
    const v = refusalView('R2 is paused until its usage limit resets.')
    expect(v.text).toBe('R2 is paused until its usage limit resets. Your marks are kept. You can send them when the limit lifts.')
    expect(v.goto).toBe(false)
  })
  it('a run held on a card offers the question', () => {
    expect(refusalView('R2 is held waiting for you. Answer its card first.').goto).toBe(true)
  })
})

describe('askMarkCount (Ask the team keeps an open draft and sends it too)', () => {
  it('counts the kept open marks plus the draft', () => {
    expect(askMarkCount(2, false)).toBe(2)
    expect(askMarkCount(2, true)).toBe(3)
    expect(askMarkCount(0, true)).toBe(1)
    expect(askMarkCount(0, false)).toBe(0)
    expect(askMarkCount(-1, false)).toBe(0)
  })
  it('the sentence says the draft went too', () => {
    expect(SENT_TO_TEAM_WITH_DRAFT).toMatch(/^Sent to the team, with the mark you had not kept yet\./)
  })
})

describe('listRoom (the Marks list gives way after the preview keeps its floor)', () => {
  const base = { chrome: 168, other: 120, floor: 160, gap: 8 }
  it('takes what is left, between one row and the cap', () => {
    expect(listRoom({ ...base, scroller: 700 }).max).toBe(LIST_MAX)
    expect(listRoom({ ...base, scroller: 504, other: 100 })).toEqual({ max: 68, none: false })
  })
  it('is never shorter than one row while shown', () => {
    expect(listRoom({ ...base, scroller: 318 })).toEqual({ max: LIST_MIN, none: false })
  })
  it('says there is no room in a pane squeezed to its floor', () => {
    expect(listRoom({ ...base, scroller: 122, other: 114 }).none).toBe(true)
    expect(listRoom({ ...base, scroller: 318 }).none).toBe(false)
  })
  it('a mark card raises the preview floor', () => {
    expect(PREVIEW_FLOOR_DRAFT).toBeGreaterThan(PREVIEW_FLOOR)
  })
})
