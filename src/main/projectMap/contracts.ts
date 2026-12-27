import type { CodeSources } from './sources'

export type SourceKind = 'code' | 'document' | 'brief' | 'note' | 'entity'
export interface MapSource {
  title: string
  kind: SourceKind
  /** Actual stored relationships, in the same namespace as list(). */
  links?: string[]
  by?: 'user' | 'agent' | 'mixed'
}
export interface MapSources extends CodeSources {
  info(id: string): MapSource | undefined
}
export const MAP_MODES = ['find', 'impact', 'outline'] as const
export type MapMode = typeof MAP_MODES[number]
export interface MapRequest {
  query?: string
  mode?: MapMode
  /** An exact project-relative path or engagement source ID. */
  file?: string
  /** Follow a previous, run-local result. Resolve its current version again. */
  ref?: string
  /** Focus the returned lines around this source location. */
  line?: number
  /** Character budget, including the envelope. */
  budget?: number
  fresh?: boolean
}
export interface MapAnchor {
  id: string
  revision: string
  label: string
  line: number
  mode: MapMode
}
export interface MapAnswer {
  text: string
  anchors: MapAnchor[]
  indexed: number
  parsed: number
  partial: boolean
  /** A matching candidate from previous work was current and selected. */
  recalled: number
  invalidated: number
}
export interface MapPort {
  lookup(request: MapRequest): Promise<string>
  /** Narrow automatic association with a lookup from this same user turn.
   * The recipient still has to validate these handles. */
  suggest?(objective: string): string[]
  /** Called only by the lead, before starting or accepting a version. */
  check(refs: readonly string[]): Promise<boolean>
  /** Stable hashes only. Never send a remembered path or stale source text. */
  signatures(refs: readonly string[]): string[] | undefined
  modes(refs: readonly string[]): MapMode[]
  clear(): void
}
