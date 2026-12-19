import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { sep } from 'node:path'

export function resolveVoiceEngine(): string | undefined {
  const platform = process.platform === 'win32' ? 'win' : process.platform
  if (!['win', 'darwin', 'linux'].includes(platform) || !['x64', 'arm64'].includes(process.arch)) return
  const require = createRequire(import.meta.url)
  try {
    // The loader and native addon need real paths under app.asar.unpacked so
    // the OS loader can find the shared libraries beside the addon.
    const addon = require.resolve(`sherpa-onnx-${platform}-${process.arch}/sherpa-onnx.node`)
    const engine = require.resolve('sherpa-onnx-node')
    const onDisk = (path: string) => path.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`)
    if (existsSync(onDisk(addon)) && existsSync(onDisk(engine))) return onDisk(engine)
  } catch {
    return undefined
  }
}
