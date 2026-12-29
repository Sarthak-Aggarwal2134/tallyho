// The writing tools of Slack's and Atlassian's connectors, by name, for each check. An older Claude Code cannot ask the app before a
// call, and in a newer one an organisation can turn hooks off (runner.ts): there a rule of the user's own that allows one of them would
// let a message steer a check into using it, and the app learns of a tool only from an earlier check. A name that Claude Code does not
// know does no harm: it warns of none with a `_` in it (its page on permissions, "Tool name wildcards"). Read on 25 Dec from Atlassian's list of supported tools, up to its part on Focus, and
// from the names that both connectors showed; Slack's documentation names only two of its own.
import { isToolOf, serverOf, type Connector } from '@shared/watcherTools'

const words = (text: string): string[] => text.trim().split(/\s+/)

const WRITING: Record<Connector, string[]> = {
  slack: words(`
    slack_send_message slack_send_message_draft slack_schedule_message slack_add_reaction slack_create_canvas slack_update_canvas
    slack_get_file_upload_url slack_complete_file_upload`),
  jira: words(`
    addCommentToJiraIssue addWorklogToJiraIssue createIssueLink createJiraIssue editJiraIssue transitionJiraIssue
    createConfluencePage updateConfluencePage createConfluenceFooterComment createConfluenceInlineComment
    createCompassComponent createCompassComponentRelationship createCompassCustomFieldDefinition addTeamworkGraphContext

    executeWrite executeDestructive submitMcpFeedback

    addOrEditJiraIssueComment addOrEditJiraIssueWorklog createJiraIssueLink manageJiraProjectVersion
    manageJiraProjectVersionRelatedWork manageJiraSprint createJiraBoard watchJiraIssue uploadAttachmentToJiraIssue
    editJiraEntityProperty createJiraIssueRemoteIssueLink convertJiraIssueHierarchy createJiraProject updateJiraProject
    updateJiraScreen deleteJiraIssue deleteJiraComment deleteJiraIssueAttachment

    createConfluenceContent updateConfluenceContent createConfluenceSpace setConfluenceSpaceInstructions copyConfluenceContent
    moveConfluenceContent archiveConfluenceContent unarchiveConfluenceContent restoreConfluenceContentVersion
    convertConfluenceContentMode setConfluenceContentStatus createConfluenceComment updateConfluenceComment
    updateConfluenceCommentResolution addConfluenceContentSuggestions createConfluenceAttachment addLabelsToConfluenceContent
    addConfluenceReaction removeConfluenceReaction addConfluenceContentPermissions removeConfluenceContentPermissions
    replaceConfluenceContentPermissions setConfluenceContentRestrictionState enableConfluencePublicLink disableConfluencePublicLink
    completeConfluenceTask reopenConfluenceTask starConfluenceContent unstarConfluenceContent starConfluenceSpace
    unstarConfluenceSpace watchConfluenceContent unwatchConfluenceContent watchConfluenceSpace unwatchConfluenceSpace
    watchConfluenceLabel unwatchConfluenceLabel createConfluenceInfographicForPage editConfluenceInfographicForPage
    createConfluenceMauiApp editConfluenceMauiApp manageConfluenceApproval

    updateJsmOpsAlert approveJsmRequestResolverPlans transitionJsmRequest createJsmRequest decideJsmRequestApproval
    setJsmAgentAvailability

    createBitbucketRepoPullRequest updateBitbucketRepoPullRequest mergeBitbucketRepoPullRequest approveBitbucketRepoPullRequest
    requestChangesOnBitbucketRepoPullRequest declineBitbucketRepoPullRequest addBitbucketRepoPullRequestComment
    updateBitbucketRepoPullRequestComment resolveBitbucketRepoPullRequestComment reopenBitbucketRepoPullRequestComment
    createBitbucketRepoPullRequestTask setBitbucketRepoPullRequestTaskState createBitbucketRepoBranch createBitbucketRepoCommit
    runBitbucketRepoPipeline

    createArtifactsUpload publishArtifact shareArtifact revokeArtifactShare createArtifactThumbnailUpload
    createLoomObjectUpload publishLoomObject updateLoomObjectMetadata updateLoomObjectVisibility shareLoomObject addLoomInteraction
    createLoomObjectFolder moveLoomObjectToFolder recoverLoomVideo

    createGoal updateGoal createGoalMetric createGoalUpdate editGoalUpdate createGoalComment addConnectionsToGoals
    removeConnectionsFromGoals manageGoalAccess createProject updateProject createProjectUpdate editProjectUpdate
    createProjectComment addConnectionsToProjects removeConnectionsFromProjects manageProjectAccess createTeam updateTeam
    createFocusArea updateFocusArea createFocusAreaStatusUpdate linkToFocusArea manageStarred manageFollowers createAsk
    duplicateAsk updateAsk addFocusComment manageFocusComment`)
}

/**
 * As a check names them: of each connector in its list by their full names, and of any other server by a pattern, which a refusal may
 * have (Claude Code 2.1.166, before the oldest that the app supports). A refusal goes before an allowance, so what the user's own
 * list has is not among them.
 */
export function writingTools(allowed: readonly string[]): string[] {
  const connectors: Connector[] = ['slack', 'jira']
  const all = connectors.flatMap((c) => {
    const servers = [...new Set(allowed.filter((t) => isToolOf(c, t)).map(serverOf)), 'mcp__*__']
    return servers.flatMap((server) => WRITING[c].map((name) => `${server}${name}`))
  })
  return all.filter((t) => !allowed.includes(t) && !(t.startsWith('mcp__*__') && allowed.some((a) => a.endsWith(t.slice('mcp__*'.length)))))
}
