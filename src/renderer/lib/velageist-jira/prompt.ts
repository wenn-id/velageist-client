import type { JiraDispatchPayload, JiraIssueSummary } from './types'

/**
 * Produces a valid Velageist/Velageist worktree branch slug (`a-z0-9` runs joined by `-`).
 * Example: `("KAN-12", "Add OAuth refresh!")` -> `"kan-12-add-oauth-refresh"`.
 */
export function jiraBranchSlug(issueKey: string, summary: string): string {
  const keySlug = issueKey
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const summarySlug = summary
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/, '')

  if (!keySlug && !summarySlug) return 'jira-task'
  if (!summarySlug) return keySlug
  if (!keySlug) return summarySlug
  return `${keySlug}-${summarySlug}`
}

export function buildJiraHandoffPrompt(
  issue: Pick<
    JiraIssueSummary,
    | 'issueKey'
    | 'summary'
    | 'description'
    | 'issueType'
    | 'priority'
    | 'status'
    | 'labels'
    | 'linkedIssues'
    | 'confluenceDocs'
    | 'remoteLinks'
    | 'recentComments'
    | 'readiness'
  >,
  branchName: string
): string {
  const lines: string[] = [
    `# Jira Task: ${issue.issueKey} — ${issue.summary}`,
    '',
    `- **Type:** ${issue.issueType || 'Task'}`,
    `- **Priority:** ${issue.priority || 'Medium'}`,
    `- **Status:** ${issue.status || 'Open'}`,
    `- **Isolated Worktree Branch:** \`${branchName}\``,
    `- **Context Readiness Score:** ${issue.readiness.score}/100 (${issue.readiness.level})`
  ]

  if (issue.labels.length > 0) {
    lines.push(`- **Labels:** ${issue.labels.join(', ')}`)
  }

  if (issue.readiness.missing.length > 0) {
    lines.push(
      '',
      '## Context Gaps Flagged by Velageist',
      ...issue.readiness.missing.map((gap) => `- ${gap}`)
    )
  }

  lines.push(
    '',
    '## Description & Acceptance Criteria',
    issue.description.trim() || '_No description provided on the Jira ticket._'
  )

  if (issue.confluenceDocs && issue.confluenceDocs.length > 0) {
    lines.push(
      '',
      '## Matched Confluence Specs',
      ...issue.confluenceDocs.map(
        (doc) =>
          `- **${doc.title}** (${doc.space}): ${doc.url}${doc.excerpt ? `\n  > ${doc.excerpt}` : ''}`
      )
    )
  }

  if (issue.linkedIssues.length > 0) {
    lines.push(
      '',
      '## Linked Jira Issues',
      ...issue.linkedIssues.map(
        (link) =>
          `- [${link.relation || 'related'}] **${link.key}**: ${link.summary} (${link.status})`
      )
    )
  }

  if (issue.recentComments.length > 0) {
    lines.push(
      '',
      '## Recent Discussion',
      ...issue.recentComments.map((c) => `- **${c.author}**: ${c.body}`)
    )
  }

  lines.push(
    '',
    '## Velageist Execution Protocol (`velageist-atlassian-bridge`)',
    '1. Inspect the relevant codebase files and formulate a concise implementation plan before editing.',
    `2. Implement the changes cleanly on branch \`${branchName}\`.`,
    '3. Run the relevant unit tests, typecheck, and linter and record the exact verification output.',
    '4. Summarize changed files, verification results, and any remaining questions so progress can be synced back to Jira.'
  )

  return lines.join('\n')
}

export function issueFromDispatchPayload(payload: JiraDispatchPayload): JiraIssueSummary {
  const issueKey = payload.issueKey.trim().toUpperCase()
  const summary = payload.summary.trim()
  const description = (payload.description ?? '').trim()
  const slug = payload.branchSlug?.trim() || jiraBranchSlug(issueKey, summary)
  const score =
    typeof payload.readinessScore === 'number'
      ? payload.readinessScore
      : description.length >= 40
        ? 80
        : 50
  return {
    issueKey,
    projectKey: issueKey.split('-')[0] || 'JIRA',
    issueType: 'Task',
    summary,
    description,
    status: 'Dispatched',
    priority: 'Medium',
    assignee: 'Unassigned',
    labels: [],
    updated: new Date().toISOString(),
    linkedIssues: [],
    recentComments: [],
    suggestedBranchSlug: slug,
    suggestedBranchName: payload.branchName?.trim() || `chat/${slug}`,
    readiness: {
      score,
      level: score >= 80 ? 'ready' : score >= 50 ? 'partial' : 'needs-context',
      checks: [],
      missing: description.length >= 40 ? [] : ['Detailed description (>= 40 chars)']
    },
    activeSession: null
  }
}
