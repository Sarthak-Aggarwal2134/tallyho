// What a side conversation is started with. It runs on the user's machine without being asked, so what it cannot do is held here flag by flag.
import { describe, expect, it } from 'vitest'
import { buildSideArgs, buildSideEnv } from '../../src/main/claude/args'
import { detectCapabilities } from '../../src/main/claude/capabilities'

const MAIN = '11111111-1111-4111-8111-111111111111'

describe('the command line of a side conversation', () => {
  it('branches off, reads and searches only, and has each flag that holds it to that', () => {
    expect(buildSideArgs({ sessionId: MAIN, systemPromptFile: '/data/side-prompt.md' })).toEqual([
      '-p',
      '--resume',
      MAIN,
      '--fork-session',
      '--no-session-persistence',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--tools',
      'Read,Grep,Glob',
      '--allowedTools',
      'Read,Grep,Glob',
      '--permission-mode',
      'dontAsk',
      // Without it a tool of an MCP server that the user's settings allow does run (tried with 2.1.358).
      '--strict-mcp-config',
      '--append-system-prompt-file',
      '/data/side-prompt.md'
    ])
  })

  it('with the code index it has one tool more, by its whole name, and one server, by the file that names it', () => {
    const plain = buildSideArgs({ sessionId: MAIN, systemPromptFile: '/p' })
    const args = buildSideArgs({ sessionId: MAIN, systemPromptFile: '/p', codeConfig: '/data/code-tool/x.json' })
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Grep,Glob')
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('Read,Grep,Glob,mcp__plugin_tallyho_tallyho__code')
    // It takes several values: another flag has to come behind it.
    expect(args.slice(args.indexOf('--strict-mcp-config'), args.indexOf('--strict-mcp-config') + 4)).toEqual(['--strict-mcp-config', '--mcp-config', '/data/code-tool/x.json', '--append-system-prompt-file'])
    expect(args.filter((a) => !['--mcp-config', '/data/code-tool/x.json'].includes(a)).map((a) => a.replace(',mcp__plugin_tallyho_tallyho__code', ''))).toEqual(plain)
  })

  it('has no plugin, no MCP server and no settings of the app', () => {
    const args = buildSideArgs({ sessionId: MAIN, systemPromptFile: '/p', model: 'opus', effort: 'high' })
    for (const flag of ['--plugin-dir', '--mcp-config', '--settings', '--add-dir', '--session-id']) expect(args).not.toContain(flag)
  })

  it("takes the ticket's model and effort, each one checked word", () => {
    expect(buildSideArgs({ sessionId: MAIN, systemPromptFile: '/p', model: 'opus', effort: 'high' }).slice(-4)).toEqual(['--model', 'opus', '--effort', 'high'])
    expect(() => buildSideArgs({ sessionId: MAIN, systemPromptFile: '/p', model: '--mcp-config' })).toThrow()
    expect(() => buildSideArgs({ sessionId: MAIN, systemPromptFile: '/p', effort: '--x' as never })).toThrow()
  })

  it.each(['', '--mcp-config', '../../x.jsonl', `${MAIN}\n`, `${MAIN} --x`])('lets only a session id stand behind --resume: %j', (sessionId) => {
    expect(() => buildSideArgs({ sessionId, systemPromptFile: '/p' })).toThrow('not a UUID')
  })
})

describe('the environment of a side conversation', () => {
  const base = { PATH: '/usr/bin', HOME: '/h', ANTHROPIC_MODEL: 'x', TERM_PROGRAM: 'iTerm.app', CLAUDECODE: '1' }

  it('has no token of the app, also when the app itself was started from a session that had one', () => {
    expect(buildSideEnv({ ...base, TD_TOKEN: 'of-another-ticket' })).toEqual({ PATH: '/usr/bin:/h/.local/bin:/opt/homebrew/bin:/usr/local/bin', HOME: '/h', ANTHROPIC_MODEL: 'x', CLAUDE_CODE_DISABLE_CRON: '1', CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1' })
  })

  it('has no advisor, whatever the settings of the user say: that is a tool which the first line does not name, and it ended a drawing', () => {
    expect(buildSideEnv({ ...base, CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '0' })['CLAUDE_CODE_DISABLE_ADVISOR_TOOL']).toBe('1')
  })

  it('lets nothing go on that the main session had scheduled or was in the middle of', () => {
    const env = buildSideEnv({ ...base, CLAUDE_CODE_DISABLE_CRON: '0', CLAUDE_CODE_RESUME_INTERRUPTED_TURN: '1' })
    expect(env['CLAUDE_CODE_DISABLE_CRON']).toBe('1')
    expect(env).not.toHaveProperty('CLAUDE_CODE_RESUME_INTERRUPTED_TURN')
  })
})

describe('which Claude Code can have one', () => {
  it('is from the version with which it was measured', () => {
    expect(['2.1.100', '2.1.357', '2.1.358', '2.1.358.12', '2.2.0'].map((v) => detectCapabilities(v).sideChat)).toEqual([false, false, true, true, true])
  })
})
