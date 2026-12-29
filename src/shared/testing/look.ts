/** One look at the code in a ticket's folder. `at`: when it began. Without `tree` the app could not tell which code is there. */
export interface CodeLook {
  at: number
  tree?: string
  problem?: 'slow' | 'failed' | 'no-folder' | 'big'
}
