// The Files list's "one fact" per row (NEW-FUNCTIONALITY B5: shown once the file's preview has loaded). A small in-memory
// store keyed by `factKey` (id, version, time), filled by the preview bodies as they load and read by the list rows. Nothing
// is saved: a row whose file has not been previewed in this window shows its age instead.
import { useSyncExternalStore } from 'react'

const facts = new Map<string, string>()
const listeners = new Set<() => void>()
/** Old keys are dropped past this many (a long session previews many versions). */
const MAX_FACTS = 2000

export function rememberFact(key: string, text: string | null): void {
  if (!text || facts.get(key) === text) return
  facts.set(key, text)
  if (facts.size > MAX_FACTS) facts.delete(facts.keys().next().value as string)
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The remembered fact for `key`, re-rendering when it arrives. */
export function useOutputFact(key: string): string | undefined {
  return useSyncExternalStore(subscribe, () => facts.get(key))
}
