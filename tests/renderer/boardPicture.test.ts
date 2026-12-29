// "Copy as picture" without a real window: what main is asked for, when the buttons are away, and what is said when there is none.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { copyAsPicture, seenPart } from '../../src/renderer/src/dashboard/board/story/picture'

const STAMP = { key: 'SHOP-9', title: 'The export tries again', day: '29 Dec 2026' }
const [TAKEN, STAMPED] = [new Uint8Array([1]), new Uint8Array([1, 2])]
let el: HTMLElement
beforeEach(() => {
  el = document.createElement('article')
  el.getBoundingClientRect = () => ({ left: 0, top: 44, right: 900, bottom: 700 }) as DOMRect
  document.body.append(el)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => (document.body.replaceChildren(), vi.restoreAllMocks()))

it('is of what is seen: a board that reaches out of the window is cut there', () => {
  const window = { innerWidth: 1000, innerHeight: 800 }
  expect(seenPart({ left: 10, top: 44, right: 900, bottom: 700 }, window)).toEqual({ x: 10, y: 44, width: 890, height: 656 })
  expect(seenPart({ left: -20, top: -5, right: 1200, bottom: 900 }, window)).toEqual({ x: 0, y: 0, width: 1000, height: 800 })
})

it('is taken while the buttons are away, gets the key and the day, and goes to the clipboard', async () => {
  const seen: unknown[] = []
  const api = {
    picture: vi.fn(async () => (seen.push(el.hasAttribute('data-pictured')), TAKEN)),
    copyPicture: vi.fn(async () => (seen.push(el.hasAttribute('data-pictured')), true))
  }
  const stamped = vi.fn(async () => STAMPED)
  expect(await copyAsPicture('t', el, STAMP, { api, stamped })).toBe(true)
  expect(seen).toEqual([true, false])
  expect(api.picture.mock.calls).toEqual([['t', { x: 0, y: 44, width: 900, height: 656 }]])
  expect(stamped.mock.calls).toEqual([[TAKEN, STAMP, el, 900]])
  expect(api.copyPicture.mock.calls).toEqual([['t', STAMPED]])
})

it('that there is none of is not said to be copied, and the buttons are there again', async () => {
  const [copyPicture, stamped] = [vi.fn(async () => true), vi.fn(async () => STAMPED)]
  const fails = async (): Promise<never> => Promise.reject(new Error('x'))
  for (const its of [{ api: { picture: async () => null, copyPicture }, stamped }, { api: { picture: fails, copyPicture }, stamped }, { api: { picture: async () => TAKEN, copyPicture }, stamped: async () => null }, { api: { picture: async () => TAKEN, copyPicture: async () => false }, stamped }]) {
    expect([await copyAsPicture('t', el, STAMP, its), el.hasAttribute('data-pictured')]).toEqual([false, false])
  }
  expect(copyPicture).not.toHaveBeenCalled()
})
