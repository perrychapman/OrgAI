import { useState } from 'react'

type Phase = 'a' | 'b' | undefined

/** Alternate animation names so a persistent pane can replay the fade without remounting its controls. */
export function nextViewPhase(previous: string | null, current: string | null, phase: Phase): Phase {
  if (previous === null || current === null) return undefined
  if (previous === current) return phase
  return phase === 'a' ? 'b' : 'a'
}

/** Pass null while restoring. Only include discrete view choices, never streamed data or text input. */
export function useViewMotion(key: string | null): Phase {
  const [seen, setSeen] = useState<{ key: string | null; phase: Phase }>({ key, phase: undefined })
  const phase = nextViewPhase(seen.key, key, seen.phase)
  if (seen.key !== key) setSeen({ key, phase })
  return phase
}
