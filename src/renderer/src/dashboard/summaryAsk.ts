// The one request for a new summary, whoever asked for it: Refresh in Why / Impact, or "Ask Claude for the story". The user sends it.
import { holdsRequest, REFRESH_NOTICE } from '@shared/summaryRequest'
import { getApi } from '../api'
import { createAsker } from './claudeAsk'

export const summaryAsker = createAsker({ send: (id) => getApi().summary.requestRefresh(id), holds: holdsRequest, notice: REFRESH_NOTICE })
export const { asks: summaryAsks, ask: askForSummary, useAsk: useSummaryAsk } = summaryAsker
