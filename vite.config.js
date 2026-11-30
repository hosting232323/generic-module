import vue from '@vitejs/plugin-vue'
import vuetify, { transformAssetUrls } from 'vite-plugin-vuetify'
import cssInjectedByJsPlugin from 'vite-plugin-css-injected-by-js'

import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [
    vue({
      template: { transformAssetUrls }
    }),
    vuetify({
      autoImport: true
    }),
    // Le funzioni pure (entry generic-module-utils) non hanno CSS proprio: lo
    // stile va iniettato solo nel bundle completo con i componenti Vuetify e nel
    // chunk di Klaro, ognuno col proprio CSS (relativeCSSInjection): cosi' il CSS di
    // Klaro arriva solo quando il banner viene caricato.
    cssInjectedByJsPlugin({
      relativeCSSInjection: true,
      jsAssetsFilterFunction: (chunk) => chunk.fileName === 'generic-module.es.js' || chunk.fileName.startsWith('klaroLoader')
    })
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
    extensions: ['.js', '.json', '.jsx', '.mjs', '.ts', '.tsx', '.vue']
  },
  build: {
    outDir: 'dist',
    cssCodeSplit: true,
    lib: {
      entry: {
        'generic-module': fileURLToPath(new URL('./src/index.js', import.meta.url)),
        'generic-module-utils': fileURLToPath(new URL('./src/utils-entry.js', import.meta.url))
      },
      name: 'generic-module',
      fileName: (format, entryName) => `${entryName}.${format}.js`,
      formats: ['es']
    },
    rollupOptions: {
      external: [
        'vue',
        'vue-router',
        'pinia',
        /^vuetify/
      ]
    }
  }
})
