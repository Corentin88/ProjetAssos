import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Tests de composants React (jsdom). Distincts des tests de logique pure `node --test` (test/*.test.mjs).
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['test/components/**/*.test.tsx'],
    setupFiles: ['test/components/setup.ts'],
    clearMocks: true,
    coverage: {
      provider: 'v8',
      // Couverture informative : périmètre des composants exercés par ces tests, sans seuil bloquant.
      include: ['src/components/**/*.tsx', 'src/lib/**/*.ts'],
      reporter: ['text-summary', 'html', 'json-summary'],
      reportsDirectory: 'coverage/components',
    },
  },
})
