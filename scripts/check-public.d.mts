export interface Hit {
  path: string
  rule: 'key' | 'mail' | 'home' | 'host' | 'registry' | 'file' | 'picture' | 'word'
  match: string
  line: number
}
export const ALLOWED: Array<{ path: string; rule: Hit['rule']; match: RegExp; why: string }>
export function parseWords(text: string): string[]
export function look(path: string, data: Buffer, words?: string[]): Hit[]
export function lookAt(root: string, words?: string[]): { files: number; hits: Hit[] }
export function say(hit: Hit): string
export function option(args: string[], name: string): string | undefined
