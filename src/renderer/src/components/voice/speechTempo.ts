// Waveform similarity overlap-add (WSOLA) for the Studio worker's 24 kHz
// mono PCM. One continuous timeline across packets, no sample-rate change.
// The natural-speed path bypasses this processor completely.
const HOP = 480 // 20 ms
const RANGE = 300 // search +/-12.5 ms for a matching speech period
const weights = Float32Array.from({ length: HOP }, (_, i) => .5 - .5 * Math.cos(Math.PI * i / (HOP - 1)))

function align(input: Float32Array, near: number, overlap: Float32Array): number {
  const lo = Math.max(0, near - RANGE)
  const hi = Math.min(input.length - 2 * HOP, near + RANGE)
  let best = near
  let score = -Infinity
  let energy = 0
  for (let i = 0; i < HOP; i += 2) energy += overlap[i] ** 2
  if (energy < .0001) return near
  // A small distance bias keeps the intended tempo through breaths and
  // unvoiced syllables. Refine the best coarse estimate to one sample.
  function test(start: number) {
    let dot = 0
    let power = 0
    for (let i = 0; i < HOP; i += 2) {
      const x = input[start + i]
      dot += overlap[i] * x
      power += x * x
    }
    const match = 2 * dot / (energy + power) - .025 * Math.abs(near - start) / RANGE
    if (match > score) {
      best = start
      score = match
    }
  }
  for (let i = lo; i <= hi; i += 3) test(i)
  const coarse = best
  for (let i = Math.max(lo, coarse - 2); i <= Math.min(hi, coarse + 2); i++) test(i)
  return best
}

export function speechTempo(rate: number) {
  if (!Number.isFinite(rate) || rate < .7 || rate > 1.4) throw new Error('Invalid voice speed.')
  let retained = new Float32Array()
  let tail: Float32Array | undefined
  let origin = 0
  let written = 0
  return (samples?: Float32Array): Float32Array => {
    if (rate === 1) return samples ?? new Float32Array()
    const final = !samples
    const length = retained.length + (samples?.length ?? 0)
    const input = new Float32Array(length + (final ? 2 * HOP + RANGE : 0))
    input.set(retained)
    if (samples) input.set(samples, retained.length)
    const left = Math.max(0, Math.round((origin + length) / rate) - written)
    const output = new Float32Array(Math.ceil(left / HOP) * HOP)
    let size = 0
    while (size < left) {
      const near = Math.round(written * rate) - origin
      if (near + RANGE + 2 * HOP > input.length) break
      const start = tail ? align(input, near, tail) : 0
      for (let i = 0; i < HOP; i++) {
        const x = input[start + i]
        output[size + i] = tail ? tail[i] + weights[i] * (x - tail[i]) : x
      }
      tail = input.subarray(start + HOP, start + 2 * HOP)
      written += HOP
      size += HOP
    }
    const skip = Math.max(0, Math.min(length, Math.round(written * rate) - origin - RANGE))
    retained = input.slice(skip, length)
    origin += skip
    return output.subarray(0, Math.min(left, size))
  }
}
