// The names that the app had until it was called Tallyho, in December 2026. They stand here and nowhere else (tests/oldNames.test.ts), and
// only as long as something that is saved or that still runs can have them. The app writes none of them any more.

/** The data folder of somebody who had the app before, and the Keychain item that their Jira token is encrypted with (main/identity.ts). */
export const OLD_ID = 'ticket-dashboard'

/** As a person and Claude read it: a conversation from before has it. */
export const OLD_NAME = 'Ticket Dashboard'

/** The app's own tools in the log of a ticket and in the lists of tools that a check has saved. Without it a report to the app reads there as work on the code. */
export const OLD_TOOL_PREFIX = `mcp__plugin_${OLD_ID}_${OLD_ID}__`

/** Whether a text has the old name of a tool or a skill: a conversation from before. */
export const namesOld = (text: string): boolean => text.includes(OLD_TOOL_PREFIX) || text.includes(`${OLD_ID}:`)

/** The mark in a folder with copies of code, which a version of that time has left when it was cut off (main/testing/fingerprint.ts). */
export const OLD_LOOK_MARK = { file: `${OLD_ID}-look`, text: 'A look of Ticket Dashboard at the code of a ticket. It goes when the look is over.\n' }

/** The part that reads the Mac's calendar, as a version of that time has built it into the data folder (main/meetings/calendarHelper.ts). */
export const OLD_HELPER_NAME = 'Ticket Dashboard Calendar'
