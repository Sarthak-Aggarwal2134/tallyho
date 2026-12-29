import { describe, expect, it } from 'vitest'
import * as shared from '../src/shared'

describe('smoke', () => {
  it('runs the test runner', () => {
    expect(1 + 1).toBe(2)
  })

  it('imports src/shared', () => {
    expect(shared).toBeDefined()
  })
})
