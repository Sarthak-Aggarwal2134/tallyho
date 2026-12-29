import { getApi } from '../api'

/** The saved repos in which no ticket can start, each with the reason. None when that cannot be found out: the start itself says it then. */
export async function readRepoProblems(): Promise<Record<string, string>> {
  try {
    return await getApi().settings.repoProblems()
  } catch {
    return {}
  }
}
