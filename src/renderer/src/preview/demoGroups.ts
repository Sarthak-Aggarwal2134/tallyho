// Slack groups in the preview: `?groups=ask`, where nobody has said yet which are the user's, and `?groups=1`, where one is named.
import { groupCandidates, type GroupsView, type GroupTag } from '@shared/groupCandidates'
import type { TdApi } from '@shared/ipc'
import { isGroupId, type Settings } from '@shared/settings'
import { withGroups } from '@shared/slackGroups'
import { appOf, parseSlackLink } from '@shared/slackLink'
import type { SlackRef, Ticket } from '@shared/ticket'
import { demoSlackTicket, demoThread } from './demoData'

export type DemoGroups = 'ask' | 'mine'
const [DEVS, ON_CALL, DESIGN] = ['S0DEMO00001', 'S0DEMO00002', 'S0DEMO00003']
export const DEMO_GROUP_SETTINGS: Partial<Settings> = { teamHandles: [DEVS], groupNames: { [DEVS]: 'shop-devs' } }
const MINUTE = 60_000
const at = (now: number, ago: number): string => `${Math.floor((now - ago * MINUTE) / 1000)}.000200`

export function demoGroupTickets(now: number): Ticket[] {
  const row = (n: number, channel: string, channelId: string, who: string, text: string, ago: number): Ticket =>
    demoSlackTicket(n, demoThread(channel, channelId, [[who, `<!subteam^${DEVS}> ${text}`, ago]], now), now - ago * MINUTE)
  const inJira: SlackRef = demoThread('#web-shop', 'C0DEMO3', [['Mina Sato', `<!subteam^${DEVS}> who knows how the mail for a refund is made?`, 95]], now)
  return [
    row(41, '#deploys', 'C0DEMO41', 'Ravi Oduya', 'can somebody look at the failing deploy?', 25),
    row(42, '#web-shop', 'C0DEMO3', 'Mina Sato', 'review wanted: the new retry rules', 130),
    { id: 'SHOP-231', key: 'SHOP-231', source: 'jira', title: 'The mail for a refund names no amount', sourceStatus: 'To Do', createdAt: now - 3_000 * MINUTE, updatedAt: now - 90 * MINUTE, sourceTime: { at: now - 3_000 * MINUTE, kind: 'assigned' }, done: false, linked: [inJira] }
  ]
}

export function createDemoGroups(d: { isOn: boolean; all(): Ticket[]; save(t: Ticket): void; settings(): Settings; saveSettings(s: Settings): void; now(): number; emit(view: GroupsView): void }): Omit<TdApi['slackGroups'], 'onChanged'> & { settingsSaved(): void } {
  const no = new Set<string>()
  const linked: string[] = []
  let isDue = false
  const tag = (id: string, place: string, channelId: string, author: string, text: string, ago: number): GroupTag => ({ id, channelId, threadTs: at(d.now(), ago), ts: at(d.now(), ago), place, author, text: `<@${id}> ${text}` })
  const found = d.isOn
    ? [
        ...[600, 1300, 2900, 4100].map((ago) => tag(DEVS, 'deploys', 'C0DEMO41', 'Ravi Oduya', 'the deploy is red again', ago)),
        tag(ON_CALL, 'support', 'C0DEMO1', 'Noa Ferrer', 'the rota for January is out', 700),
        tag(ON_CALL, 'support', 'C0DEMO1', 'Jonas Vale', 'who takes the call at four?', 900),
        tag(DESIGN, 'web-shop', 'C0DEMO3', 'Ada Winter', 'the new icons are in the library', 1500)
      ]
    : []
  const view = (): GroupsView => {
    const mine = d.settings().teamHandles.filter(isGroupId)
    return {
      candidates: d.isOn ? groupCandidates({ tickets: d.all(), found, wrote: [`C0DEMO41/${at(d.now(), 600)}`, `C0DEMO41/${at(d.now(), 1300)}`], linked, answered: new Set([...mine, ...no]) }) : [],
      hasAnswered: mine.length > 0 || no.size > 0,
      ...(!isDue && { lookedAt: d.now() - 50 * MINUTE }),
      isDue,
      toRead: linked.length
    }
  }
  const settingsSaved = (): void => {
    const mine = d.settings().teamHandles.filter(isGroupId)
    for (const t of d.all()) if (withGroups(t, mine) !== t) d.save(withGroups(t, mine))
    d.emit(view())
  }
  return {
    settingsSaved,
    view: async () => view(),
    async answer({ mine, not }) {
      for (const id of not) no.add(id)
      const s = d.settings()
      if (mine.length > 0) d.saveSettings({ ...s, teamHandles: [...new Set([...s.teamHandles, ...mine.map((g) => g.id)])], groupNames: { ...s.groupNames, ...Object.fromEntries(mine.flatMap((g) => (g.name ? [[g.id, g.name]] : []))) } })
      settingsSaved()
    },
    async lookAgain() {
      no.clear()
      isDue = true
      d.emit(view())
    },
    async addLink(url) {
      const link = parseSlackLink(url.trim())
      if (!link || appOf({ permalink: url.trim() }) !== 'slack') return { refused: 'That is no link to a message in Slack.' }
      linked.push(`${link.channelId}/${link.threadTs ?? link.messageTs}`)
      d.emit(view())
      return { ok: true, isThere: false }
    }
  }
}
