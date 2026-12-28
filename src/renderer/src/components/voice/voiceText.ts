import type { TranscriptEntry } from '@shared/types'
import { joinsNext, speechSentences, spokenEnglish } from '@shared/voiceEnglish'
import { conversationOutline, type ConversationOutline } from './conversationText'

export const SPEECH_CHUNK_LIMIT = 400

// Agent activity appends entries frequently during long turns. Only segment
// a committed reply once. Nothing survives the lifetime of its transcript.
const outlines = new WeakMap<TranscriptEntry, { source: string; outline: ConversationOutline }>()

export function replyOutline(entry: TranscriptEntry): ConversationOutline {
  if (entry.source === 'harness' || entry.block.kind !== 'text') return { brief: '', parts: [] }
  const source = entry.block.text
  const cached = outlines.get(entry)
  if (cached?.source === source) return cached.outline
  const outline = conversationOutline(source)
  outlines.set(entry, { source, outline })
  return outline
}

/** A recap never passes an older turn off as the answer to a new request. */
export function latestLead(entries: readonly TranscriptEntry[], root: string) {
  let previousTurn = false
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (entry.agentId !== root || entry.source === 'harness') continue
    if (entry.block.kind === 'user') previousTurn = true
    if (entry.block.kind !== 'text' || !entry.block.text.trim()) continue
    return { id: entry.id, previousTurn, ...replyOutline(entry) }
  }
}

/** One bookmark for the current voice panel. A new reply always starts at
 * its own first unread passage, including after a portal move or mic pause. */
export class ReplyReader {
  private entry = ''
  private offset = 0

  remaining(reply: ReturnType<typeof latestLead>): number {
    return reply ? reply.parts.length - (reply.id === this.entry ? this.offset : 0) : 0
  }

  prepare(reply: ReturnType<typeof latestLead>, more: boolean): { text: string; delivered?: () => void } {
    if (!reply) return { text: '' }
    const offset = this.entry === reply.id ? this.offset : 0
    if (more && !reply.parts[offset]) return { text: 'That’s the end of the spoken reply.' }
    return {
      text: more ? reply.parts[offset] : reply.brief,
      // Synthesis can fail or be cancelled. Advance only on delivery, once
      // even if the passage is played in several phrases.
      delivered: () => {
        this.entry = reply.id
        this.offset = more ? offset + 1 : 0
      }
    }
  }
}

/** Suppress recently spoken fragments, including minor transcription differences. */
export function echoOfReply(heard: string, spoken: string): boolean {
  const tokens = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const words = tokens(spokenEnglish(heard))
  if (!words.length) return true
  const source = tokens(spokenEnglish(spoken))
  if ((' ' + source.join(' ') + ' ').includes(' ' + words.join(' ') + ' ')) return true
  const vocabulary = new Set(source)
  return words.length >= 3 && words.filter(w => vocabulary.has(w)).length >= words.length * 0.75
}

export function turnReply(entries: TranscriptEntry[], before: Set<string>, root: string, words: string): string | undefined {
  const replies = turnReplies(entries, before, root, words)
  return replies ? replies.at(-1)?.text ?? '' : undefined
}

/** Completed lead messages for one turn. An automatic continuation expects
 * no user message at all. A competing user turn must never inherit the mic. */
export function turnReplies(entries: TranscriptEntry[], before: Set<string>, root: string, words?: string): { id: string; text: string }[] | undefined {
  const fresh = entries.filter(e => e.agentId === root && e.source !== 'harness' && !before.has(e.id))
  const users = fresh.filter(e => e.block.kind === 'user')
  if (words !== undefined && !users.length) return undefined
  const first = users[0]
  if (words === undefined ? !!users.length : users.length !== 1 || first.block.kind !== 'user' || first.block.text.trim() !== words) {
    throw new Error('Another message arrived. Voice stopped.')
  }
  return fresh.slice(first ? fresh.indexOf(first) + 1 : 0).flatMap(e =>
    e.block.kind === 'text' ? [{ id: e.id, text: replyOutline(e).brief }] : []).filter(r => !!r.text)
}

/** A listening copy of a root response. Never change the text in the transcript. */
export function spokenText(text: string): string {
  return text
    .replace(/(\x60{3}|~{3})[\s\S]*?(?:\1|$)/g, 'Code is in the transcript.')
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s<>]+/gi, 'link in the transcript')
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s?)/gm, '')
    .replace(/[*\x60]/g, '')
    .replace(/[ \t]+/g, ' ').trim()
}

export type Delivery = 'steady' | 'conversational' | 'expressive'

/** Keep short replies together so the voice can carry intonation across sentences. */
export function* spokenPhrases(text: string, delivery?: Delivery): Generator<string> {
  if (delivery === 'expressive') return yield* expressivePhrases(text)
  if (delivery === 'steady') return yield* speechChunks(text)
  let phrase = ''
  for (const sentence of speechSentences(text)) {
    if (phrase.length >= 40 && phrase.length + sentence.length > 120) {
      yield* speechChunks(phrase)
      phrase = ''
    }
    phrase = phrase ? phrase + ' ' + sentence : sentence
  }
  yield* speechChunks(phrase)
}

// Preserve punctuation for the neural voice. Respect paragraph boundaries and start
// playback while the next sentence is being synthesized.
function* expressivePhrases(text: string): Generator<string> {
  for (const paragraph of text.split(/\n+/)) {
    let phrase = ''
    for (const sentence of speechSentences(paragraph)) {
      if (!sentence) continue
      if (phrase && (phrase.length + sentence.length > 132 || /[?!][”"']?$/.test(phrase))) {
        yield* splitSpeech(phrase, 160)
        phrase = ''
      }
      phrase = phrase ? phrase + ' ' + sentence : sentence
    }
    yield* splitSpeech(phrase, 160)
  }
}

/** Studio streams from the first codec block. Keep a whole thought in context,
 * even when it contains a question. Bound long turns at a sentence or clause. */
export function* studioPhrases(text: string, delivery?: Delivery): Generator<string> {
  const limit = delivery === 'steady' ? 330 : delivery === 'conversational' ? 246 : 280
  for (const paragraph of text.split(/\n\s*\n/)) {
    let group = ''
    for (const sentence of speechSentences(paragraph.replace(/\s+/g, ' '))) {
      for (const part of splitSpeech(sentence, limit)) {
        if (group && group.length + 1 + part.length > limit) {
          yield group
          group = ''
        }
        group = group ? group + ' ' + part : part
      }
    }
    if (group) yield group
  }
}

/** Small, pitch-preserving tempo changes and a breath between thoughts. */
export function deliveryFor(text: string, speed: number, delivery?: Delivery): { rate: number; restMs: number } {
  if (delivery !== 'expressive') return { rate: speed, restMs: 0 }
  const question = /\?[”"']?$/.test(text)
  const emphatic = /![”"']?$/.test(text)
  const measured = /\d|[;:]/.test(text)
  const tempo = question ? 0.96 : emphatic ? 1.04 : measured ? 0.97 : 1
  const rate = Math.min(1.4, Math.max(0.7, Math.round(100 * speed * tempo) / 100))
  const restMs = question ? 180 : /[.!…][”"']?$/.test(text) ? 110 : /[,;:]$/.test(text) ? 65 : 0
  return { rate, restMs }
}

export function speechChunks(text: string): Generator<string> {
  return splitSpeech(text, SPEECH_CHUNK_LIMIT)
}

/** Prefer sentence and word breaks while preserving the 400 UTF-16 unit IPC bound. */
function* splitSpeech(text: string, limit: number): Generator<string> {
  let offset = 0
  while (offset < text.length) {
    let end = Math.min(offset + limit, text.length)
    if (end < text.length) {
      const window = text.slice(offset, end)
      const half = limit / 2
      let sentence = window.lastIndexOf('. ')
      while (sentence > 0 && joinsNext(window.slice(0, sentence + 1), text.slice(offset + sentence + 2))) {
        sentence = window.lastIndexOf('. ', sentence - 1)
      }
      let space = window.search(/\s\S*$/)
      while (space > 0 && joinsNext(window.slice(0, space), text.slice(offset + space))) {
        const earlier = window.lastIndexOf(' ', space - 1)
        if (earlier < 0) break
        space = earlier
      }
      const clause = limit < SPEECH_CHUNK_LIMIT ? Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': ')) : -1
      if (sentence >= half) end = offset + sentence + 1
      else if (clause >= half) end = offset + clause + 1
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
