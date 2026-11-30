import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    // Node 25+ ships its own localStorage global, which hides jsdom's storage in tests.
    execArgv: ['--no-experimental-webstorage'],
  },
})
