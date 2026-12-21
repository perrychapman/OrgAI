/** Optional device-local spelling hints. Keys are literal whole terms, never
 * patterns, and a replacement cannot trigger a second rule. */
export function pronunciations(input = '') {
  const words = new Map<string, string>()
  const invalid: number[] = []
  for (const [i, raw] of input.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue
    const [written, spoken, ...extra] = raw.split('=').map(value => value.trim())
    if (extra.length || words.size >= 24 || !/[\p{L}\p{N}]/u.test(written) || written.length > 48 ||
        !spoken || spoken.length > 64 || !/^[\p{L}\p{M}\p{N} .’'-]+$/u.test(spoken) ||
        !/[\p{L}\p{N}]/u.test(spoken) || words.has(written)) {
      invalid.push(i + 1)
    } else words.set(written, spoken)
  }
  const terms = [...words.keys()].sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const pattern = terms.length ? new RegExp('(?<![\\p{L}\\p{N}_])(?:' + terms.join('|') + ')(?![\\p{L}\\p{N}_])', 'gu') : null
  return {
    invalid,
    size: words.size,
    apply(text: string, limit = Infinity): string {
      if (!pattern) return text
      let room = limit - text.length
      return text.replace(pattern, word => {
        const out = words.get(word)!
        const delta = out.length - word.length
        if (delta > room) return word
        room -= delta
        return out
      })
    }
  }
}
