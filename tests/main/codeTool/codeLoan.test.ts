// A run beside the sessions borrows the tool `code`: a token of its own in a file that only the user can read, and both are gone when it ends.
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createCodeLender } from '../../../src/main/codeTool/codeLoan'

let dir: string
beforeEach(async () => void (dir = join(await mkdtemp(join(tmpdir(), 'td-loan-')), 'code-tool')))
afterEach(() => rm(join(dir, '..'), { recursive: true, force: true, maxRetries: 5 }))
const server = () => ({ port: 4321, registerReader: vi.fn(), revokeSession: vi.fn() })
const APP = { folder: '/work/app-1', repo: '/work/app' }

it('gives a file for --mcp-config with this one server, and takes token and file back once', async () => {
  const its = server()
  const loan = (await createCodeLender({ dir, server: its, isOffered: async () => true, onError: () => undefined })(APP))!
  const { mcpServers } = JSON.parse(await readFile(loan.configFile, 'utf8')) as { mcpServers: Record<string, { type: string; url: string; headers: { Authorization: string } }> }
  // By this name its tool has the very name that it has in a session: the main one's conversation speaks of that.
  expect(Object.keys(mcpServers)).toEqual(['plugin_tallyho_tallyho'])
  const own = mcpServers['plugin_tallyho_tallyho']!
  expect(own).toMatchObject({ type: 'http', url: 'http://127.0.0.1:4321/mcp' })
  const token = own.headers.Authorization.replace('Bearer ', '')
  expect(token).toMatch(/^[0-9a-f]{64}$/)
  expect(its.registerReader).toHaveBeenCalledWith(token, APP)
  expect((await stat(loan.configFile)).mode & 0o777).toBe(0o600)
  // The command line is there for everybody on the Mac to read.
  expect(loan.configFile).not.toContain(token)
  await loan.end()
  await loan.end()
  expect(its.revokeSession.mock.calls).toEqual([[token]])
  expect(await readdir(dir)).toEqual([])
})

it('gives none where the tool is not offered, or when the file cannot be written: the run goes on without it', async () => {
  const its = server()
  expect(await createCodeLender({ dir, server: its, isOffered: async () => false, onError: () => undefined })(APP)).toBeUndefined()
  await writeFile(dir, 'a file in the place of the folder')
  const errors: unknown[] = []
  expect(await createCodeLender({ dir: join(dir, 'in it'), server: its, isOffered: async () => true, onError: (e) => errors.push(e) })(APP)).toBeUndefined()
  expect(errors.length).toBeGreaterThan(0)
  expect(its.registerReader).not.toHaveBeenCalled()
})

it('what a crash has left is taken away with the first loan', async () => {
  const lend = createCodeLender({ dir, server: server(), isOffered: async () => true, onError: () => undefined })
  const old = (await lend(APP))!
  const next = (await createCodeLender({ dir, server: server(), isOffered: async () => true, onError: () => undefined })(APP))!
  expect(await readdir(dir)).toEqual([next.configFile.slice(dir.length + 1)])
  expect(old.configFile).not.toBe(next.configFile)
})
