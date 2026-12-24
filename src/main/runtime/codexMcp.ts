/** Codex's streamable HTTP client uses this message when it refuses a cross-origin redirect. */
export const MCP_HTTP_REDIRECT_REFUSED = 'MCP HTTP redirect to a different origin is not allowed'

/** Use the known marker alone. The surrounding transport trace may contain URLs and credentials. */
export function safeMcpRedirectError(text: string): string | undefined {
  return text.includes(MCP_HTTP_REDIRECT_REFUSED) ? MCP_HTTP_REDIRECT_REFUSED : undefined
}
