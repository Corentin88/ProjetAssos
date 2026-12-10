import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Tests de composants React (jsdom), lancés par `npm run test:components`.
// La logique pure de src/lib est testée à part par `npm test` (node --test, test/*.test.mjs) : sans DOM ni
// bundler, ces tests importent directement les fichiers .ts et restent rapides et sans dépendance.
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
