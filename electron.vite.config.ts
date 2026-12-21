import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'voice-worker': resolve('src/main/voice/worker.ts'),
          'voice-activity': resolve('src/main/voice/activityWorker.ts')
        }
      }
    }
  },
  // The preload is CommonJS (out/preload/index.cjs, cli-spec 7(1)) so the windows can run sandboxed: a sandboxed
  // preload cannot be an ES module and may require only 'electron'. '@shared' is aliased, so it is bundled in.
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: {
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    plugins: [react()],
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    }
  }
})
