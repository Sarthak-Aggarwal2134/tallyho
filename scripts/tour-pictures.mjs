// Takes the pictures of the app anew from the browser preview, by hand, after a change of its look: node scripts/tour-pictures.mjs [--only way-list,board]
// [--sheet <file.png>]. All that is in them is made up. `way-…` are the large ones of the tour (assets/way/, light and dark), `doc-…` those of the README and
// the manual (docs/screenshots/), and each other one is the small picture of that entry of the guide (assets/tour/). It ends with 1 when a picture that the
// app asks for has no recipe here, or when a place that a recipe names is not there. With --sheet all that were taken stand on one page, to be looked at.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { option, until, wait, withPreview } from './previewBrowser.mjs'
import { RECIPES } from './tourRecipes.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const ONLY = option('only')?.split(',')
const SHEET = option('sheet')

/** How large each kind is, in pixels of its file (a `doc` one at most: a part of the window is not blown up), and how much of the picture may be lost for a smaller one. */
const KINDS = {
  way: { width: 1120, quality: 72, themes: ['light', 'dark'], file: (id, theme) => `src/renderer/src/assets/way/${id.slice(4)}-${theme}.webp` },
  doc: { width: 2000, quality: 78, themes: ['light'], file: (id) => `docs/screenshots/${id.slice(4)}.webp` },
  small: { width: 352, quality: 62, themes: ['light'], file: (id) => `src/renderer/src/assets/tour/${id}.webp` }
}
const kindOf = (id) => (id.startsWith('way-') ? 'way' : id.startsWith('doc-') ? 'doc' : 'small')

/** Before the page draws anything: the line on top of the preview is no part of the app, a window that nobody sees has the focus, and no caret blinks. */
const BEFORE = `document.hasFocus = () => true
addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>.preview-banner{display:none!important}*{caret-color:transparent!important}</style>'))
try { localStorage.clear(); sessionStorage.clear() } catch {}`

/** What a recipe can do in the page. */
const handle = (page) => {
  const js = (text) => page.js(text)
  /** A selector; "=" and all the words of a button, or its name; or "^" and how its words begin. */
  const found = (what) => {
    // "~" and how the words of anything begin: the smallest thing on the page that says so.
    if (what[0] === '~') return `[...document.querySelectorAll('body *')].findLast((b) => b.textContent.trim().startsWith(${JSON.stringify(what.slice(1))}) && b.getBoundingClientRect().width > 0)`
    if (!/^[=^]/.test(what)) return `document.querySelector(${JSON.stringify(what)})`
    const words = JSON.stringify(what.slice(1))
    const is = what[0] === '=' ? `b.textContent.trim() === ${words} || b.getAttribute('aria-label') === ${words}` : `b.textContent.trim().startsWith(${words})`
    return `[...document.querySelectorAll('button, a, label, [role="menuitem"], summary')].find((b) => ${is})`
  }
  const need = async (what) => {
    for (let i = 0; i < 60; i++) {
      if (await js(`!!${found(what)}`)) return
      await wait(100)
    }
    throw new Error(`there is no ${what}`)
  }
  const boxOf = async (what) => {
    await need(what)
    return js(`(() => { const r = ${found(what)}.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`)
  }
  /** As a mouse would, in the middle of something. */
  const mouse = async (what, types, button = 'none') => {
    const r = await boxOf(what)
    for (const type of types) await page.send('Input.dispatchMouseEvent', { type, x: r.x + Math.min(r.width / 2, 120), y: r.y + r.height / 2, button, clickCount: 1 })
    await wait(900)
  }
  return {
    js,
    wait,
    need,
    boxOf,
    /** Around all of these at once: what has no box of its own has one for each of its parts. */
    boxAll: async (selector) => {
      await need(selector)
      return js(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0); const [x, y] = [Math.min(...all.map((r) => r.x)), Math.min(...all.map((r) => r.y))]; return { x, y, width: Math.max(...all.map((r) => r.right)) - x, height: Math.max(...all.map((r) => r.bottom)) - y } })()`)
    },
    hover: (what) => mouse(what, ['mouseMoved']),
    rightClick: (what) => mouse(what, ['mouseMoved', 'mousePressed', 'mouseReleased'], 'right'),
    key: async (name) => {
      for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: name, code: name })
      await wait(300)
    },
    /** Nothing but these is seen: the rest keeps its room. */
    only: (...selectors) =>
      js(`document.head.insertAdjacentHTML('beforeend', ${JSON.stringify(`<style>body *{visibility:hidden}${selectors.map((s) => `${s},${s} *`).join(',')}{visibility:visible}</style>`)})`),
    click: async (what) => {
      await need(what)
      await js(`${found(what)}.click()`)
      await wait(350)
    },
    /** The same, when it is there. */
    maybe: async (what) => js(`${found(what)}?.click()`).then(() => wait(150)),
    /** As somebody would, so that React hears of it. */
    type: async (what, words) => {
      await need(what)
      await js(`(() => { const el = ${found(what)}; el.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(words)}); el.dispatchEvent(new Event('input', { bubbles: true })); return 1 })()`)
      await wait(300)
    },
    /** In the app's own store: \`s\` is its state. */
    ui: async (does) => {
      await js(`import('/src/store.ts').then(({ useUi }) => { const s = useUi.getState(); ${does}; return 1 })`)
      await wait(500)
    }
  }
}

async function take(page, id, recipe, theme) {
  const kind = KINDS[kindOf(id)]
  const [width, height] = recipe.window ?? [1280, 800]
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: recipe.theme ?? theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
  // A window that nobody sees marks what has the keyboard all the same.
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await page.send('Page.navigate', { url: 'about:blank' })
  await wait(200)
  await page.send('Page.navigate', { url: `${page.url}preview.html?${recipe.query ?? ''}` })
  await wait(800)
  if (!(await until(page, recipe.ready ?? '.ticket-row'))) throw new Error('the preview did not come up')
  await wait(1500)
  const it = handle(page)
  const clip = (await recipe.does?.(it)) ?? recipe.clip ?? { x: 0, y: 0, width, height }
  await wait(400)
  const { data } = await page.send('Page.captureScreenshot', { format: 'webp', quality: recipe.quality ?? kind.quality, clip: { ...clip, scale: (kindOf(id) === 'doc' ? Math.min(kind.width, clip.width * 2) : kind.width) / clip.width / 2 } })
  const file = resolve(ROOT, kind.file(id, theme))
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, Buffer.from(data, 'base64'))
  return file
}

/** The names of the small pictures that the list of features asks for. */
const asked = [...readFileSync(resolve(ROOT, 'src/renderer/src/onboarding/features.ts'), 'utf8').matchAll(/image: picture\('([\w-]+)'\)/g)].map((m) => m[1])
const without = asked.filter((id) => !(id in RECIPES))
for (const id of ONLY ?? []) if (!(id in RECIPES)) without.push(id)

const [taken, failed] = [[], []]
await withPreview(5328, async (page) => {
  await page.send('Page.enable')
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: BEFORE })
  for (const [id, recipe] of Object.entries(RECIPES)) {
    if (ONLY && !ONLY.includes(id)) continue
    for (const theme of KINDS[kindOf(id)].themes) {
      try {
        const file = await take(page, id, recipe, theme)
        taken.push(file)
        console.log(`${id} ${theme}: ${Math.round(statSync(file).size / 102.4) / 10} KB`)
      } catch (err) {
        failed.push(id)
        console.log(`! ${id} ${theme}: ${err.message}`)
      }
    }
  }
  if (SHEET && taken.length > 0) {
    const isLarge = taken.some((f) => !f.includes('assets/tour/'))
    const [width, columns] = isLarge ? [560, 3] : [352, 5]
    const html = `<body style="margin:0;background:#777;font:13px sans-serif"><div style="display:grid;grid-template-columns:repeat(${columns},${width}px);gap:8px;padding:8px">${taken.map((f) => `<div>${basename(f)}<img style="display:block;width:100%" src="data:image/webp;base64,${readFileSync(f).toString('base64')}"></div>`).join('')}</div>`
    const size = { width: columns * (width + 8) + 8, deviceScaleFactor: 1, mobile: false }
    await page.send('Emulation.setDeviceMetricsOverride', { ...size, height: 600 })
    await page.send('Page.navigate', { url: 'about:blank' })
    await wait(200)
    await page.js(`document.write(${JSON.stringify(html)}); document.close(); Promise.all([...document.images].map((i) => i.decode())).then(() => 1)`)
    await page.send('Emulation.setDeviceMetricsOverride', { ...size, height: await page.js('document.documentElement.scrollHeight') })
    await wait(200)
    writeFileSync(SHEET, Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  }
})
if (without.length > 0) console.log(`No recipe in scripts/tourRecipes.mjs for: ${without.join(', ')}`)
console.log(`${taken.length} taken, ${failed.length} failed.`)
process.exit(without.length + failed.length === 0 ? 0 : 1)
