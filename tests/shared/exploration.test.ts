import { describe, expect, it } from 'vitest'
import { editsSince, findingsInputSchema, seenIn, wasSeen } from '../../src/shared/exploration'
import { OLD_TOOL_PREFIX } from '../../src/shared/oldNames'
import { createLog, FOLDER } from './testing/log'

describe('what the app saw', () => {
  it('sorts files by folder, counts them, and says who looked', () => {
    const log = createLog()
    log.hook('PreToolUse', { tool_name: 'Agent', tool_use_id: 'a', tool_input: { description: 'Find callers', subagent_type: 'Explore' } })
    log.hook('PreToolUse', { tool_name: 'Read', tool_use_id: 'h', tool_input: { file_path: `${FOLDER}/src/jobs/export.ts` }, agent_id: 'h1', agent_type: 'Explore' })
    log.hook('SubagentStop', { agent_id: 'h1', agent_type: 'Explore', last_assistant_message: 'Two callers.\u202e' })
    log.call('Read', { file_path: `${FOLDER}/src/jobs/export.ts` })
    log.call('Read', { file_path: 'src/jobs/queue.ts' })
    log.call('Read', { file_path: `${FOLDER}/README.md` })
    log.call('Edit', { file_path: `${FOLDER}/src/new.ts` })
    log.call('Grep', { pattern: 'timeout', path: 'src' })
    log.run('rg "timeout" src | head -5')
    log.run('npm test')
    log.call('WebFetch', { url: 'https://example.com/docs/limits' })
    log.call('mcp__tracker__get_issue', { id: 1 })
    log.call('mcp__plugin_tallyho_tallyho__update_summary', {})
    log.call(`${OLD_TOOL_PREFIX}update_summary`, {})
    const seen = seenIn(log.events, FOLDER)
    expect(seen).toMatchObject({ files: 3, commands: 2, helpers: 1 })
    expect(seen.folders).toEqual([
      { folder: './', files: [{ text: 'README.md', times: 1, who: ['Main'] }] },
      { folder: 'src/jobs/', files: [{ text: 'export.ts', times: 2, who: ['Helper "Find callers"', 'Main'] }, { text: 'queue.ts', times: 1, who: ['Main'] }] }
    ])
    expect(seen.searches.map((s) => s.text)).toEqual(['"timeout" in src', 'rg "timeout" src | head -5'])
    expect(seen.web.map((s) => s.text)).toEqual(['https://example.com/docs/limits'])
    expect(seen.connectors.map((s) => s.text)).toEqual(['get_issue (tracker)'])
    expect(seen.reports).toEqual([{ id: 'h1', name: 'Find callers', text: 'Two callers.' }])
  })

  it.each([
    ['git log --oneline -5', true],
    ["sed -n '1,20p' src/a.ts", true],
    ['cat a.ts 2>/dev/null', true],
    ['grep -i x src', true],
    ['find . -name "*.ts"', true],
    ["sed -i '' s/a/b/ src/a.ts", false],
    ["sed -i.bak s/a/b/ src/a.ts", false],
    ['find . -name x -delete', false],
    ['cat a > b', false],
    ['cat a && rm b', false],
    ['git checkout x', false],
    ['npm ci', false]
  ])('lists "%s" among the looks: %s', (command, isLook) => {
    const log = createLog()
    log.run(command)
    expect(seenIn(log.events).searches).toHaveLength(isLook ? 1 : 0)
  })
})

describe('what Claude says', () => {
  it('a file counts as seen when a tool opened it or a command names it, and not for a name that is only alike', () => {
    const log = createLog()
    log.call('Read', { file_path: `${FOLDER}/src/jobs/export.ts` })
    log.run('cat src/queue.ts')
    log.call('Grep', { pattern: 'src/other.ts' })
    expect(['src/jobs/export.ts', './src/jobs/export.ts', `${FOLDER}/src/jobs/export.ts`, 'src/queue.ts'].map((f) => wasSeen(f, log.events, FOLDER))).toEqual([true, true, true, true])
    expect(['export.ts', 'src/other.ts', 'src/jobs/export.tsx'].map((f) => wasSeen(f, log.events, FOLDER))).toEqual([false, false, false])
  })
  it('is cleaned and cut, a bad entry goes alone, and nothing looks surer than it was said', () => {
    const { list, question } = findingsInputSchema.parse({
      question: 'Why?\u202e\nNow',
      list: [{ state: 'proven', text: 'A' }, 'x', { state: 'confirmed', text: 'b'.repeat(400), file: 'a'.repeat(600), line: 3 }, ...Array.from({ length: 40 }, () => ({ state: 'likely', text: 'c' }))]
    })
    expect(question).toBe('Why? Now')
    expect(list).toHaveLength(30)
    expect(list[0]).toEqual({ state: 'unsure', text: 'A' })
    expect(list[1]).toEqual({ state: 'confirmed', text: `${'b'.repeat(299)}…` })
  })
  it('counts the edits since', () => {
    const log = createLog()
    log.call('Edit', { file_path: 'a' })
    const at = log.now()
    log.call('Read', { file_path: 'a' })
    log.call('Write', { file_path: 'b' })
    expect(editsSince(log.events, at)).toBe(1)
  })
})
