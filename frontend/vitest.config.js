import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Component tests (React + jsdom). Pure utilities keep using node:test.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.component.test.jsx'],
    restoreMocks: true,
  },
});
