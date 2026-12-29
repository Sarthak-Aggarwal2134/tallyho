/** One spelling per repo, for use as a key. */
export const repoKey = (path: string): string => path.replace(/\/+$/, '')

/** True when two repo paths differ only by trailing slashes. Main stays the authority on real paths. */
export const sameRepo = (a: string, b: string): boolean => repoKey(a) === repoKey(b)

/** The folder name: "/work/payments-api/" → "payments-api". */
export const repoName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path
