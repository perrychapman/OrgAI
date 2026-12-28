import type { TranscriptEntry } from '@shared/types'

const actions = new Set(['prepare', 'revise', 'guide', 'release', 'retire', 'accept', 'retry', 'status', 'models'])

/** A tool call carries the lead's working method, evidence and selected
 * handoffs. Its execution receives the full packet. The transcript only
 * needs the operation and a pointer to the main-owned Plan projection. */
export function specialistTranscript(entry: TranscriptEntry, calls: Set<string>): TranscriptEntry {
  const block = entry.block
  if (block.kind === 'tool_use' && /^(?:mcp__orgai__|orgai[._/])?project_map$/i.test(block.name)) {
    calls.add('map:' + JSON.stringify([entry.agentId, block.id]))
    const args = block.input as { mode?: unknown } | null
    const mode = typeof args?.mode === 'string' && ['outline', 'impact', 'find'].includes(args.mode) ? args.mode : 'find'
    return { ...entry, block: { kind: 'tool_use', id: block.id, name: block.name, input: { mode } } }
  }
  if (block.kind === 'tool_result' && calls.has('map:' + JSON.stringify([entry.agentId, block.toolUseId]))) {
    const isError = block.isError || /^REFUSED\b/.test(block.content)
    return { ...entry, block: { kind: 'tool_result', toolUseId: block.toolUseId, isError,
      content: isError ? 'Project lookup declined.' : 'Project map consulted.' } }
  }
  if (block.kind === 'tool_use' && /^(?:mcp__orgai__|orgai[._/])?specialist$/i.test(block.name)) {
    calls.add(JSON.stringify([entry.agentId, block.id]))
    const args = block.input as { action?: unknown; id?: unknown } | null
    const input = {
      ...(typeof args?.action === 'string' && actions.has(args.action) ? { action: args.action } : {}),
      ...(typeof args?.id === 'string' && /^s[1-9]\d{0,2}(?:\.[1-9]\d{0,7})?$/.test(args.id) ? { id: args.id } : {})
    }
    return { ...entry, block: { kind: 'tool_use', id: block.id, name: block.name, input } }
  }
  if (block.kind === 'tool_result' && calls.has(JSON.stringify([entry.agentId, block.toolUseId]))) {
    const isError = block.isError || /^REFUSED\b/.test(block.content)
    // Only a fixed status crosses the transcript boundary. The full receipt
    // can contain private evidence and is for the active lead alone.
    const content = isError ? 'Specialist request declined.' :
      /^WAITING\b/.test(block.content) ? 'Waiting for the specialist.' :
      /^RECHECK\b/.test(block.content) ? 'Updated inputs need a fresh check.' :
      'Specialist request recorded. See Plan for details.'
    return { ...entry, block: { kind: 'tool_result', toolUseId: block.toolUseId, isError, content } }
  }
  return entry
}
