// How Slack writes in a text that somebody was tagged. A person: `<@U0EXAMPLE1>`. A group has two forms (both looked at on 29 December
// 2026): `<!subteam^S0EXAMPLE1>` in a thread that is read, and `<@S0EXAMPLE1>` in what a search finds. Each may have `|name` behind the
// id. Whoever looks for a tag, shows one or tells a model of one takes it from here.

const escaped = (id: string): string => id.replace(/[^A-Za-z0-9]/g, '\\$&')

/** Whether a text tags this person. */
export const tagsUser = (text: string, id: string): boolean => new RegExp(`<@${escaped(id)}[|>]`).test(text)
/** Whether a text tags this group, in either form. */
export const tagsGroup = (text: string, id: string): boolean => new RegExp(`<(?:!subteam\\^|@)${escaped(id)}[|>]`).test(text)

/** Whom a tag names: what stands between its `<` and its `>` or `|`. Undefined for anything else. The id of a group begins with an S. */
export function taggedIn(target: string): { id: string; isGroup: boolean } | undefined {
  const [, form, id] = /^(@|!subteam\^)([A-Z0-9]+)$/.exec(target) ?? []
  return id === undefined ? undefined : { id, isGroup: form !== '@' || id.startsWith('S') }
}

/** The groups that a text tags, by their ids, each once. */
export const groupsIn = (text: string): string[] => [...new Set([...text.matchAll(/<(?:!subteam\^|@)(S(?=[A-Z0-9]*\d)[A-Z0-9]{8,19})[|>]/g)].map((m) => m[1]!))]
/** What the tag of this group says that it is called, without its @. Mostly nothing. */
export const groupNameIn = (text: string, id: string): string | undefined => new RegExp(`<(?:!subteam\\^|@)${escaped(id)}\\|@?([^<>|]{1,80})>`).exec(text)?.[1]?.trim() || undefined
/** Whether a text tags a person, whoever it is. */
export const tagsSomebody = (text: string): boolean => /<@[UW][A-Z0-9]{5,}[|>]/.test(text)

/** The tag of a group in words, for a prompt. */
export const GROUP_TAG_WORDS = '<!subteam^ID> or <@ID>, also with |name behind the id'
