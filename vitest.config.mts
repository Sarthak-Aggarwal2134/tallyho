import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const alias = { '@shared': resolve(import.meta.dirname, 'src/shared') }

// Files that spawn git, node, a pty or a local server. On a machine whose endpoint-security software checks
// every spawn, running these side by side saturates the CPU, so they run one file at a time.
const SPAWN_HEAVY = [
  'tests/main/command.test.ts',
  'tests/main/stepsOfGit.test.ts',
  'tests/main/peopleGit.test.ts',
  'tests/main/sessionManager.test.ts',
  'tests/main/branchNames.test.ts',
  'tests/main/ports.test.ts',
  'tests/main/launchPort.test.ts',
  'tests/main/removeFolder.test.ts',
  'tests/main/doneFolder.test.ts',
  'tests/main/doneFolderDays.test.ts',
  'tests/main/onlyHere.test.ts',
  'tests/main/whoIsIn.test.ts',
  'tests/main/takenOver.test.ts',
  'tests/main/workDesk.test.ts',
  'tests/main/sessionList.test.ts',
  'tests/main/setupRun.test.ts',
  'tests/main/takeOver.test.ts',
  'tests/main/worktrees.test.ts',
  'tests/main/restore.test.ts',
  'tests/main/courierRunner.test.ts',
  'tests/main/watcherRunner.test.ts',
  'tests/main/teamsRun.test.ts',
  'tests/main/teamsReportRun.test.ts',
  'tests/main/claudeMoves.test.ts',
  'tests/main/claudeSearch.test.ts',
  'tests/main/slackReply.test.ts',
  'tests/main/newIssueRun.test.ts',
  'tests/main/impact.test.ts',
  'tests/main/diff.test.ts',
  'tests/main/pullReader.test.ts',
  'tests/main/reviewSender.test.ts',
  'tests/main/ipc.test.ts',
  'tests/main/failedStart.test.ts',
  'tests/main/joinedStart.test.ts',
  'tests/main/eventServer.test.ts',
  'tests/main/planServer.test.ts',
  'tests/main/questionServer.test.ts',
  'tests/main/memoryServer.test.ts',
  'tests/main/sideRun.test.ts',
  'tests/main/boardRun.test.ts',
  'tests/main/usageRuns.test.ts',
  'tests/main/calendarHelper.test.ts',
  'tests/main/calendarRun.test.ts',
  'tests/main/summaryFlow.test.ts',
  'tests/main/fingerprint.test.ts',
  'tests/main/sameFile.test.ts',
  'tests/main/sameDays.test.ts',
  'tests/main/saw.test.ts',
  'tests/main/codeIndex/indexer.test.ts',
  'tests/main/codeIndex/provider.test.ts',
  'tests/main/codeIndex/process.test.ts',
  'tests/noticesScript.test.ts',
  'tests/freshCopy.test.ts'
]

// Generous limits: a loaded machine can take seconds per spawn.
const timeouts = { testTimeout: 30_000, hookTimeout: 30_000 }

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/**/*.test.{ts,tsx}'],
          exclude: ['tests/renderer/**', ...SPAWN_HEAVY],
          ...timeouts
        }
      },
      {
        resolve: { alias },
        test: {
          name: 'node-spawn',
          environment: 'node',
          include: SPAWN_HEAVY,
          fileParallelism: false,
          ...timeouts
        }
      },
      {
        resolve: { alias },
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['tests/renderer/**/*.test.{ts,tsx}'],
          ...timeouts
        }
      }
    ]
  }
})
