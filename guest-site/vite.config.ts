import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the API calls go to /api on this server and are proxied to
// the backend (default http://localhost:8000, override with API_PROXY_TARGET).
export default defineConfig({
    plugins: [react()],
    // The Framer runtime (unframer) is one ~930 kB chunk shared by every page.
    build: { chunkSizeWarningLimit: 1000 },
    server: {
        proxy: {
            '/api': process.env.API_PROXY_TARGET || 'http://localhost:8000',
            '/health': process.env.API_PROXY_TARGET || 'http://localhost:8000',
        },
    },
})
