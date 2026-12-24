/** Offer only the same workspace's Claude endpoint. Never change a saved route on read. */
export function claudeRouteForMlflow(raw: string | undefined): string | undefined {
  const text = raw?.trim()
  if (!text || !/^https:\/\/[^\s\\/?#@]+\/ai-gateway\/mlflow\/v1\/*$/.test(text) || /[\p{Cc}\p{Cf}]/u.test(text)) return
  const url = URL.parse(text)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return
  return `${url.origin}/ai-gateway/anthropic`
}
