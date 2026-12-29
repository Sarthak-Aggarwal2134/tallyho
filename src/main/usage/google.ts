// Google's Antigravity CLI (`agy`), which took the place of the Gemini CLI in June 2026. It shows its limits only in its own /usage, and no
// documented way is known for another program to read them. So this says whether it is there, and guesses nothing.
import type { UsageReader } from './reading'

export const createGoogleReader = (d: { find(): Promise<string | null> }): UsageReader => ({
  provider: 'google',
  async read() {
    const found = await d.find().catch(() => null)
    return found === null ? { provider: 'google', missing: true } : { provider: 'google', problem: 'Antigravity shows its limits only in its own /usage, so there are no numbers here.' }
  }
})
