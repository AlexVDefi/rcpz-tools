import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  publicDir: false,
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
      assimpjs: fileURLToPath(new URL('./node_modules/assimpjs', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist-lite',
    emptyOutDir: true,
    lib: { entry: fileURLToPath(new URL('./src/lite/roster-viewer.ts', import.meta.url)), formats: ['es'], fileName: () => 'roster-viewer.js' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
