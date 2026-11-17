import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// VITE_MOCK=1 → src/api/mock.ts를 dev 미들웨어로 붙여 서버 없이 모든 화면을 본다
function mockPlugin(): Plugin {
  return {
    name: 'demo-mock',
    async configureServer(server) {
      const { handle } = await import('./src/api/mock.ts')
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith('/api/') && !url.startsWith('/__mock_gateway/')) return next()
        let raw = ''
        req.on('data', (c) => { raw += c })
        req.on('end', () => {
          const body = raw && String(req.headers['content-type']).startsWith('application/json') ? JSON.parse(raw) : undefined
          const r = handle(req.method ?? 'GET', url, body, req.headers.cookie ?? '', String(req.headers['x-csrf-token'] ?? ''))
          const headers = r.headers ?? {}
          const isText = typeof r.body === 'string'
          res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
          res.end(isText ? r.body as string : JSON.stringify(r.body ?? null))
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), ...(process.env.VITE_MOCK === '1' ? [mockPlugin()] : [])],
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined) },
  server: {
    // 데모 서버(FastAPI) 개발 포트
    proxy: process.env.VITE_MOCK === '1' ? undefined : { '/api': 'http://localhost:8001' },
  },
})
