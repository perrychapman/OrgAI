/** Thrown by RuntimeSession.setPermissionMode for a refusal whose message is plain, path-free text written by OrgAI and safe to show the user. Never wrap provider, SDK or CLI error text in it. */
export class PermissionModeRefusal extends Error {
  readonly userSafe = true as const
  constructor(message: string) {
    super(message)
    this.name = 'PermissionModeRefusal'
  }
}

/**
 * Thrown by RuntimeSession.setEffort for a refusal whose message is one of OrgAI's fixed, plain sentences (never provider,
 * SDK or CLI text); RunManager.setEffort shows it as the reason instead of its generic "could not change" sentence.
 */
export class EffortChangeRefusal extends Error {
  readonly userSafe = true as const
  constructor(message: string) {
    super(message)
    this.name = 'EffortChangeRefusal'
  }
}

/**
 * The refusal while a live effort change waits for the next message (the Claude adapter rebuilds its query for it, and that
 * query starts its first turn with the next message): a second effort change, a model switch, or a permission mode change
 * that would ask less. Fixed text, true for the whole window.
 */
export const EFFORT_WAITS_FOR_NEXT_MESSAGE = 'The new effort takes effect with the next message. Try this change again after that message.'
