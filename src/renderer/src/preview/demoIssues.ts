// What the invented Jira of the preview wants for a new issue: a task with one of many components, a bug with more, and a story that
// wants something the app cannot fill in.
import type { JiraField, JiraForm, JiraIssueType, JiraOption } from '@shared/newTicket'

export const DEMO_TYPES: JiraIssueType[] = [
  { id: '3', name: 'Task' },
  { id: '1', name: 'Bug' },
  { id: '7', name: 'Story' }
]

const AREAS = ['Checkout', 'Invoices', 'Search', 'Basket', 'Shipping', 'Returns', 'Accounts', 'Prices', 'Stock', 'Mail', 'Reports', 'Warehouse']
const PARTS = ['', ' API', ' app', ' jobs', ' tests', ' alerts', ' docs', ' data', ' admin', ' exports']
const COMPONENTS: JiraOption[] = AREAS.flatMap((area, i) => PARTS.map((part, n) => ({ id: String(100 + i * PARTS.length + n), name: `${area}${part}` })))
const components: JiraField = { id: 'components', name: 'Components', kind: 'many', options: COMPONENTS }
const version: JiraField = { id: 'customfield_10001', name: 'Found-In Version', kind: 'one', options: ['1.4.0', '1.3.2', '1.3.1', '1.3.0'].map((name, i) => ({ id: String(300 + i), name })) }
const priority: JiraField = { id: 'priority', name: 'Priority', kind: 'priority', options: ['Highest', 'High', 'Medium', 'Low'].map((name, i) => ({ id: String(i + 1), name })) }

export const demoForm = (typeId: string, readAt: number): JiraForm | undefined => {
  const type = DEMO_TYPES.find((t) => t.id === typeId)
  if (!type) return undefined
  const fields = { Task: [components], Bug: [components, version, priority], Story: [components] }[type.name] ?? []
  return { type, fields, unknown: type.name === 'Story' ? ['Sprint team'] : [], readAt }
}
