/**
 * A key-repeat guard: while one call is in flight (a confirm dialog open, then the action), further calls are refused
 * and resolve to undefined. Holding Enter on "Delete branch…" therefore opens one dialog and deletes once
 * (CLAUDE.md "UI overhaul renderer": key-repeat guards on Delete branch).
 */
export interface SingleFlight {
  run<T>(fn: () => Promise<T>): Promise<T | undefined>
  busy(): boolean
}

export function singleFlight(): SingleFlight {
  let inFlight = false
  return {
    async run<T>(fn: () => Promise<T>): Promise<T | undefined> {
      if (inFlight) return undefined
      inFlight = true
      try {
        return await fn()
      } finally {
        inFlight = false
      }
    },
    busy: () => inFlight
  }
}
