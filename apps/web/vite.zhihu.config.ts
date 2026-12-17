import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { createBaseUiSourceAliases } from '../../packages/base-ui/source-aliases'
import { createUiSourceAliases } from '../../packages/ui/source-aliases'

// The CLI serves only the reader entry, without the public site's router or API.
export default defineConfig({
  root: resolve(__dirname, 'src/modules/zhihu-reader'),
  publicDir: false,
  envDir: false,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      ...createBaseUiSourceAliases(
        resolve(__dirname, '../../packages/base-ui/src')
      ),
      ...createUiSourceAliases(resolve(__dirname, '../../packages/ui/src')),
      {
        find: '@sun-world/icons',
        replacement: resolve(__dirname, '../../packages/icons/src'),
      },
    ],
  },
  build: {
    outDir: resolve(__dirname, '../../tools/zhihu-reader/dist'),
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        entryFileNames: 'reader.js',
        assetFileNames: 'reader[extname]',
      },
    },
  },
})
