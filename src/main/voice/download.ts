import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface ModelAsset {
  url: string
  bytes: number
  sha256: string
  // Archive members, or a single local destination for a raw file.
  contents: { members: readonly ModelMember[] } | { filename: string }
}

export interface ModelMember { filename: string; maxBytes: number; sha256: string }

const allowedHosts = new Set(['github.com', 'release-assets.githubusercontent.com'])
const modelHosts = new Set(['huggingface.co', 'us.aws.cdn.hf.co', 'cas-bridge.xethub.hf.co', 'cdn-lfs.huggingface.co', 'cdn-lfs-us-1.huggingface.co'])

function releaseUrl(input: string, allowed: ReadonlySet<string>, base?: URL): URL {
  const url = new URL(input, base)
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowed.has(url.hostname)) {
    throw new Error('Invalid voice model download location.')
  }
  return url
}

export async function downloadAsset(
  asset: ModelAsset,
  destination: string,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
  request: typeof fetch = fetch
): Promise<void> {
  // Only the pinned Studio and Kokoro models may follow Hugging Face's CDN.
  // GitHub releases keep their original redirect boundary.
  const hosts = asset.url.startsWith('https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF/resolve/') ||
    asset.url.startsWith('https://huggingface.co/csukuangfj/kokoro-multi-lang-v1_0/resolve/') ? modelHosts : allowedHosts
  let url = releaseUrl(asset.url, hosts)
  const hash = createHash('sha256')
  let total = 0
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await request(url, {
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'Accept-Encoding': 'identity' },
      signal
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!location) break
      url = releaseUrl(location, hosts, url)
      continue
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      break
    }

    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        total += chunk.length
        if (total > asset.bytes) return callback(new Error('Voice model download exceeded its expected size.'))
        hash.update(chunk)
        onBytes(chunk.length)
        callback(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(response.body),
      meter,
      createWriteStream(destination, { flags: 'wx', mode: 0o600 }),
      { signal }
    )
    if (total !== asset.bytes || hash.digest('hex') !== asset.sha256) {
      throw new Error('Voice model download failed integrity verification.')
    }
    return
  }
  throw new Error('Could not download a voice model.')
}
