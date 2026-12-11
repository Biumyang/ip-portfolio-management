import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { createApp } from '../backend/app/app.mjs'
import { httpServer } from '../backend/app/core/http.mjs'

export const desktop = { width: 1440, height: 960 }
export const phone = { width: 390, height: 844 }

export async function browsers(root, options, scenario) {
  const module = process.env.PLAYWRIGHT_MODULE
  const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright-core')
  const app = createApp({ ...options, file: ':memory:', demo: true })
  const server = httpServer(app.router)
  let browser
  try {
    server.listen(app.config.port, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + app.config.port
    browser = await chromium.launch({
      ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}),
      chromiumSandbox: true,
      args: ['--disable-background-networking', '--disable-breakpad', '--no-first-run'],
    })
    const screenshots = process.env.CAPTURE_BROWSER_SCREENSHOTS === 'true' && join(root, 'docs', 'screenshots')
    if (screenshots) await mkdir(screenshots, { recursive: true })

    async function viewport(size, run) {
      const mobile = size === phone
      const context = await browser.newContext({
        viewport: size, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
        serviceWorkers: 'block', timezoneId: 'Asia/Hong_Kong',
      })
      await context.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'))
      const page = await context.newPage()
      page.setDefaultTimeout(9000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.name))
      try {
        const response = await page.goto(origin)
        assert.equal(response.status(), 200)
        const screenshot = async (name) => {
          if (screenshots) await page.screenshot({ path: join(screenshots, name + '.jpg'), type: 'jpeg', quality: 91 })
        }
        const fit = async () => {
          const width = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth,
          }))
          assert.equal(width.viewport, size.width, 'Browser viewport width')
          assert.ok(width.content <= width.viewport, 'Document width must fit the viewport')
        }
        await run({ page, context, origin, screenshot, fit })
        assert.deepEqual(errors, [], 'Uncaught browser errors')
      } finally {
        await context.close()
      }
    }
    await scenario(viewport)
  } finally {
    if (browser) await browser.close()
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    app.close()
  }
}
