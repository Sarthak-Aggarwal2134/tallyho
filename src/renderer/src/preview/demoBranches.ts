// Invented: what would be found in the two demo repos (?branches=1).
import type { BranchFound, BranchForm } from '@shared/branchForm'
import { DEMO_APP_REPO, DEMO_REPO } from './demoData'

const form: BranchForm = { key: 'first', folders: [], upper: true, keyJoin: '-', wordJoin: '-', title: true }

export const DEMO_BRANCH_FORMS: Record<string, BranchFound> = {
  [DEMO_REPO]: { match: 140, of: 200, form },
  [DEMO_APP_REPO]: { match: 140, of: 200, form, fromOthers: true }
}
