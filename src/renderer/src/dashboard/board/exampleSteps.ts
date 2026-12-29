// The code of the steps in the example, as main would read it from the files. All made up, like the example itself.
import type { StepCode, StoryStep } from '@shared/board'

type Lines = Extract<StepCode, { is: 'lines' }>
const rows = (from: number, text: string): Lines['rows'] => text.split('\n').map((line, i) => ({ at: from + i, text: line }))

const CODE: Record<string, Lines> = {
  startNight: {
    is: 'lines',
    rows: rows(
      18,
      `export async function startNight(day: string): Promise<void> {
  for (const shop of await shopsWithExport()) {
    const sent = await runExport({ shop, day })
    await finishNight(shop, day, sent)
  }
}`
    ),
    uses: { count: 3, some: [{ name: 'runExport', file: 'src/jobs/export.ts', line: 34 }, { name: 'finishNight', file: 'src/jobs/night.ts', line: 31 }, { name: 'shopsWithExport', file: 'src/shops/list.ts', line: 7 }] }
  },
  runExport: { is: 'lines', rows: rows(34, 'export async function runExport(run: ExportRun): Promise<number> {'), usedBy: { count: 1, some: [{ name: 'startNight', file: 'src/jobs/night.ts', line: 18 }] }, uses: { count: 2, some: [{ name: 'prepareExport', file: 'src/jobs/export.ts', line: 27 }, { name: 'retry', file: 'src/lib/retry.ts', line: 15 }] } },
  uploadChunk: {
    is: 'lines',
    rows: rows(
      12,
      `export async function uploadChunk(name: string, chunk: Uint8Array): Promise<void> {
  await client.putObject({ bucket: BUCKET, name, body: chunk })
}`
    ),
    usedBy: { count: 2, some: [{ name: 'runExport', file: 'src/jobs/export.ts', line: 34 }, { name: 'sendInvoice', file: 'src/invoices/send.ts', line: 22 }] }
  },
  putObject: {
    is: 'lines',
    rows: rows(
      61,
      `  async putObject({ bucket, name, body }) {
    const answer = await this.http.put(this.urlOf(bucket, name), body)
    if (answer.status >= 400) {
      failFor(answer)
    }
    return { etag: answer.headers.get('etag') }
  }`
    )
  },
  failFor: {
    is: 'lines',
    rows: rows(
      25,
      `export function failFor(answer) {
  const { status, statusText } = answer
  const error = new Error(statusText)
  error.status = status
  throw error
}`
    ).map((r) => (r.at >= 27 && r.at <= 29 ? { ...r, isKey: true as const } : r))
  },
  finishNight: {
    is: 'lines',
    rows: rows(
      31,
      `async function finishNight(shop: string, day: string, sent: number): Promise<void> {
  await nights.save({ shop, day, sent, endedAt: new Date() })
  await mailTo(shop, describeExport({ shop, day }, sent))
}`
    ),
    usedBy: { count: 1, some: [{ name: 'startNight', file: 'src/jobs/night.ts', line: 18 }] }
  }
}
/** One that is not among them is gone, as in a file that has changed since. */
export const exampleStep = (step: StoryStep | undefined): StepCode => (step && Object.hasOwn(CODE, step.name) ? CODE[step.name]! : { is: 'unread' })
