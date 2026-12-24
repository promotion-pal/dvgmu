import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { pathToFileURL } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { defineConfig, loadEnv, type Connect, type Plugin, type ProxyOptions } from 'vite'

const tasksProxyTarget = process.env.TASKS_PROXY_TARGET

function tasksProxy(target: string): Record<string, ProxyOptions> {
  return {
    '^/tasks-api/tasks\\.service\\.': {
      target,
      changeOrigin: true,
      rewrite: (pathname) => pathname.replace('/tasks-api', ''),
      configure(proxy) {
        proxy.on('proxyReq', (request) => {
          request.removeHeader('cookie')
          request.removeHeader('authorization')
        })
      },
    },
  }
}

type FeedHandler = (req: IncomingMessage, res: ServerResponse, api: string) => Promise<void>

function calendarFeed(api: string): Plugin {
  const middleware = (load: () => Promise<{ serveCalendar: FeedHandler }>): Connect.NextHandleFunction =>
    (req, res, next) => {
      if (!req.url?.startsWith('/calendar/') || !req.url.split('?')[0].endsWith('/schedule.ics')) return next()
      load().then(module => module.serveCalendar(req, res, api)).catch(next)
    }
  return {
    name: 'schedule-calendar-feed',
    configureServer(server) {
      server.middlewares.use(middleware(async () => {
        const { serveCalendar } = await server.ssrLoadModule('/server/calendar-feed.ts')
        return { serveCalendar }
      }))
    },
    configurePreviewServer(server) {
      const file = pathToFileURL(path.join(server.config.root, 'dist-server/calendar-feed.js')).href
      server.middlewares.use(middleware(() => import(file)))
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    calendarFeed(process.env.CALENDAR_API_URL || loadEnv(mode, process.cwd()).VITE_API_URL || 'http://localhost:18200'),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  // The SSR feed shares the portal's generated TypeScript contracts.
  ssr: { noExternal: ['@fesmu/contract'] },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    fs: { allow: ['.', '../../../packages/ts', '../../../node_modules'] },
    proxy: tasksProxy(tasksProxyTarget ?? 'http://127.0.0.1:4052'),
  },
  preview: {
    host: true,
    allowedHosts: ['core.fesmu.ru', 'localhost'],
    proxy: tasksProxyTarget ? tasksProxy(tasksProxyTarget) : {},
  },
}))
