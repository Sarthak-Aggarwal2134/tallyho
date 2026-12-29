// The tour: the way of one ticket, from the first message to done. Each step says first what the user gets, and then the one thing to press.
// The ticket in its pictures is made up, and the same in all of them (preview/demoWay.ts; scripts/tour-pictures.mjs takes them).
import type { Step } from './tourSteps'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)

/** One for a light theme and one for a dark one, 560 x 350 px on the card. */
const PICTURES = import.meta.glob<string>('../assets/way/*.webp', { eager: true, import: 'default' })
const pictures = (id: string): Step['pictures'] => {
  const [light, dark] = [PICTURES[`../assets/way/${id}-light.webp`], PICTURES[`../assets/way/${id}-dark.webp`]]
  return light && dark ? { light, dark } : undefined
}
const step = (id: string, its: Omit<Step, 'id' | 'pictures'>): Step => ({ id: `way-${id}`, ...its, pictures: pictures(id) })

export const WAY: Step[] = [
  step('list', {
    title: 'All that waits for you, in one list',
    body: 'Messages from Slack, tickets from Jira and what you write down yourself stand in one list, and what needs you comes first. Press a ticket to open it.',
    anchor: 'tickets',
    holds: '.ticket-row'
  }),
  step('same', {
    title: 'The same work is one ticket',
    body: 'When somebody writes in Slack about a ticket that you have in Jira, the app notices it and asks you. Press Join, and Claude gets both.',
    anchor: 'join',
    isDoor: true
  }),
  step('start', {
    title: 'Claude gets a place of its own',
    body: 'Press Start. Claude gets the texts of the ticket, and a folder and a branch of its own. Nothing that you are working on is touched.',
    anchor: 'start',
    isDoor: true
  }),
  step('claude', {
    title: 'It is your own Claude Code',
    body: 'You type to it as you always do. When Claude has a question for you, its ticket goes to the top of the list. Press the bell to see all questions at once.',
    anchor: 'terminal',
    also: 'questions',
    holds: '.xterm'
  }),
  step('lines', {
    title: 'See what it changed',
    body: 'Changes has every line, as it was and as it is. Press the number of a line to say what you think of it. All your comments go to Claude together.',
    anchor: 'tab-changes',
    isDoor: true
  }),
  step('board', {
    title: 'See what the change does',
    body: 'One example, with two ends: how it went before, and how it goes now. Open Graph and press “Draw the board”. Claude draws it only when you ask.',
    anchor: 'tab-graph',
    isDoor: true
  }),
  step('tested', {
    title: 'See whether it is tested',
    body: 'The app says what it saw: whether the tests passed, on this very code. What Claude says of it alone does not count. Open Testing for what is left to try.',
    anchor: 'tab-testing',
    isDoor: true
  }),
  step('done', {
    title: 'Answer, and it is done',
    body: 'If it came from Slack or Jira, answer or move it from its page. Then press “Mark done”. Its folder goes too, once nothing can be lost by it.',
    anchor: 'done',
    isDoor: true
  }),
  {
    id: 'way-end',
    title: 'That is the whole way',
    body: `Everything else is behind the ?. ${isMac ? '⌘K' : 'Ctrl K'} finds any ticket by any word in it, and Settings makes the app yours.`,
    bodyNarrow: 'Everything else is in the guide: open Settings, and there About. You can take this tour again there.',
    anchor: 'guide',
    isEnd: true
  }
]
