// An invented plan with two comments, for somebody who has not seen one. It has nothing of the user's, and is saved and sent nowhere.
import type { TicketPlan } from '@shared/plans'

const comment = (step: number, title: string, text: string): TicketPlan['comments'][number] => ({ id: `example-${step}`, planId: 'example', version: 1, step, title, text, at: 0, sentWith: 'example' })

export const EXAMPLE_PLAN: Pick<TicketPlan, 'text' | 'comments'> = {
  text: `Shoppers can save their order history as a file. Nothing else on the page changes.

1. **Add the button to the order history**
   In \`src/pages/orders.tsx\`, above the list. It is off while there is no order.
2. **Write the file**
   New function \`ordersToCsv()\` in \`src/lib/csv.ts\`, one line for each order: date, number, total.
3. **Test it with three orders**
   One of them has a comma in its total. Check: the file opens in a spreadsheet with three columns: date, number and total.
`,
  comments: [
    comment(1, 'Add the button to the order history', 'Hide it when there is no order. A button that is off raises questions.'),
    comment(2, 'Write the file', 'Leave out orders that were cancelled.')
  ]
}
