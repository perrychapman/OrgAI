// The Studio codec emits 24 kHz mono in 80 ms frames. Limit only sustained
// near-silence, across callbacks. Keep a short tail next to the next onset so
// that soft consonants and the transition into a breath are never hard-cut.
const WINDOW = 240 // 10 ms
const TAIL_WINDOWS = 6
const LIMIT = WINDOW * 46

function quiet(frame: Float32Array): boolean {
  let power = 0
  for (const x of frame) {
    if (Math.abs(x) > .012) return false
    power += x * x
  }
  return power < frame.length * .0023 ** 2
}

export function studioPauses() {
  let consecutive = 0
  let started = false
  const tail: Float32Array[] = []
  return (input: Float32Array): Float32Array => {
    const output = new Float32Array(input.length + tail.length * WINDOW)
    let offset = 0
    for (let i = 0; i < input.length; i += WINDOW) {
      const frame = input.subarray(i, i + WINDOW)
      if (quiet(frame)) {
        consecutive += frame.length
        if (!started || consecutive > LIMIT) {
          tail.push(frame.slice())
          if (tail.length > TAIL_WINDOWS) tail.shift()
          continue
        }
      } else {
        for (const block of tail) {
          output.set(block, offset)
          offset += block.length
        }
        tail.length = 0
        started = true
        consecutive = 0
      }
      output.set(frame, offset)
      offset += frame.length
    }
    return output.subarray(0, offset)
  }
}
