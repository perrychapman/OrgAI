import type { TranscriptEntry } from '@shared/types'

export const SPEECH_CHUNK_LIMIT = 400

/** Suppress recently spoken fragments, including minor transcription differences. */
export function echoOfReply(heard: string, spoken: string): boolean {
  const tokens = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const words = tokens(heard)
  if (!words.length) return true
  const source = tokens(spoken)
  if ((' ' + source.join(' ') + ' ').includes(' ' + words.join(' ') + ' ')) return true
  const vocabulary = new Set(source)
  return words.length >= 3 && words.filter(w => vocabulary.has(w)).length >= words.length * 0.75
}

export function turnReply(entries: TranscriptEntry[], before: Set<string>, root: string, words: string): string | undefined {
  const fresh = entries.filter(e => e.agentId === root && e.source !== 'harness' && !before.has(e.id))
  const users = fresh.filter(e => e.block.kind === 'user')
  if (!users.length) return undefined
  const first = users[0]
  if (users.length !== 1 || first.block.kind !== 'user' || first.block.text.trim() !== words) {
    throw new Error('Another message arrived. Voice stopped.')
  }
  const last = fresh.slice(fresh.indexOf(first) + 1).reverse().find(e => e.block.kind === 'text')?.block
  if (last?.kind !== 'text') return ''
  return last.text.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, 'Code is in the transcript.')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*#\x60]/g, '').trim()
}

/** Keep short replies together so the voice can carry intonation across sentences. */
export function* spokenPhrases(text: string, delivery?: 'steady' | 'conversational'): Generator<string> {
  if (delivery === 'steady') return yield* speechChunks(text)
  let phrase = ''
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    if (phrase.length >= 40 && phrase.length + sentence.length > 120) {
      yield* speechChunks(phrase)
      phrase = ''
    }
    phrase = phrase ? phrase + ' ' + sentence : sentence
  }
  yield* speechChunks(phrase)
}

/** Prefer sentence and word breaks while preserving the 400 UTF-16 unit IPC bound. */
export function* speechChunks(text: string): Generator<string> {
  let offset = 0
  while (offset < text.length) {
    let end = Math.min(offset + SPEECH_CHUNK_LIMIT, text.length)
    if (end < text.length) {
      const window = text.slice(offset, end)
      const half = SPEECH_CHUNK_LIMIT / 2
      const sentence = window.lastIndexOf('. ')
      const space = window.search(/\s\S*$/)
      if (sentence >= half) end = offset + sentence + 1
      else if (space >= half) end = offset + space + 1
      else if (/[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end--
    }
    const chunk = text.slice(offset, end).trim()
    if (chunk) yield chunk
    offset = end
  }
}

/** Preserve both drafts when new input arrives during a failed send. */
export function restoreDraft<T>(sent: { text: string; images: T[] }, incoming?: { text: string; images: T[] }) {
  return {
    text: [sent.text, incoming?.text].filter(Boolean).join('\n'),
    images: [...sent.images, ...(incoming?.images ?? [])]
  }
}

export function appendDictation(draft: string, result: string): string {
  const words = result.trim()
  if (!words) return draft
  return draft + (draft && !/\s$/.test(draft) ? ' ' : '') + words
}
