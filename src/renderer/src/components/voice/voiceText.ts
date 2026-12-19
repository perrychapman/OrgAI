export const SPEECH_CHUNK_LIMIT = 400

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
