// The request for a new summary: what it asks for, and that it is known again once the user has sent it.
import { describe, expect, it } from 'vitest'
import { summaryInputSchema } from '@shared/summary'
import { holdsRequest, REFRESH_PROMPT, REFRESH_WITHOUT_COPY } from '@shared/summaryRequest'

describe('the request for a new summary', () => {
  it('asks, in one sentence on one line, for all four fields of a change by the words that the tool has for them', () => {
    expect(REFRESH_PROMPT).toMatch(/^[^.\r\n]+\.$/)
    const asked: Record<string, RegExp> = { affected: /affected places/, story: /the story/, ways: /the other ways/, ideas: /the ideas/ }
    for (const [field, words] of Object.entries(asked)) {
      expect(REFRESH_PROMPT).toMatch(words)
      expect(summaryInputSchema.shape).toHaveProperty(field)
    }
    // Without a copy of the repo nothing is changed.
    expect(REFRESH_WITHOUT_COPY).not.toMatch(/places|story|ways|ideas/)
  })

  it('is known in a prompt, also with words around it and broken into lines', () => {
    for (const words of [REFRESH_PROMPT, REFRESH_WITHOUT_COPY]) {
      expect(holdsRequest(words)).toBe(true)
      expect(holdsRequest(`First this.\n${words.replaceAll(' ', '\n  ')} Thank you.`)).toBe(true)
      expect(holdsRequest(words.slice(0, -10))).toBe(false)
    }
  })
})
