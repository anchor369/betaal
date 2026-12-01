import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Short commit id shown in the app, so you can check which build you are on.
// Vercel sets VERCEL_GIT_COMMIT_SHA during its builds; local builds show "local".
const commit = (process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7)

export default defineConfig({
  plugins: [react()],
  define: {
    __BUILD_ID__: JSON.stringify(commit),
  },
})
