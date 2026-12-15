// Pure rules for the output pane's mark-up (docs/design/outputs-viewer.md 4, 5.6, 6.2): which tool works on which kind and
// why not, how a tool maps onto the detail's regionTool / markMode, the words for tool changes, and how "Ask the team"
// decides between a direct send, the Revise dialog and a refusal. No DOM, no React, no I/O.
import type { OutputKind, OutputNote, OutputNoteAnchor, OutputReviseOptions } from '@shared/types'
import { OUTPUT_NOTE_INK_STROKES_MAX } from '@shared/types'
import { inkWords, noteStyleOf } from './outputNotes'
import type { MarkMode, RegionTool } from '../components/outputs/outputDetailContext'

/** The words for an ink anchor ("Slide 2, pen drawing at top right", "Highlight in the middle"). */
export const inkDescription = inkWords

// ---------- the tool strip ----------

export type MarkToolId = 'select' | 'highlight' | 'draw' | 'erase' | 'box' | 'circle'

/** Strip order (4.1). */
export const MARK_TOOL_IDS: readonly MarkToolId[] = ['select', 'highlight', 'draw', 'erase', 'box', 'circle']

export interface MarkToolSpec {
  id: MarkToolId
  label: string
  /** The tooltip of an enabled tool. */
  tooltip: string
  enabled: boolean
  /** Why a disabled tool is off (its tooltip and description); null when enabled. */
  reason: string | null
}

const LABELS: Record<MarkToolId, { label: string; tooltip: string }> = {
  select: { label: 'Select', tooltip: 'Select (default)' },
  highlight: { label: 'Highlight', tooltip: 'Highlight text, cells or an area' },
  draw: { label: 'Draw', tooltip: 'Draw with a pen' },
  erase: { label: 'Erase', tooltip: 'Erase a drawn stroke you have not kept' },
  box: { label: 'Box', tooltip: 'Mark a box' },
  circle: { label: 'Circle', tooltip: 'Mark a circle' }
}

export const REASON_DRAW_TEXT = 'Drawing works on slides, images, diagrams and SVG. Select text to highlight it.'
export const REASON_DRAW_CELLS = 'Drawing works on slides, images, diagrams and SVG. Select cells to highlight them.'
export const REASON_SHAPES = 'Boxes and circles work on slides, images, diagrams and SVG.'
export const REASON_LOADING = 'Loading the file.'

/** What a kind's tools are: text (markdown, text, json, docx), sheets (csv, xlsx), drawings (slides, image, svg, diagram) or none. */
export type MarkFamily = 'text' | 'sheets' | 'drawing' | 'none'

export function markFamily(kind: OutputKind): MarkFamily {
  switch (noteStyleOf(kind)) {
    case 'text':
    case 'block':
      return 'text'
    case 'cells':
      return 'sheets'
    case 'region':
    case 'slides':
      return 'drawing'
    default:
      return 'none'
  }
}

/** The six tools for a kind with their reasons (the 4.2 table), or null when the strip is hidden (pdf, other). */
export function toolsFor(kind: OutputKind): MarkToolSpec[] | null {
  const family = markFamily(kind)
  if (family === 'none') return null
  const drawing = family === 'drawing'
  return MARK_TOOL_IDS.map((id) => {
    let reason: string | null = null
    if (!drawing) {
      if (id === 'draw' || id === 'erase') reason = family === 'sheets' ? REASON_DRAW_CELLS : REASON_DRAW_TEXT
      else if (id === 'box' || id === 'circle') reason = REASON_SHAPES
    }
    return { id, ...LABELS[id], enabled: reason === null, reason }
  })
}

/** The same table with every tool off for `reason` (the file is still loading). */
export function loadingTools(kind: OutputKind, reason: string = REASON_LOADING): MarkToolSpec[] | null {
  const tools = toolsFor(kind)
  return tools ? tools.map((t) => ({ ...t, enabled: false, reason })) : null
}

/** The detail state a tool sets. Highlight is the text mode on text kinds and the highlighter on drawings. */
export function toolState(id: MarkToolId, kind: OutputKind): { regionTool: RegionTool; markMode: MarkMode } {
  const drawing = markFamily(kind) === 'drawing'
  switch (id) {
    case 'select':
      return { regionTool: 'off', markMode: 'select' }
    case 'highlight':
      return drawing ? { regionTool: 'highlighter', markMode: 'select' } : { regionTool: 'off', markMode: 'highlight' }
    case 'draw':
      return { regionTool: 'pen', markMode: 'select' }
    case 'erase':
      return { regionTool: 'erase', markMode: 'select' }
    case 'box':
      return { regionTool: 'box', markMode: 'select' }
    case 'circle':
      return { regionTool: 'ellipse', markMode: 'select' }
  }
}

/** The one pressed tool for the detail's state. */
export function activeTool(kind: OutputKind, regionTool: RegionTool, markMode: MarkMode): MarkToolId {
  if (markFamily(kind) !== 'drawing') return markMode === 'highlight' ? 'highlight' : 'select'
  switch (regionTool) {
    case 'highlighter':
      return 'highlight'
    case 'pen':
      return 'draw'
    case 'erase':
      return 'erase'
    case 'box':
      return 'box'
    case 'ellipse':
      return 'circle'
    default:
      return 'select'
  }
}

/** What is spoken when a tool is chosen (6.2). */
export function toolAnnouncement(id: MarkToolId, kind: OutputKind): string {
  const family = markFamily(kind)
  const drag = 'Drag on the drawing, or press Enter to place an area.'
  switch (id) {
    case 'select':
      return 'Select on.'
    case 'highlight':
      if (family === 'drawing') return `Highlight on. ${drag}`
      return family === 'sheets' ? 'Highlight on. Select cells, then Enter to mark them.' : 'Highlight on. Select text, then Enter to mark it.'
    case 'draw':
      return `Draw on. ${drag}`
    case 'erase':
      return 'Erase on. Drag across a stroke you have not kept.'
    case 'box':
      return `Box on. ${drag}`
    case 'circle':
      return `Circle on. ${drag}`
  }
}

/**
 * Whether choosing `next` would throw away the draft (so the pane asks "Keep this mark?" first). Erase never does and
 * choosing the ink tool a draft was made with does not; a region draft is replaced by any other tool; a highlighted
 * selection (text, block, cells) survives a tool change.
 */
export function toolChangeNeedsGuard(draft: OutputNoteAnchor | null, current: RegionTool, next: RegionTool): boolean {
  if (!draft || next === 'erase' || next === current) return false
  if (draft.type === 'ink') return next !== draft.tool
  if (draft.type === 'region') return true
  return false
}

// ---------- the mark card ----------

/** Selections a Highlight turns into a mark: text, docx block and sheet cells (drawings make their own drafts). */
export function isTextualAnchor(a: OutputNoteAnchor): boolean {
  return a.type === 'text' || a.type === 'block' || a.type === 'cells'
}

/** From this many strokes the card says how many are left ("26 of 32 strokes"); before that it says nothing. */
export const INK_COUNT_FROM = 24

export function strokeCountLine(anchor: OutputNoteAnchor): string | null {
  if (anchor.type !== 'ink' || anchor.strokes.length < INK_COUNT_FROM) return null
  return `${anchor.strokes.length} of ${OUTPUT_NOTE_INK_STROKES_MAX} strokes`
}

export const MARK_KEPT = 'Mark kept.'
export const MARK_DISCARDED = 'Mark discarded.'
export const MARK_REMOVED = 'Mark removed.'
export const KEEP_FAILED = 'Could not keep this mark. Try again.'
export const NO_COMMENT = 'No comment'
export const MARKS_EMPTY = 'No marks yet.'
export const MARKS_FILE_MISSING = 'The file is missing, so marks cannot be shown on it.'

export function marksToggleLabel(count: number): string {
  return `Marks (${count})`
}

// ---------- the marks bar's room ----------

/** The Marks list is never shorter than this while it is shown (about one row). */
export const LIST_MIN = 56
export const LIST_MAX = 160
/** What the preview keeps before the list may take room; a mark card raises it, so the person still sees what they marked. */
export const PREVIEW_FLOOR = 120
export const PREVIEW_FLOOR_DRAFT = 160

export interface ListRoom {
  /** The list's largest height in px (LIST_MIN to LIST_MAX). */
  max: number
  /** The pane is too short to show rows beside the card and the request row: say so instead. */
  none: boolean
}

/**
 * The Marks list's largest height and whether there is no room for it, from measured heights (px): the pane's scroller,
 * what sits above the preview, the preview's floor, the gap before the bar and the bar without its list. The preview keeps
 * its floor first; the list takes what is left, never less than LIST_MIN (the pane scrolls then), and in a pane too short
 * even for that (the bar without a list already fills most of it) the list is replaced by a line saying so.
 */
export function listRoom(m: { scroller: number; chrome: number; other: number; floor: number; gap?: number }): ListRoom {
  const avail = m.scroller - m.chrome - m.floor - (m.gap ?? 0) - m.other
  const max = Math.max(LIST_MIN, Math.min(LIST_MAX, Math.round(avail)))
  return { max, none: m.other + LIST_MIN > m.scroller * 0.8 }
}

// ---------- ask the team ----------

export const SENT_TO_TEAM = 'Sent to the team. They will answer in this conversation.'
/** Ask the team kept the open draft as a note first and sent it with the rest (M6): the sentence says so. */
export const SENT_TO_TEAM_WITH_DRAFT = 'Sent to the team, with the mark you had not kept yet. They will answer in this conversation.'
/** The Marks list is open but the pane is too short for rows beside the mark card and the request row. */
export const MARKS_NO_ROOM = 'No room for the list in this short pane.'
/** The marks line for a file the pane cannot mark (pdf, other). */
export const MARKS_NOT_MARKABLE = 'This file cannot be marked here.'
export const HELD_SENTENCE = 'The team is waiting for your answer to a question first.'
export const NONE_SENTENCE = 'No run can take this right now.'
export const MARKS_KEPT = 'Your marks are kept.'
export const LIMIT_LIFTS = 'You can send them when the limit lifts.'

/** "3 marks ready to send." / "No marks yet. Choose a tool, then mark the file." */
export function marksStatusLine(count: number): string {
  if (count <= 0) return 'No marks yet. Choose a tool, then mark the file.'
  return count === 1 ? '1 mark ready to send.' : `${count} marks ready to send.`
}

/**
 * The marks line under the preview: the ready-to-send line while any mark is open, "n marks sent to the team." when every
 * mark was sent, and the empty line when there are none.
 */
export function marksSummaryLine(open: number, sent: number): string {
  if (open > 0 || sent <= 0) return marksStatusLine(open)
  return sent === 1 ? '1 mark sent to the team.' : `${sent} marks sent to the team.`
}

/** The button's accessible name: "Ask the team about 3 marks" (plain "Ask the team" with none). */
export function askTeamLabel(count: number): string {
  if (count <= 0) return 'Ask the team'
  return `Ask the team about ${count} ${count === 1 ? 'mark' : 'marks'}`
}

/** How many marks "Ask the team" sends: the kept open ones, plus the draft it keeps first (M6). */
export function askMarkCount(openKept: number, hasDraft: boolean): number {
  return Math.max(0, openKept) + (hasDraft ? 1 : 0)
}

/** The notes "Ask the team" sends: the open ones, in list order. */
export function openNotes(notes: readonly OutputNote[]): OutputNote[] {
  return notes.filter((n) => n.status === 'open')
}

export type AskPlan =
  /** Nothing to send. */
  | { kind: 'empty'; sentence: string }
  /** Send to the run in view. */
  | { kind: 'direct'; runId: string; noteIds: string[] }
  /** The run in view is offered but held: refuse without sending. `sentence` is the whole line. */
  | { kind: 'held'; sentence: string }
  /** The run in view is not offered, but other targets exist: open the Revise dialog. */
  | { kind: 'dialog'; noteIds: string[] }
  /** Nothing can take it. */
  | { kind: 'none'; sentence: string }

/**
 * What "Ask the team" does with the open notes of the viewed version: send straight to `runId` when outputs:reviseOptions
 * offers it live or continuable, refuse when it is offered held, open the Revise dialog when it is not offered but another
 * target (a run or a new run) is, and say so when nothing can take it.
 */
export function askPlan(notes: readonly OutputNote[], options: OutputReviseOptions, runId: string, instruction = ''): AskPlan {
  const open = openNotes(notes)
  if (open.length === 0 && !instruction.trim()) return { kind: 'empty', sentence: marksStatusLine(0) }
  const mine = options.runs.find((r) => r.runId === runId)
  if (mine && mine.state !== 'held') return { kind: 'direct', runId, noteIds: open.map((n) => n.id) }
  if (mine) return { kind: 'held', sentence: `${HELD_SENTENCE} ${MARKS_KEPT}` }
  if (options.runs.length > 0 || options.newRunAllowed) return { kind: 'dialog', noteIds: open.map((n) => n.id) }
  return { kind: 'none', sentence: NONE_SENTENCE }
}

export interface RefusalView {
  /** Main's sentence, then the marks-kept line (with the limit wording for a usage limit). */
  text: string
  /** The refusal is a held run waiting on a card: offer "Go to the question". */
  goto: boolean
}

/** A refusal from outputs:revise as the pane words it: main's sentence verbatim, then that the marks are kept. */
export function refusalView(main: string): RefusalView {
  const base = main.trim()
  const sentence = /[.!?…]$/.test(base) ? base : `${base}.`
  const limit = /usage limit/i.test(base)
  return {
    text: `${sentence} ${MARKS_KEPT}${limit ? ` ${LIMIT_LIFTS}` : ''}`,
    goto: /answer its card|waiting for you/i.test(base)
  }
}
