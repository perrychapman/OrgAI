// Runs before signing, including direct electron-builder calls from release CI.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

module.exports = async ({ appOutDir, packager, arch }) => {
  const destination = join(packager.getResourcesDir(appOutDir), 'voice')
  execFileSync(process.execPath, [
    require.resolve('vite-node/cli'), '--config', 'vitest.config.ts', 'scripts/stage-voice.ts', destination
  ], { cwd: join(__dirname, '..'), stdio: 'inherit', windowsHide: true })
  if (packager.platform.nodeName === 'darwin' && arch === require('builder-util').Arch.arm64) {
    execFileSync(process.execPath, ['scripts/voice-studio/metal/build.mjs', join(destination, '..', '..')], {
      cwd: join(__dirname, '..'), stdio: 'inherit', windowsHide: true
    })
  }
}
