// What a drawing of the board is started with. It runs on the user's machine, so what it cannot do is held here flag by flag.
import { describe, expect, it } from 'vitest'
import { buildBoardArgs, buildBoardEnv, buildSideEnv } from '../../src/main/claude/args'

const SPEC = { systemPromptFile: '/data/board-prompt.md', schema: { type: 'object' }, model: 'opus', effort: 'medium' } as const

describe('the command line of a drawing', () => {
  it('reads and searches only, answers in one form, and has each flag that holds it to that', () => {
    expect(buildBoardArgs(SPEC)).toEqual([
      '-p',
      '--no-session-persistence',
      '--output-format',
      'stream-json',
      '--verbose',
      '--json-schema',
      '{"type":"object"}',
      '--tools',
      'Read,Grep,Glob',
      '--allowedTools',
      'Read,Grep,Glob',
      '--permission-mode',
      'dontAsk',
      '--strict-mcp-config',
      '--append-system-prompt-file',
      '/data/board-prompt.md',
      '--model',
      'opus',
      '--effort',
      'medium',
      '--settings',
      '{"env":{"CLAUDE_CODE_EFFORT_LEVEL":"medium"}}'
    ])
  })

  it('has no conversation, no plugin, no MCP server and no other folder', () => {
    const args = buildBoardArgs(SPEC)
    for (const flag of ['--resume', '--continue', '--fork-session', '--session-id', '--plugin-dir', '--mcp-config', '--add-dir']) expect(args).not.toContain(flag)
  })

  it('with the code index it has one tool and one server more, and still its own model and effort', () => {
    const args = buildBoardArgs({ ...SPEC, codeConfig: '/data/code-tool/x.json' })
    expect(args.slice(args.indexOf('--tools'))).toEqual([
      ...['--tools', 'Read,Grep,Glob', '--allowedTools', 'Read,Grep,Glob,mcp__plugin_tallyho_tallyho__code', '--permission-mode', 'dontAsk'],
      ...['--strict-mcp-config', '--mcp-config', '/data/code-tool/x.json'],
      ...buildBoardArgs(SPEC).slice(-8)
    ])
  })

  it('has a model and an effort, each one checked word', () => {
    expect(buildBoardArgs({ ...SPEC, model: 'sonnet', effort: 'low' }).slice(-6)).toEqual(['--model', 'sonnet', '--effort', 'low', '--settings', '{"env":{"CLAUDE_CODE_EFFORT_LEVEL":"low"}}'])
    expect(() => buildBoardArgs({ ...SPEC, model: '--mcp-config' })).toThrow()
    expect(() => buildBoardArgs({ ...SPEC, effort: '--x' as never })).toThrow()
  })
})

describe('the environment of a drawing', () => {
  it('has the effort of the board, whatever the user has set: Claude Code takes the variable before its own flag', () => {
    const base = { HOME: '/h', CLAUDE_CODE_EFFORT_LEVEL: 'max' }
    expect(buildBoardEnv(base, 'medium')).toEqual({ ...buildSideEnv(base), CLAUDE_CODE_EFFORT_LEVEL: 'medium' })
    expect(buildBoardEnv({ HOME: '/h' }, 'low')['CLAUDE_CODE_EFFORT_LEVEL']).toBe('low')
  })
})
