// "Use KEY" of the Start dialog: the name of the branch with a key that is not the ticket's own.
import { describe, expect, it } from 'vitest'
import type { BranchForm } from '../../src/shared/branchForm'
import { branchNameWithKey } from '../../src/shared/ticket'

const form = (over: Partial<BranchForm> = {}): BranchForm => ({ key: 'first', folders: [], upper: true, keyJoin: '-', wordJoin: '-', title: true, ...over })
const at = new Date(2026, 11, 29, 12).getTime()
const slack = { source: 'slack' as const, key: 'SLACK-1', title: 'Secret words', createdAt: at }
const manual = { source: 'manual' as const, key: 'TD-2', title: 'Refund cards', createdAt: at }

describe('the name of a branch with a key that the thread names', () => {
  it('has the form of the team, with the day for the title of a ticket from a message', () => {
    expect(branchNameWithKey(slack, 'SHOP-7', { form: form({ folders: [{ word: 'feature' }] }) })).toBe('feature/SHOP-7-2026-12-29')
    expect(branchNameWithKey(slack, 'SHOP-7', { form: form({ key: 'last' }) })).toBe('2026-12-29-SHOP-7')
    expect(branchNameWithKey(manual, 'SHOP-7', { form: form() })).toBe('SHOP-7-refund-cards')
  })

  it('always holds the key, also where the form or the template has no place for it', () => {
    expect(branchNameWithKey(manual, 'SHOP-7', { form: form({ key: 'none' }) })).toBe('shop-7-refund-cards')
    expect(branchNameWithKey(manual, 'SHOP-7', { template: 'wip/{title}' })).toBe('shop-7-refund-cards')
    expect(branchNameWithKey(slack, 'SHOP-7', { form: form({ key: 'number' }) })).toBe('shop-7-2026-12-29')
  })

  it('goes by the user’s own template before the form', () => {
    expect(branchNameWithKey(manual, 'SHOP-7', { template: 'me-{key}', form: form() })).toBe('me-shop-7')
  })
})
