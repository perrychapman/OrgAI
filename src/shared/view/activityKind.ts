import type { ActivityKind } from '@shared/types'
import { BRIDGE_HARNESS_TOOLS, ENGAGEMENT_CONTEXT_TOOL, KNOWLEDGE_RECALL_TOOL, KNOWLEDGE_TOOL, MCP_HARNESS_TOOLS, PERMISSION_HARNESS_TOOLS, RUN_HARNESS_TOOLS, TODO_TOOL } from '@shared/types'

/** The kinds a tool call can have (the transcript's icons); 'skill' and 'thinking' are agent states, not tool calls. */
export type ToolKind = Exclude<ActivityKind, 'skill' | 'thinking'>

/**
 * F5 A9: the one table of tool kinds, read by main (activity.ts: AgentInstance.activityKind) and by the transcript
 * (transcriptRows.ts `humanizeToolUse`: the row's icon). Keyed by bare tool name (an adapter strips its own namespace
 * first, as `bareToolName` does). A name not in the table is 'other' (except `propose_*`, which is 'propose'): never a
 * guess from the name's words.
 */
export const TOOL_KINDS: Readonly<Record<string, ToolKind>> = {
  // Built-in tools of the providers, as the adapters name them for the harness.
  Read: 'read',
  WebFetch: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  PowerShell: 'run',
  Glob: 'search',
  Grep: 'search',
  WebSearch: 'search',
  Agent: 'agent',
  Task: 'agent',
  spawn_agent: 'agent',
  ListAgents: 'agent',
  SendMessage: 'message',
  send_message: 'message',
  TodoWrite: 'plan',
  // The harness's own tools.
  ask_user: 'ask',
  set_plan: 'plan',
  update_plan: 'plan',
  orgai_update_plan: 'plan',
  complete_plan: 'plan',
  mark_blocked: 'plan',
  [TODO_TOOL]: 'plan',
  [PERMISSION_HARNESS_TOOLS.request]: 'permission',
  [MCP_HARNESS_TOOLS.requestInstall]: 'permission',
  [MCP_HARNESS_TOOLS.searchRegistry]: 'search',
  [MCP_HARNESS_TOOLS.listServers]: 'search',
  [RUN_HARNESS_TOOLS.list]: 'agent',
  [RUN_HARNESS_TOOLS.message]: 'message',
  [RUN_HARNESS_TOOLS.close]: 'agent',
  [RUN_HARNESS_TOOLS.cleanup]: 'agent',
  [BRIDGE_HARNESS_TOOLS.delegate]: 'agent',
  integrate_worktrees: 'agent',
  list_skills: 'other',
  load_skill: 'read',
  [KNOWLEDGE_TOOL]: 'knowledge',
  [ENGAGEMENT_CONTEXT_TOOL]: 'knowledge',
  [KNOWLEDGE_RECALL_TOOL]: 'knowledge'
}

/** The kind of a tool call by its bare name: the table, then `propose_*`, else the neutral 'other'. */
export function toolKindOf(bareName: string): ToolKind {
  if (Object.prototype.hasOwnProperty.call(TOOL_KINDS, bareName)) return TOOL_KINDS[bareName]
  if (bareName.startsWith('propose_')) return 'propose'
  return 'other'
}
