// What the window, the notices and the prompts call the app that a conversation is from. One name in one place: "Slack" on a message
// from Teams sends somebody to the wrong app.
import { appOf } from './slackLink'
import type { SlackRef } from './ticket'

export type AppName = 'Slack' | 'Teams'
type Ref = Pick<SlackRef, 'permalink' | 'channelId' | 'app'>

export const appName = (ref: Ref): AppName => (appOf(ref) === 'teams' ? 'Teams' : 'Slack')
/** Of a ticket's own conversation. A ticket without one is from Slack, as every older one is. */
export const ownAppName = ({ slack }: { slack?: SlackRef }): AppName => (slack ? appName(slack) : 'Slack')
/** The apps of several threads, each once, Slack first. */
export const appNames = (refs: readonly Ref[]): AppName[] => (['Slack', 'Teams'] as const).filter((name) => refs.some((ref) => appName(ref) === name))
