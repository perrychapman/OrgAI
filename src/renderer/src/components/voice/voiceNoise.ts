// Remove recognizer annotations only. Keep spoken words like "play music" and code.
const caption = /(?:\[|\()\s*(?:(?:upbeat|soft|background|dramatic|instrumental)\s+)?(?:music(?: playing)?|clicking|buzzing|applause|silence|noise|background noise|static|inaudible|blank[_ ]audio)\s*(?:\]|\))/gi

export function speechOnly(text: string): string {
  let words = text.replace(/\[blank[_ ]aud(?:i(?:o)?)?\s*$/i, '').trim()
  if (!/[\p{L}\p{N}]/u.test(words.replace(caption, ''))) return ''
  // Keep inline bracketed text, which may be literal code.
  words = words.replace(/^(?:\((?:(?:upbeat|soft|background|dramatic|instrumental) )?(?:music|clicking|buzzing|applause)\)\s+)+/i, '')
  return /[\p{L}\p{N}]/u.test(words) ? words : ''
}

/** Preserve full-frame energy except for a single short impulse surrounded by digital silence. */
export function sustainedLevel(frame: Float32Array): number {
  let sum = 0
  let first = frame.length
  let last = -1
  let peak = 0
  for (let i = 0; i < frame.length; i++) {
    const value = Math.abs(frame[i])
    sum += value * value
    if (value !== 0) {
      first = Math.min(first, i)
      last = i
      peak = Math.max(peak, value)
    }
  }
  if (frame.length === 1024 && peak >= 0.2 && last - first < 32) return 0
  return frame.length ? Math.sqrt(sum / frame.length) : 0
}
