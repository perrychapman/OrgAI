/** Skip only the digital padding before the first actual microphone signal.
 * Feeding a detector that padding can turn a fan spinning up into "speech".
 * After onset all pauses go through, and recognition always gets original PCM. */
export function microphoneOnset() {
  let waiting = true
  return (samples: Float32Array): Float32Array => {
    if (!waiting) return samples
    const start = samples.findIndex(x => Math.abs(x) > .00001)
    if (start < 0) return samples.subarray(0, 0)
    waiting = false
    return start ? samples.subarray(start) : samples
  }
}
