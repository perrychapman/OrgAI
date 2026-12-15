import type { DocumentBlock, DocumentPageBreak, DocumentRun, DocumentSection } from '@shared/types'
import { blockText } from './outputNotes'

export interface WordFragment {
  block: number
  start: number
  end: number
}

export interface WordPage {
  section?: DocumentSection
  fragments: WordFragment[]
}

/** Paper is white in every theme. Keep file colors that meet normal-text contrast on it. */
export function readablePaperColor(color: string | undefined): string | undefined {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return undefined
  const linear = (start: number): number => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
  return 1.05 / (luminance + 0.05) >= 4.5 ? color : undefined
}

export function wordFragmentKey(fragment: WordFragment): string {
  return `${fragment.block}:${fragment.start}`
}

/** Preserve the original block coordinate space even when a hard break divides a paragraph. */
export function paginateWord(blocks: DocumentBlock[], sections: DocumentSection[] | undefined, breaks: DocumentPageBreak[] | undefined, heights: ReadonlyMap<string, number>, capacity: ReadonlyMap<number, number>): WordPage[] {
  const sectionsByStart = new Map(sections?.map((section) => [section.startBlock, section]))
  const breaksByBlock = new Map<number, number[]>()
  for (const entry of breaks ?? []) {
    const offsets = breaksByBlock.get(entry.block) ?? []
    offsets.push(entry.offset)
    breaksByBlock.set(entry.block, offsets)
  }
  let current: WordPage = { section: sectionsByStart.get(0), fragments: [] }
  const pages = [current]
  let used = 0
  const next = (section = current.section): void => {
    current = { section, fragments: [] }
    pages.push(current)
    used = 0
  }
  const place = (fragment: WordFragment): void => {
    const height = heights.get(wordFragmentKey(fragment)) ?? 0
    const available = capacity.get(current.section?.startBlock ?? -1) ?? Infinity
    if (current.fragments.length && used + height > available + 1) next()
    current.fragments.push(fragment)
    used += height
  }
  blocks.forEach((block, index) => {
    const section = sectionsByStart.get(index)
    if (section && current.fragments.length) next(section)
    else if (section) current.section = section
    if (block.type === 'pageBreak') {
      next()
      return
    }
    const length = blockText(block).length
    const canSplit = block.type === 'paragraph' || block.type === 'heading' || block.type === 'code'
    let start = 0
    for (const raw of breaksByBlock.get(index) ?? []) {
      if (!canSplit && raw !== 0) continue
      const end = Math.max(start, Math.min(length, canSplit ? raw : 0))
      if (end > start) place({ block: index, start, end })
      next()
      start = end
    }
    if (start < length || length === 0) place({ block: index, start, end: length })
  })
  for (const _break of breaksByBlock.get(blocks.length) ?? []) next()
  return pages
}

function cutRuns(runs: readonly DocumentRun[], start: number, end: number): DocumentRun[] {
  const sliced: DocumentRun[] = []
  let offset = 0
  for (const run of runs) {
    const next = offset + run.text.length
    if (next > start && offset < end) {
      sliced.push({ ...run, text: run.text.slice(Math.max(0, start - offset), end - offset) })
    }
    offset = next
    if (offset >= end) break
  }
  return sliced
}

export function fragmentBlock(block: DocumentBlock, { start, end }: WordFragment): DocumentBlock {
  if (start === 0 && end === blockText(block).length) return block
  if (block.type === 'paragraph' || block.type === 'heading') return { ...block, runs: cutRuns(block.runs, start, end) }
  if (block.type === 'code') return { ...block, text: block.text.slice(start, end) }
  return block
}
