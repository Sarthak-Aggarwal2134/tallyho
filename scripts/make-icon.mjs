// Renders resources/icon.svg to resources/icon.png: 1024 × 1024 with transparent corners, drawn by Electron itself in
// an offscreen window (no image libraries). Usage: npx electron scripts/make-icon.mjs
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'

const SIZE = 1024
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'resources/icon.png')
// A throwaway profile in the OS temp folder (like the smoke runs'), so nothing lands under Application Support.
// Chromium writes to it while it shuts down, so it is left for the OS to clear.
app.setPath('userData', mkdtempSync(join(tmpdir(), 'td-icon-')))
// Software output: the same pixels on every machine, and an offscreen window at a scale factor of 1.
app.disableHardwareAcceleration()

/** Red, green, blue and alpha of one pixel of a BGRA bitmap. */
function pixel(bitmap, x, y) {
  const i = (y * SIZE + x) * 4
  return { r: bitmap[i + 2], g: bitmap[i + 1], b: bitmap[i], a: bitmap[i + 3] }
}

async function render() {
  const svg = readFileSync(join(root, 'resources/icon.svg'))
  const html = `<!doctype html><html><head><style>html,body{margin:0;background:transparent}img{display:block}</style></head>
<body><img width="${SIZE}" height="${SIZE}" src="data:image/svg+xml;base64,${svg.toString('base64')}"></body></html>`
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true }
  })
  // did-finish-load waits for the image; then wait for a frame painted after it.
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`)
  const painted = new Promise((done) => win.webContents.once('paint', done))
  win.webContents.invalidate()
  await painted
  let image = await win.webContents.capturePage()
  const { width, height } = image.getSize()
  if (width !== SIZE || height !== SIZE) image = image.resize({ width: SIZE, height: SIZE, quality: 'best' })

  // The corners must be see-through and the middle (the fifth stroke crosses it) solid, or the window was not transparent.
  const bitmap = image.toBitmap()
  const corner = pixel(bitmap, 4, 4)
  const middle = pixel(bitmap, SIZE / 2, SIZE / 2)
  if (corner.a !== 0 || middle.a !== 255) throw new Error(`unexpected alpha: corner ${corner.a}, middle ${middle.a}`)
  writeFileSync(out, image.toPNG())
  console.log(`make-icon: wrote ${out} (${SIZE}×${SIZE}, captured at ${width}×${height})`)
}

app
  .whenReady()
  .then(render)
  .then(
    () => app.quit(),
    (err) => {
      console.error(`make-icon: ${err instanceof Error ? err.message : String(err)}`)
      app.exit(1)
    }
  )
