import type { Hit } from './check-public.mjs'
export function freshCopy(options: { root: string; to: string; author?: string; commit?: string; words?: string[] }): { files: number; hits: Hit[] }
