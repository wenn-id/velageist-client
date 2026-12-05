import { describe, expect, test } from 'vitest'
import {
  JiraBridgeError,
  listJiraIssues,
  parseDispatchPayloadJson,
  pingJiraBridge,
  postJiraAgentProgress
} from '@/lib/velageist-jira/client'
import type { JiraBridgeConfig } from '@/lib/velageist-jira/types'

const TEST_CONFIG: JiraBridgeConfig = {
  bridgeUrl: 'https://example.hello.atlassian-dev.net/x1/test-trigger',
  bridgeToken: 'vlg_test_secret',
  defaultProjectKey: 'KAN'
}

describe('velageist-jira Forge bridge client', () => {
  test('pingJiraBridge sends X-Velageist-Token header and parses response', async () => {
    let capturedHeaders: Record<string, string> = {}
    let capturedBody = ''
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers as Record<string, string>) ?? {}
      capturedBody = String(init?.body ?? '')
      return new Response(
        JSON.stringify({
          ok: true,
          service: 'Velageist Forge Bridge',
          version: '0.2.0',
          timestamp: '2026-12-05T09:40:00Z'
        }),
        { status: 200 }
      )
    }) as typeof fetch

    const res = await pingJiraBridge(TEST_CONFIG, mockFetch)
    expect(res.ok).toBe(true)
    expect(res.service).toBe('Velageist Forge Bridge')
    expect(capturedHeaders['X-Velageist-Token']).toBe('vlg_test_secret')
    expect(JSON.parse(capturedBody)).toEqual({ action: 'ping' })
  })

  test('throws JiraBridgeError on HTTP 401 unauthorized response', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ error: 'Unauthorized token' }), {
        status: 401
      })) as typeof fetch

    await expect(listJiraIssues(TEST_CONFIG, undefined, mockFetch)).rejects.toThrow(JiraBridgeError)
    await expect(listJiraIssues(TEST_CONFIG, undefined, mockFetch)).rejects.toThrow(
      'Unauthorized token'
    )
  })

  test('postJiraAgentProgress forwards stage, verification output, PR URL, and comment flag', async () => {
    let sent: Record<string, unknown> = {}
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body ?? '{}'))
      return new Response(
        JSON.stringify({
          ok: true,
          commentPosted: true,
          session: {
            issueKey: 'KAN-1',
            projectKey: 'KAN',
            agentName: 'Claude Code',
            branchName: 'chat/kan-1-health',
            stage: 'pr-ready',
            summary: 'All checks passed',
            updatedAt: '2026-12-05T09:41:00Z'
          }
        }),
        { status: 200 }
      )
    }) as typeof fetch

    const res = await postJiraAgentProgress(
      TEST_CONFIG,
      {
        issueKey: 'KAN-1',
        stage: 'pr-ready',
        summary: 'All checks passed',
        testResults: 'bun test: 6 passed',
        prUrl: 'https://github.com/wenn-id/velageist/pull/1',
        addComment: true
      },
      mockFetch
    )

    expect(res.commentPosted).toBe(true)
    expect(sent.action).toBe('postProgress')
    expect(sent.stage).toBe('pr-ready')
    expect(sent.addComment).toBe(true)
  })

  test('parseDispatchPayloadJson validates required fields and rejects malformed input', () => {
    const valid = parseDispatchPayloadJson(
      '{"issueKey":"KAN-5","summary":"Wire MCP","readinessScore":90}'
    )
    expect(valid.issueKey).toBe('KAN-5')
    expect(valid.readinessScore).toBe(90)

    expect(() => parseDispatchPayloadJson('not-json')).toThrow(JiraBridgeError)
    expect(() => parseDispatchPayloadJson('{"issueKey":"KAN-5"}')).toThrow(JiraBridgeError)
  })
})
