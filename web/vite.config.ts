import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// base './' keeps every asset and data URL relative, so dist/ works from any static host path
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      // react-compiler-runtime (pulled in by @xyflow/react) ships a "use no memo" directive the bundler drops; harmless
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.id?.includes('react-compiler-runtime')) return;
        warn(warning);
      },
    },
  },
});
