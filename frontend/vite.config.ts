import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// These two headers let the page share memory between threads, which makes proving about twice as fast.
// Without them the game still works, on one thread.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { headers },
  preview: { headers },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 }, // the prover is one large WASM file
  // bb.js finds its own workers by URL, which bundling it ahead of time would break.
  optimizeDeps: { exclude: ['@aztec/bb.js', '@noir-lang/noir_js', '@noir-lang/acvm_js', '@noir-lang/noirc_abi'], include: ['@aztec/bb.js > pako'] },
});
