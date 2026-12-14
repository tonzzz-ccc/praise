import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { createRequire } from 'node:module'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// pdf.js (the PDF viewer) loads the standard PDF fonts on demand from /pdfjs/standard_fonts/.
// They come from the installed pdfjs-dist, served in dev and copied into the build, so the viewer
// never needs the internet.
const FONT_ROUTE = '/pdfjs/standard_fonts/'
const fontDir = path.join(path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts')

function pdfjsFonts() {
  return {
    name: 'praise-pdfjs-fonts',
    configureServer(server) {
      server.middlewares.use(FONT_ROUTE, (req, res, next) => {
        const file = path.join(fontDir, path.basename(decodeURIComponent(req.url.split('?')[0])))
        if (!fs.existsSync(file)) return next()
        res.setHeader('Content-Type', 'application/octet-stream')
        fs.createReadStream(file).pipe(res)
      })
    },
    generateBundle() {
      for (const name of fs.readdirSync(fontDir)) {
        this.emitFile({ type: 'asset', fileName: `${FONT_ROUTE.slice(1)}${name}`, source: fs.readFileSync(path.join(fontDir, name)) })
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), pdfjsFonts()],
  server: {
    // Listen on all interfaces so other PCs on the LAN can open http://<this-pc-ip>:5173.
    host: true,
    // The browser calls /api on the same origin; Vite forwards it to the backend, so no CORS
    // is needed. Override the target with PRAISE_API_URL when the backend is elsewhere.
    // ws: true also forwards the live-notification WebSocket (/api/ws).
    proxy: {
      '/api': { target: process.env.PRAISE_API_URL ?? 'http://127.0.0.1:5050', ws: true, xfwd: true },
    },
  },
  // Same for `vite preview` (serving a production build locally).
  preview: {
    host: true,
  },
})
