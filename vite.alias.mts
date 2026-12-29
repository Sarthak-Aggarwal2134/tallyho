// Names that the window's code is built with, in the app and in the preview (electron.vite.config.ts, vite.preview.config.mts).
import { resolve } from 'node:path'

export const windowAlias = {
  '@shared': resolve(import.meta.dirname, 'src/shared'),
  // Its version for a browser asks the page, and the worker that colours a language has none. Vite takes that version for a worker too.
  'decode-named-character-reference': resolve(import.meta.dirname, 'node_modules/decode-named-character-reference/index.js')
}
