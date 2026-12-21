import { startServer } from './routes/api.js'

startServer().catch((err) => {
  console.error('[API-Lens] Failed to start:', err)
  process.exit(1)
})
