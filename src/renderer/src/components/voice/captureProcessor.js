// The AudioContext resamples the microphone to 16 kHz. Batch 64 ms at a time.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.port.onmessage = () => {
      // Report the partial tail before acknowledging the flush so the playback
      // gate can flag speech that began in the last fraction of a batch.
      if (this.position) this.port.postMessage(this.frame.slice(0, this.position))
      this.position = 0
      this.port.postMessage('flushed')
    }
  }
  frame = new Float32Array(1024)
  position = 0
  process(inputs) {
    const channel = inputs[0]?.[0]
    if (channel) {
      for (const value of channel) {
        this.frame[this.position++] = Math.max(-1, Math.min(1, value || 0))
        if (this.position === this.frame.length) {
          this.port.postMessage(this.frame)
          this.position = 0
        }
      }
    }
    return true
  }
}
registerProcessor('orgai-capture', CaptureProcessor)
