// The browser preview in a window that nobody sees, for the scripts that measure it or take its picture: the Electron of this repo, as another browser has
// lines that are a pixel higher or lower, with an empty profile of its own. Whoever opens one ends it.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createServer } from 'vite'

/** One empty window that is never shown, and no sign of it in the Dock. */
const WINDOW = `const { app, BrowserWindow } = require('electron')
app.setActivationPolicy?.('prohibited')
app.whenReady().then(() => new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } }).loadURL('about:blank'))`

export const wait = (ms) => new Promise((done) => setTimeout(done, ms))

/** The value behind `--name`, or `other`. */
export const option = (name, other) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? other : process.argv[at + 1]
}
export const listed = (name, other) => option(name, other).split(',')

/** The package downloads its program by itself when it is asked for its path, so that is looked at first: this script fetches nothing. */
function electronPath() {
  const require = createRequire(import.meta.url)
  try {
    const folder = dirname(require.resolve('electron/package.json'))
    const path = join(folder, 'dist', readFileSync(join(folder, 'path.txt'), 'utf8').trim())
    if (existsSync(path)) return path
  } catch {
    // The same as without the program.
  }
  console.error('Electron is not installed here, and this script downloads nothing. Run "npm install" first, then this script again.')
  process.exit(1)
}

async function browse(url, answer) {
  const program = electronPath()
  const profile = mkdtempSync(join(tmpdir(), 'tallyho-preview-'))
  writeFileSync(join(profile, 'main.cjs'), WINDOW)
  const electron = spawn(program, ['--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', join(profile, 'main.cjs')], { stdio: ['ignore', 'ignore', 'pipe'] })
  const end = async () => {
    electron.kill()
    await wait(300)
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  }
  try {
    const port = await new Promise((done, fail) => {
      electron.on('exit', () => fail(new Error('Electron has ended by itself.')))
      setTimeout(() => fail(new Error('Electron does not answer.')), 15_000)
      electron.stderr.on('data', (text) => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(String(text))?.[1] && done(/:(\d+)\//.exec(String(text))[1]))
    })
    let its
    for (let i = 0; i < 80 && !its; i++) {
      its = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
      if (!its) await wait(100)
    }
    const ws = new WebSocket(its.webSocketDebuggerUrl)
    await new Promise((done, fail) => Object.assign(ws, { onopen: done, onerror: fail }))
    const open = new Map()
    ws.onmessage = ({ data }) => {
      const { id, method, params, result, error } = JSON.parse(data)
      if (method === 'Fetch.requestPaused') void send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from(answer.text()).toString('base64') })
      open.get(id)?.(result ?? error)
      open.delete(id)
    }
    let last = 0
    // What is asked of a page that is just going away gets no answer.
    const send = (method, params = {}) =>
      new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error(`no answer to ${method}`)), 20_000)
        open.set(++last, (answer) => (clearTimeout(timer), done(answer)))
        ws.send(JSON.stringify({ id: last, method, params }))
      })
    const js = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result?.value
    }
    if (answer) await send('Fetch.enable', { patterns: [{ urlPattern: answer.for }] })
    return { url, send, js, end }
  } catch (err) {
    await end()
    throw err
  }
}

/**
 * Serves the preview on this port and gives its page to `use`; ends both, whatever happens. With `answer`, what the server has for an address like
 * `answer.for` is replaced by the module `answer.text()`.
 */
export async function withPreview(port, use, answer) {
  const server = await createServer({ configFile: resolve(import.meta.dirname, '../vite.preview.config.mts'), logLevel: 'error', server: { port } })
  await server.listen()
  try {
    const page = await browse(server.resolvedUrls.local[0], answer)
    try {
      return await use(page)
    } finally {
      await page.end()
    }
  } finally {
    await server.close()
  }
}

/** Until it is there, for five seconds. */
export async function until({ js }, what) {
  for (let i = 0; i < 50; i++) {
    if (await js(`!!document.querySelector(${JSON.stringify(what)})`)) return true
    await wait(100)
  }
  return false
}
export const click = ({ js }, what) => js(`document.querySelector(${JSON.stringify(what)})?.click()`)
/** Runs `does` in the page, with the app's own store. */
export const ui = ({ js }, does) => js(`import('/src/store.ts').then(({ useUi }) => { ${does}; return 1 })`)
