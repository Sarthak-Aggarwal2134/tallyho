import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isToGroup } from '@shared/slackGroups'
import { createToolHandlers } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createTicketStore } from '../../src/main/store/ticketStore'

// Invented. What main tells, a banner, a sound, a dot in the "needs you" colour or a glow, all begins with `onSlackAsk`; the badge goes by sessions alone.
const NOW = 1_798_545_600_000
const GROUP = 'S0EXAMPLE1'
const at = (min: number): string => `${NOW / 1000 + min * 60}.000100`
const item = (min: number, text: string): InboxItemInput => ({
  channel: 'deploys', author: 'Ravi Oduya', text, threadTs: '',
  permalink: `https://example.slack.com/archives/C0EXAMPLE1/p${at(min).replace('.', '')}${min === -30 ? '' : `?thread_ts=${at(-30)}&cid=C0EXAMPLE1`}`,
  messages: [{ ts: at(min), author: 'Ravi Oduya', text, ...(min !== -30 && { threadTs: at(-30) }) }]
})
let folder: string
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), 'groups-'))))
afterEach(() => rm(folder, { recursive: true, force: true }))

it('of a message to a Slack group of the user only its dot tells, and a tag of him in the same thread is told', async () => {
  const [store, onSlackAsk, onGroupAsk] = [createTicketStore(folder), vi.fn(), vi.fn()]
  const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW, onSlackAsk, onGroupAsk, mentionIds: () => ({ users: ['U0EXAMPLE1'], groups: [GROUP] }) })
  expect(await tools.addToInbox(item(-30, `<@${GROUP}> can somebody look?`), { sessionId: 'w' })).toBe('Added to the inbox.')
  await tools.addToInbox(item(-20, `<@${GROUP}> still red`), { sessionId: 'w' })
  const [ticket, ...others] = await store.list()
  expect([others, isToGroup(ticket!, NOW), ticket!.slack!.messages!.length]).toEqual([[], true, 2])
  expect(onSlackAsk).not.toHaveBeenCalled()
  // Each new one gives the row its dot, and the same report again does not.
  expect(onGroupAsk).toHaveBeenCalledTimes(2)
  await tools.addToInbox(item(-20, `<@${GROUP}> still red`), { sessionId: 'w' })
  expect(onGroupAsk).toHaveBeenCalledTimes(2)
  await tools.addToInbox(item(-10, '<@U0EXAMPLE1> can you?'), { sessionId: 'w' })
  expect(onSlackAsk).toHaveBeenCalledTimes(1)
  expect(isToGroup((await store.list())[0]!, NOW)).toBe(false)
  expect(onGroupAsk).toHaveBeenCalledTimes(2)
})
