import { createApp } from './app.mjs'
import { httpServer } from './core/http.mjs'

try {
  const app = createApp()
  const server = httpServer(app.router)
  server.on('error', (error) => {
    console.error('Local listener failed (' + error.code + ').')
    app.close()
    process.exitCode = 1
  })
  server.listen(app.config.port, '127.0.0.1', () => console.log('IP Portfolio Management · http://127.0.0.1:' + app.config.port))
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => app.close()))
} catch {
  console.error('Unable to start the portfolio. Verify the local data directory and environment configuration.')
  process.exitCode = 1
}
