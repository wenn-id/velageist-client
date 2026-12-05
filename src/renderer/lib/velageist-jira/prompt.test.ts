import { describe, expect, test } from 'vitest'
import {
  buildJiraHandoffPrompt,
  issueFromDispatchPayload,
  jiraBranchSlug
} from '@/lib/velageist-jira/prompt'

describe('velageist-jira prompt & branch slug helpers', () => {
  test('jiraBranchSlug normalizes Jira keys and long summaries into valid worktree slugs', () => {
    expect(jiraBranchSlug('KAN-12', 'Add OAuth2 Refresh Token Flow!!')).toBe(
      'kan-12-add-oauth2-refresh-token-flow'
    )
    expect(jiraBranchSlug('PROJ-99', '   ')).toBe('proj-99')
    const longSlug = jiraBranchSlug(
      'DEV-1',
      'Implement a super long description that definitely exceeds thirty six characters cleanly'
    )
    expect(longSlug).toMatch(/^[a-z0-9-]+$/)
    expect(longSlug.endsWith('-')).toBe(false)
  })

  test('buildJiraHandoffPrompt embeds metadata, context gaps, linked issues, and workflow', () => {
    const issue = issueFromDispatchPayload({
      issueKey: 'kan-7',
      summary: 'Add health check endpoint',
      description: 'Return 200 OK with uptime.\nAcceptance criteria: unit tests pass.',
      readinessScore: 85
    })
    issue.linkedIssues = [
      { relation: 'blocks', key: 'KAN-8', summary: 'Deploy staging', status: 'To Do' }
    ]
    issue.recentComments = [
      { author: 'Alwan', created: '2026-12-05T09:00:00Z', body: 'Include build sha in JSON.' }
    ]

    const prompt = buildJiraHandoffPrompt(issue, 'chat/kan-7-add-health-check-endpoint')
    expect(prompt).toContain('# Jira Task: KAN-7 — Add health check endpoint')
    expect(prompt).toContain('chat/kan-7-add-health-check-endpoint')
    expect(prompt).toContain('85/100 (ready)')
    expect(prompt).toContain('KAN-8')
    expect(prompt).toContain('Include build sha in JSON.')
    expect(prompt).toContain('velageist-atlassian-bridge')
  })

  test('issueFromDispatchPayload flags missing context when description is short', () => {
    const issue = issueFromDispatchPayload({
      issueKey: 'KAN-2',
      summary: 'Fix bug',
      description: 'broken'
    })
    expect(issue.readiness.score).toBe(50)
    expect(issue.readiness.level).toBe('partial')
    expect(issue.readiness.missing.length).toBeGreaterThan(0)
  })
})
