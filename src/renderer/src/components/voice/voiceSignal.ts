/** These nodes belong to the existing audio graphs. The canvas never opens a device or stores audio. */
export interface VoiceMeters {
  mic?: AnalyserNode
  reply?: AnalyserNode
  /** Fraction of the configured send delay elapsed since the last word. */
  pause: number
}

export function monitor(source: AudioNode): AnalyserNode {
  const node = source.context.createAnalyser()
  node.fftSize = 512
  node.smoothingTimeConstant = 0.6
  source.connect(node)
  return node
}

export interface Pulse {
  level: number
  low: number
  high: number
}

export const SILENT: Pulse = { level: 0, low: 0, high: 0 }

/** An amplitude envelope plus two voice bands. Reuse the sample buffers at frame rate. */
export function makeSampler() {
  const wave = new Float32Array(512)
  const spectrum = new Uint8Array(256)
  return (node?: AnalyserNode): Pulse => {
    if (!node || node.context.state !== 'running') return SILENT
    node.getFloatTimeDomainData(wave)
    node.getByteFrequencyData(spectrum)
    let power = 0
    for (const sample of wave) power += sample * sample
    const level = Math.min(1, Math.sqrt(Math.max(0, Math.sqrt(power / wave.length) - 0.002) * 7))
    const split = Math.round(900 * node.fftSize / node.context.sampleRate)
    const upper = Math.round(4500 * node.fftSize / node.context.sampleRate)
    let low = 0
    let high = 0
    for (let i = 1; i < split; i++) low = Math.max(low, spectrum[i])
    for (let i = split; i < upper; i++) high = Math.max(high, spectrum[i])
    return { level, low: level * low / 255, high: level * high / 255 }
  }
}
