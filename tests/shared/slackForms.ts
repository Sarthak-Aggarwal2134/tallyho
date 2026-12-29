// The two forms in which Slack's connector answers, as they were looked at on 29 December 2026 (docs/architecture/watcher.md). The words
// and the names are invented.
export interface Sent {
  channelId: string
  /** `#web-shop`, or `DM`. */
  place: string
  ts: string
  threadTs?: string
  author: string
  authorId: string
  isApp?: boolean
  text: string
  participants?: string
  /** `raised_hands (2)`: Slack's own line below the words, in a thread alone. Whether it stands above the one on the replies nobody has seen. */
  reactions?: string
  isReactedFirst?: boolean
  /** How many have answered in its thread: a line that only the first message of one has (seen on 29 Dec 2026). */
  replies?: number
}

const quoted = (text: string): string[] => (text === '' ? [] : text.split('\n').map((l) => (l === '' ? '>' : `> ${l}`)))
const mail = (author: string): string => `<${author.toLowerCase().replace(/\W+/g, '.')}@example.com>`

export const linkTo = (m: Pick<Sent, 'channelId' | 'ts' | 'threadTs'>): string =>
  `https://example.enterprise.slack.com/archives/${m.channelId}/p${m.ts.replace('.', '')}${m.threadTs === undefined ? '' : `?thread_ts=${m.threadTs}&cid=${m.channelId}`}`

export const resultOf = (m: Sent, i: number, n: number): string =>
  [
    `### Result ${i} of ${n}`,
    `Channel: ${m.place} (ID: ${m.channelId})`,
    ...(m.participants === undefined ? [] : [`Participants: ${m.participants}`]),
    `From: ${m.author} ${mail(m.author)} (ID: ${m.authorId}) ${m.isApp ? ' [BOT]' : ''}`,
    'Time: 2026-12-29 09:50:48 IST',
    `Message_ts: ${m.ts}`,
    ...(m.replies === undefined ? [] : [`Reply count: ${m.replies}`]),
    `Permalink: [link](${linkTo(m)})`,
    'Text: ',
    ...quoted(m.text),
    '',
    '---',
    ''
  ].join('\n')

export const LAST_PAGE = 'End of results - No more pages available.\n'
export const NOTHING_FOUND = JSON.stringify({ results: '# Search Results for: \n\nNo results found.\n', pagination_info: LAST_PAGE })

/** One page of a search. */
export const searchPage = (found: readonly Sent[], cursor?: string): string =>
  found.length === 0
    ? NOTHING_FOUND
    : JSON.stringify({
        results: `# Search Results for: \n\n## Messages (${found.length} result${found.length === 1 ? '' : 's'})\n${found.map((m, i) => resultOf(m, i + 1, found.length)).join('\n')}`,
        pagination_info: cursor === undefined ? LAST_PAGE : `For the next page of results use cursor \`${cursor}\`\n`
      })

const ownLines = (m: Sent, below: string[]): string[] => (m.reactions === undefined ? below : m.isReactedFirst ? [`> Reactions: ${m.reactions}`, ...below] : [...below, `> Reactions: ${m.reactions}`])
const inThread = (m: Sent, below: string[] = []): string[] => [`From: ${m.author} ${mail(m.author)} (${m.authorId})`, 'Time: 2026-12-18 15:18:57 IST', `Message TS: ${m.ts}`, ...quoted(m.text), ...ownLines(m, below), '']

/** One page of a thread: `replies` of the `total` that it has. */
export function threadPage(parent: Sent, replies: readonly Sent[], total = replies.length, cursor?: string): string {
  const summary = total === 0 ? [] : [`> Thread: ${total} replies (latest: 2026-12-29 09:50:48 IST)`]
  const messages = [
    `Channel: ${parent.place} (${parent.channelId})`,
    '',
    '=== THREAD PARENT MESSAGE ===',
    ...inThread(parent, summary),
    // Slack's own words, as they are.
    ...(total === 0 ? ['', 'No thread messsages', ''] : [`=== THREAD REPLIES (${replies.length} of ${total} replies) ===`, '', ...replies.flatMap((m, i) => [`--- Reply ${i + 1} of ${replies.length} ---`, ...inThread(m)])])
  ].join('\n')
  return JSON.stringify({
    reader_note: 'Slack starts each line that someone typed with "> ".',
    messages,
    pagination_info: cursor === undefined ? 'There are no more messages in this thread.\n' : `There are more messages in this thread. To view the next page, use cursor: \`${cursor}\`\n`
  })
}

/** What the connector says of the user himself, asked without an input (looked at on 29 December 2026). */
export const profileOf = (id: string): string => JSON.stringify({ result: `User ID: ${id}\nUsername: ann\nReal Name: Ann Lee\n` })
