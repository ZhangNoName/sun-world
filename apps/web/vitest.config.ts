import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import type { UserConfig } from 'vite'
import type { InlineConfig } from 'vitest/node'
import { createBaseUiSourceAliases } from '../../packages/base-ui/source-aliases'
import { createUiSourceAliases } from '../../packages/ui/source-aliases'

// The React plugin uses the app's Vite version. Vitest owns the test block.
export default {
  plugins: [react()],
  resolve: {
    alias: [
      ...createBaseUiSourceAliases(
        resolve(__dirname, '../../packages/base-ui/src')
      ),
      ...createUiSourceAliases(resolve(__dirname, '../../packages/ui/src')),
      { find: '@', replacement: resolve(__dirname, 'src') },
      {
        find: '@sun-world/contracts',
        replacement: resolve(__dirname, '../../packages/contracts/src'),
      },
      {
        find: '@sun-world/ai-ui',
        replacement: resolve(__dirname, '../../packages/ai-ui/src'),
      },
      {
        find: '@sun-world/ai-composer',
        replacement: resolve(__dirname, '../../packages/ai-composer/src'),
      },
      {
        find: '@sun-world/editor',
        replacement: resolve(__dirname, '../../packages/editor/src'),
      },
      {
        find: '@sun-world/icons',
        replacement: resolve(__dirname, '../../packages/icons/src'),
      },
    ],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
  },
} satisfies UserConfig & { test: InlineConfig }
