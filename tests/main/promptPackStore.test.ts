import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PromptPackInfo } from '@shared/ipc'
import type { PromptPack } from '@shared/promptPack'
import { createPromptPackStore, packHash } from '../../src/main/prompts/promptPackStore'

let root: string
let dir: string
let outside: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-packs-'))
  dir = join(root, 'prompt-packs')
  outside = join(root, 'elsewhere')
  await mkdir(dir)
  await mkdir(outside)
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const pack = (over: Partial<PromptPack> = {}): PromptPack => ({
  format: 1,
  id: 'team',
  name: 'Team style',
  author: 'Sam Doe',
  additions: { jira: 'Quote the ticket key in every commit.' },
  ...over
})
const put = (name: string, value: unknown): Promise<void> => writeFile(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value))
const byFile = (list: PromptPackInfo[], file: string): PromptPackInfo | undefined => list.find((p) => p.file === file)

describe('createPromptPackStore: list and get', () => {
  it('lists valid packs in full and invalid files with plain reasons, checked again on every list', async () => {
    await put('team.json', pack())
    await put('broken.json', { ...pack({ id: 'broken' }), additions: { jira: 5 } })
    const store = createPromptPackStore(dir)
    const list = await store.list()
    expect(byFile(list, 'team.json')).toEqual({ id: 'team', name: 'Team style', author: 'Sam Doe', file: 'team.json', problems: [], pack: pack(), hash: packHash(pack()) })
    expect(byFile(list, 'broken.json')).toEqual({ id: 'broken.json', name: 'broken.json', file: 'broken.json', problems: ['additions.jira: expected text'] })
    expect(await store.get('team')).toEqual({ pack: pack(), hash: packHash(pack()) })
    await put('team.json', { ...pack(), additions: { jira: ['now a list'] } })
    expect(byFile(await store.list(), 'team.json')?.pack).toBeUndefined()
    expect(await store.get('team')).toBeNull()
    expect(await store.get('missing')).toBeNull()
  })

  it("each usable pack carries its content hash: new text gives a new hash; the file's spacing does not count", async () => {
    await put('team.json', pack())
    const store = createPromptPackStore(dir)
    const first = byFile(await store.list(), 'team.json')?.hash
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    await put('team.json', JSON.stringify(pack(), null, 4))
    expect(byFile(await store.list(), 'team.json')?.hash).toBe(first)
    await put('team.json', pack({ additions: { jira: 'Something else.' } }))
    expect(byFile(await store.list(), 'team.json')?.hash).not.toBe(first)
  })

  it('without a folder, lists nothing and creates nothing', async () => {
    const store = createPromptPackStore(join(root, 'none'))
    expect(await store.list()).toEqual([])
    expect(await store.get('team')).toBeNull()
    expect(await readdir(root)).not.toContain('none')
  })

  it('a link outside the folder, a folder and a file over 16 KB are listed with reasons and never read', async () => {
    await writeFile(join(outside, 'secret.json'), JSON.stringify(pack({ id: 'secret', name: 'Secret' })))
    await symlink(join(outside, 'secret.json'), join(dir, 'secret.json'))
    await mkdir(join(dir, 'folder.json'))
    await put('huge.json', JSON.stringify(pack({ id: 'huge' })).replace('{', `{"pad":"${'x'.repeat(17 * 1024)}",`))
    const store = createPromptPackStore(dir)
    const list = await store.list()
    expect(byFile(list, 'secret.json')?.problems).toEqual(['The file points outside the prompt packs folder.'])
    expect(list.some((p) => p.name === 'Secret')).toBe(false)
    expect(await store.get('secret')).toBeNull()
    expect(byFile(list, 'folder.json')?.problems).toEqual(['Not a file.'])
    expect(byFile(list, 'huge.json')?.problems).toEqual(['The prompt pack file is larger than 16 KB.'])
  })

  it('two files with one id: <id>.json wins, and get returns that one', async () => {
    await put('aaa.json', pack({ name: 'Team copy' }))
    await put('team.json', pack())
    const store = createPromptPackStore(dir)
    const list = await store.list()
    expect(byFile(list, 'team.json')?.pack?.name).toBe('Team style')
    expect(byFile(list, 'aaa.json')).toMatchObject({ problems: ['Same id as another prompt pack file (team.json)'] })
    expect(byFile(list, 'aaa.json')?.pack).toBeUndefined()
    expect((await store.get('team'))?.pack.name).toBe('Team style')
  })

  it('more than 200 files are capped with a note', async () => {
    for (let i = 0; i < 203; i++) await put(`p${String(i).padStart(3, '0')}.json`, '{}')
    const list = await createPromptPackStore(dir).list()
    expect(list.filter((p) => p.file !== undefined)).toHaveLength(200)
    expect(list.at(-1)).toMatchObject({ name: 'Only the first 200 prompt pack files are shown.', problems: ['Only the first 200 prompt pack files are shown.'] })
    expect(list.at(-1)?.file).toBeUndefined()
  })
})

describe('createPromptPackStore: importFrom', () => {
  it('refuses an oversize or invalid file with a plain reason, and writes nothing', async () => {
    const store = createPromptPackStore(dir)
    const big = join(outside, 'big.json')
    await writeFile(big, JSON.stringify(pack()).replace('{', `{"pad":"${'x'.repeat(17 * 1024)}",`))
    expect(await store.importFrom(big)).toEqual({ ok: false, reason: 'The prompt pack file is larger than 16 KB.' })
    const bad = join(outside, 'bad.json')
    await writeFile(bad, JSON.stringify({ ...pack(), run: 'rm -rf /' }))
    expect(await store.importFrom(bad)).toEqual({ ok: false, reason: 'run: unknown key' })
    expect(await store.importFrom(outside)).toEqual({ ok: false, reason: 'Not a file.' })
    expect(await readdir(dir)).toEqual([])
  })

  it('copies the validated, cleaned pack into <id>.json (creating the folder); it is not enabled by importing', async () => {
    const target = join(root, 'new-folder')
    const source = join(outside, 'whatever.json')
    await writeFile(source, `﻿${JSON.stringify({ ...pack(), name: 'Team‮ style' })}`)
    const store = createPromptPackStore(target)
    expect(await store.importFrom(source)).toEqual({ ok: true, id: 'team' })
    expect(JSON.parse(await readFile(join(target, 'team.json'), 'utf8'))).toEqual(pack())
    expect(byFile(await store.list(), 'team.json')?.pack).toEqual(pack())
  })

  it('never writes through a link planted at <id>.json', async () => {
    const victim = join(outside, 'victim.txt')
    await writeFile(victim, 'keep me')
    await symlink(victim, join(dir, 'team.json'))
    const source = join(outside, 'source.json')
    await writeFile(source, JSON.stringify(pack()))
    expect(await createPromptPackStore(dir).importFrom(source)).toEqual({ ok: true, id: 'team' })
    expect(await readFile(victim, 'utf8')).toBe('keep me')
    expect(JSON.parse(await readFile(join(dir, 'team.json'), 'utf8'))).toEqual(pack())
  })

  it('a write that fails gives a plain reason and leaves no temp file', async () => {
    await mkdir(join(dir, 'team.json'))
    const source = join(outside, 'team.json')
    await writeFile(source, JSON.stringify(pack()))
    expect(await createPromptPackStore(dir).importFrom(source)).toEqual({ ok: false, reason: 'The prompt pack could not be saved in the prompt packs folder.' })
    expect(await readdir(dir)).toEqual(['team.json'])
  })
})
