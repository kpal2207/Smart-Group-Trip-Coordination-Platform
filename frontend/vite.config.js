import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Libraries change far less often than app code; separate chunks let browsers
// keep them cached across deployments.
const VENDOR_CHUNKS = {
  react: ['react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler'],
  supabase: ['@supabase'],
  query: ['@tanstack'],
  maps: ['leaflet', 'react-leaflet', '@react-leaflet'],
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          const path = id.split('node_modules/').pop()
          for (const [chunk, packages] of Object.entries(VENDOR_CHUNKS)) {
            if (packages.some((name) => path === name || path.startsWith(`${name}/`))) return `vendor-${chunk}`
          }
          return undefined
        },
      },
    },
  },
})
