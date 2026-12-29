// Measures the board of a change in the browser preview, as no test in a made-up window can: whether each view fits its room, whether words lie over
// words, are smaller than 12 px, or are cut off without a sign. By hand, after a change of its look: node scripts/measure-board.mjs [--boards story,most]
// [--views changed,open,connects,cases] [--sizes 1512x950,tab] [--theme dracula] [--shots <folder>]. The data is that of the preview, made up; with
// --file <board.json> the words of "lengths" are those of a board that was drawn. It measures in the Electron of this repo, as another browser has lines
// that are a pixel higher or lower, in a window that nobody sees, with a server and an empty profile of its own. It ends both.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { click, listed, option, ui, until, wait, withPreview } from './previewBrowser.mjs'

const BOARDS = listed('boards', 'lengths,story,infrastructure,screen,new,faster,most,before-stories,two,usual,full')
const VIEWS = listed('views', 'changed,open,connects,cases')
const SIZES = listed('sizes', '1512x950,1512x865,1190x770,tab,560x800')
/** The tab Graph in a window of the usual size, beside the list of tickets and above the bar of the terminal. */
const TAB = { width: 1271, height: 857 }
const THEME = option('theme')
const SHOTS = option('shots')
const FILE = option('file')
/** Pixels of the screen for each of the page. */
const SCALE = Number(option('scale', '2'))
const PARTS = process.argv.includes('--parts')

/** In a window at least this large the first view has the path of its case, and room to spare: another font or a longer word must not take it away. */
const USUAL = { width: 1400, height: 800 }
const SPARE = 6

/** Runs in the page: by so many pixels it could be lower, and the path, the values and the files would still stand there. */
async function spareOf(order) {
  const [{ fitIn }, tale] = [await import('/src/dashboard/board/story/useFit.ts'), document.querySelector('.tale')]
  const view = tale.querySelector('.tale-in')
  view.style.minHeight = '0'
  const bandAt = (height) => {
    const { shown } = fitIn(view, height, order)
    return [shown.has('way') || shown.has('short'), shown.has('values'), shown.has('where')].filter(Boolean).length
  }
  const all = bandAt(tale.clientHeight)
  let less = 0
  while (less < 60 && bandAt(tale.clientHeight - less - 1) >= all) less++
  view.style.minHeight = ''
  return less
}

/** Runs in the page. */
function measure(usual) {
  const tale = document.querySelector('.tale')
  const view = tale?.querySelector('.tale-in')
  if (!view) return { problems: ['no board'] }
  const problems = []
  const name = (el) => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').trim().replace(/\s+/g, '.')}`
  const { left, top, right, width, height } = tale.getBoundingClientRect()
  const room = { left, top, right, width, height }
  // In a narrow page the boxes stand one below the other, and it scrolls.
  const isNarrow = tale.clientWidth < 720
  if (isNarrow && getComputedStyle(tale).overflowY === 'auto') room.height = Infinity
  else if (view.scrollHeight > tale.clientHeight + 1) problems.push(`${view.scrollHeight - tale.clientHeight} px too high`)
  /** What of a rectangle can be seen, inside of all that cuts it. */
  const seen = (rect, el) => {
    let [left, top, right, bottom] = [rect.left, rect.top, rect.right, rect.bottom]
    for (let p = el; p && p !== tale; p = p.parentElement) {
      if (getComputedStyle(p).overflow === 'visible') continue
      const r = p.getBoundingClientRect()
      ;[left, top, right, bottom] = [Math.max(left, r.left), Math.max(top, r.top), Math.min(right, r.right), Math.min(bottom, r.bottom)]
    }
    return { left, top, right, bottom }
  }
  const lines = []
  const least = { px: Infinity, el: '' }
  const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement
    if (node.textContent.trim() === '' || el.closest('.sr-only') || !el.checkVisibility({ visibilityProperty: true })) continue
    const px = parseFloat(getComputedStyle(el).fontSize)
    if (px < least.px) Object.assign(least, { px, el: name(el) })
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) {
      const its = seen(rect, el)
      if (its.right - its.left < 1 || its.bottom - its.top < 1) continue
      if (its.left < room.left - 1 || its.right > room.right + 1 || its.top < room.top - 1 || its.bottom > room.top + room.height + 1) problems.push(`out of the page: ${name(el)}`)
      const box = el.closest('.tale-box, .wire-note, .wire-card, .tale-row-box')?.getBoundingClientRect()
      if (box && (its.right > box.right + 1 || its.bottom > box.bottom + 1)) problems.push(`out of its box: ${name(el)}`)
      lines.push({ ...its, el, node })
    }
  }
  const has = (kind) => view.querySelector(`[data-fit="${kind}"]`)?.classList.contains('is-in')
  if (width >= usual.width && height >= usual.height && has('short') === false && !has('way')) problems.push('the path of the case is only its heading')
  if (least.px < 12) problems.push(`${least.px} px: ${least.el}`)
  for (const [i, a] of lines.entries())
    for (const b of lines.slice(i + 1)) {
      if (a.node === b.node) continue
      const [wide, high] = [Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)]
      // The boxes of letters are higher than the letters.
      if (wide > 2 && high > 5) problems.push(`over each other: ${name(a.el)} and ${name(b.el)}`)
    }
  const isBeside = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3
  for (const el of view.querySelectorAll('.board-place')) {
    const its = lines.filter((l) => el.contains(l.el))
    if (its.some((l) => !isBeside(l, its[0]))) problems.push(`a file's name over several lines: ${name(el.parentElement)}`)
  }
  for (const el of view.querySelectorAll('svg.icon')) {
    const its = lines.filter((l) => el.parentElement.contains(l.el))
    if (its.length > 0 && !its.some((l) => isBeside(l, el.getBoundingClientRect()))) problems.push(`a sign alone in its line: ${name(el.parentElement)}`)
  }
  for (const el of view.querySelectorAll('*')) {
    const style = getComputedStyle(el)
    if (el.closest('.sr-only, svg') || !el.checkVisibility() || style.overflow === 'visible') continue
    const [isWide, isHigh] = [el.scrollWidth > el.clientWidth + 1, el.scrollHeight > el.clientHeight + 2]
    const hasSign = style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none'
    if (hasSign || (!isWide && !isHigh)) continue
    const scrolls = (isWide && /auto|scroll/.test(style.overflowX)) || (isHigh && /auto|scroll/.test(style.overflowY))
    // The code may be longer than its room, and so may the words beside it: there is a bar, and the keyboard reaches it.
    if (!scrolls || !el.matches('.tale-lines, .tale-does, .tale-trail')) problems.push(`${scrolls ? 'scrolls' : 'cut off'}: ${name(el)}`)
  }
  return {
    room: `${tale.clientWidth}x${tale.clientHeight}`,
    tight: view.className.replace(/tale-in|is-open/g, '').trim(),
    without: [...new Set([...view.querySelectorAll('[data-fit]:not(.is-in)')].map((el) => el.dataset.fit.split(' ')[0]))].join(),
    least: least.px,
    parts: [...view.querySelectorAll('[data-fit]')].map((el) => `${el.dataset.fit}:${el.offsetHeight}`).join(' '),
    problems: [...new Set(problems)]
  }
}

async function openBoard(page, board, size) {
  const isTab = size === 'tab'
  const [width, height] = isTab ? [TAB.width, TAB.height] : size.split('x').map(Number)
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: SCALE, mobile: false })
  await page.send('Page.navigate', { url: `${page.url}preview.html?${isTab ? '' : 'popout=SHOP-214&page=board&'}pull=read&board=${board}` })
  await wait(400)
  await until(page, isTab ? '.tabs' : '.tale')
  if (THEME) await page.js(`import('/src/api.ts').then((m) => m.getApi().settings.patch({ appearance: { themeMode: 'dark', themeDark: ${JSON.stringify(THEME)} } })).then(async (settings) => { (await import('/src/store.ts')).useUi.setState({ settings }) })`)
  if (!isTab) return until(page, '.tale')
  await wait(900)
  await ui(page, `useUi.getState().select('SHOP-214'); useUi.getState().setTab('graph'); useUi.setState({ terminalCollapsed: true })`)
  return until(page, '.tale')
}

/** As in StoryBoard.tsx. */
const ORDER = ['more', 'note', 'real', 'foot', 'band', 'short', 'values', 'where', 'way', 'large', 'last']
const VIEW = { changed: 1, open: 1, connects: 2, cases: 3 }
let bad = 0
await withPreview(5310, async (page) => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  for (const board of BOARDS)
    for (const size of SIZES) {
      if (!(await openBoard(page, board, size))) {
        console.log(`${board} ${size}: no board`)
        bad++
        continue
      }
      for (const view of VIEWS) {
        await click(page, `.tale-views button:nth-child(${VIEW[view]})`)
        if (view === 'open') {
          await wait(100)
          await click(page, '[data-box="now"]')
        }
        await wait(450)
        const { problems, ...its } = await page.js(`(${measure})(${JSON.stringify(USUAL)})`)
        // In a low page the code opens in a window of its own.
        // With every text as long as it may be the lanes take the room.
        if (board === 'most') problems.splice(0, problems.length, ...problems.filter((p) => !p.startsWith('the path')))
        const isNothing = view === 'open' && !(await page.js(`!!document.querySelector('.tale-below')`))
        if (!isNothing) {
          const spare = view === 'changed' && !its.tight.includes('is-over') ? await page.js(`(${spareOf})(${JSON.stringify(ORDER)})`) : undefined
          if (spare < SPARE && size === '1512x865' && board !== 'most') problems.push(`only ${spare} px to spare`)
          console.log([`${board} ${size} ${view}`, its.room, spare !== undefined && `${spare} px to spare`, its.tight, its.without && `without ${its.without}`, `least ${its.least}`].filter(Boolean).join(' · '))
          bad += problems.length
          if (PARTS) console.log(`   ${its.parts}`)
          for (const p of problems.slice(0, 12)) console.log(`   ! ${p}`)
          if (SHOTS) writeFileSync(join(SHOTS, `${board}-${size}-${view}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
        }
        if (view === 'open') await page.js(`[...document.querySelectorAll('.tale-below header button')].at(-1)?.click()`)
      }
    }
}, FILE && { for: '*demoLengths.ts*', text: () => `export const REAL_LENGTHS = ${JSON.stringify(JSON.parse(readFileSync(FILE, 'utf8')).drawn.board)}` })
console.log(bad === 0 ? 'Nothing is wrong.' : `${bad} faults.`)
process.exit(bad === 0 ? 0 : 1)
