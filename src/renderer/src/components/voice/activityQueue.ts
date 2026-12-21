const MAX_PENDING = 12 // up to 768 ms of 16 kHz worklet batches
const MAX_WAIT_MS = 750

type Event = Float32Array | (() => void)

/** Serialize detection and resets in capture order. Fail closed rather than lose audio. */
export function activityQueue(
  detect: (frame: Float32Array | null) => Promise<boolean>,
  onFrame: (frame: Float32Array, active: boolean) => void,
  fail: (error: Error) => void
) {
  const events: Event[] = []
  let running = false
  let closed = false
  let timeout: ReturnType<typeof setTimeout> | undefined

  function close() {
    closed = true
    events.length = 0
    clearTimeout(timeout)
  }

  function stop() {
    close()
    fail(new Error('Voice stopped because background noise detection fell behind. Repeat your last message.'))
  }

  async function drain() {
    running = true
    try {
      while (events.length && !closed) {
        const event = events.shift()!
        const reset = typeof event === 'function'
        timeout = setTimeout(stop, MAX_WAIT_MS)
        const active = await detect(reset ? null : event)
        clearTimeout(timeout)
        if (closed) break
        if (typeof active !== 'boolean') throw new Error('Invalid speech detection result.')
        if (reset) event()
        else onFrame(event, active)
      }
    } catch {
      if (!closed) stop()
    } finally {
      running = false
    }
  }

  return {
    push(event: Event) {
      if (closed) return
      if (events.length >= MAX_PENDING) return stop()
      events.push(event)
      if (!running) void drain()
    },
    close
  }
}
