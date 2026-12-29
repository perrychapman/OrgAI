import type { Effort, ModelTier } from '@shared/types'

/**
 * A specialist's identity and instructions live for one assignment version.
 * Its backing role remains authoritative for tools, credentials and review.
 * An adapter must settle a reservation exactly once, including abort paths.
 */
export interface SpecialistReservation {
  readonly brief: string
  readonly publicBrief?: string
  readonly name: string
  readonly handle: string
  readonly tier?: ModelTier
  /** Catalog-backed, never taken directly from a worker's tool call. */
  readonly exactModel?: string
  readonly effort?: Effort
  readonly stepId?: string
  /** Recheck after any asynchronous approval, before starting the worker. */
  current(): boolean
  /** Refresh any explicitly cited project evidence after async approvals. */
  verifyEvidence?(): Promise<boolean>
  /** Last check against the adapter's effective model, after staffing and approvals. */
  modelRefusal?(model: string | undefined): string | undefined
  started(agentId: string): void
  /** A pending or started worker still owns this reservation until shutdown. */
  unconfirmedStop?(): void
  cancel(): void
}

export interface SpecialistSpawn {
  roleId: string
  parentId: string
  brief: string
}

/** Private dispatch channel. The lead describes work once. Only the
 * controller may generate the marker for the authorized adapter launch. */
export interface SpecialistLaunch {
  roleId: string
  role: string
  name: string
  handle: string
  marker: string
}

export type SpecialistGuide = (agentId: string, text: string, current: () => boolean) => Promise<void>

export interface SessionLoopPort {
  /** Register once at adapter startup. Resolve once the report is registered.
   * Reject a refused start so the controller can surface it to the lead. */
  connect?(dispatch: (launch: SpecialistLaunch) => Promise<void>, guide?: SpecialistGuide): void
  guide?(input: unknown): Promise<string>
  /** Ordinary assignments return undefined. A refused specialist throws. */
  reserve(spawn: SpecialistSpawn): SpecialistReservation | undefined
  command(input: unknown): string
  checkedCommand?(input: unknown): Promise<string>
  completionRefusal(closingPlan?: boolean): string | undefined
  /** Busy between reservation, provider registration and integration. */
  handoffPending?(): boolean
  /** One event, only while a handoff lacks a provider completion event. */
  watchHandoff?(wake: () => void, registered: boolean): (() => void) | undefined
  suggestSpecialists?(): boolean
  /** Only an explicit promise of more input on the current user turn. */
  expectsDecision?(): boolean
  /** An advisory reminder on a matching user send. Never included in the text transcript. */
  followupHint?(text: string): string | undefined
  /** Public-safe status for the existing report delivery to the lead. */
  reportHint?(agentId: string): string | undefined
  /** A single recovery action when all immediate work awaits the same checks. */
  reviewRecovery?(): { key: string; text: string; summary: string; activity: string } | undefined
  /** A single bounded reconciliation on the existing close-plan call. */
  reviewForClose?(summary: string): { check?: string; note?: string } | undefined
  /** A limited, tool-free first reply may warrant the existing plan reminder. */
  directReview?(): string | undefined
  /** A short, once-per-user-turn cue on the existing successful plan result. */
  planHint?(): string | undefined
  /** Active assignments for which ordinary plan hints must not suggest a second launch. */
  coveredSteps?(): readonly string[]
  /** Compact status, including any work ready for the next lead turn. */
  context(): string
  /** An event-driven next action. The driver commits it only on delivery. */
  next(): { key: string; text: string; summary: string; activity: string } | undefined
  delivered(key: string): void
}
