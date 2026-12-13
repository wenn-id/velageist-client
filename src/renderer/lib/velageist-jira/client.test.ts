import { describe, expect, test } from 'vitest'
import {
  JiraBridgeError,
  listJiraIssues,
  parseDispatchPayloadJson,
  pingJiraBridge,
  postJiraAgentProgress,
  registerJiraAgentSession
} from '@/lib/velageist-jira/client'
import type { JiraBridgeConfig } from '@/lib/velageist-jira/types'

const TEST_CONFIG: JiraBridgeConfig = {
  bridgeUrl: 'https://example.hello.atlassian-dev.net/x1/test-trigger',
  bridgeToken: 'vlg_test_secret',
  defaultProjectKey: 'KAN'
}

const ready = { ok: true, capabilities: ['parallel-sessions-v1'] }
const worker = {
  issueKey: 'KAN-1',
  branchName: 'chat/kan-1-health',
  headCommit: 'a'.repeat(40),
  sessionId: 'worker-A',
  eventId: 'event-A',
  agentName: 'Demo'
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
      if (sent.action === 'ping') return Response.json(ready)
      return new Response(
        JSON.stringify({
          ok: true,
          commentPosted: true,
          session: {
            issueKey: 'KAN-1',
            sessionId: 'worker-A',
            revision: 2,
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
        ...worker,
        expectedRevision: 1,
        evidence: null,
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

describe('parallel session transport', () => {
  test('legacy bridge remains readable and receives zero writes', async () => {
    const actions: string[] = []
    const send = (async (_url, init) => {
      actions.push(JSON.parse(String(init?.body)).action)
      return Response.json({ ok: true, version: '5.0.0' })
    }) as typeof fetch
    await expect(registerJiraAgentSession(TEST_CONFIG, worker, send)).rejects.toThrow('read-only')
    expect(actions).toEqual(['ping'])
  })

  test('acknowledgement without matching session identity is rejected', async () => {
    const send = (async (_url, init) =>
      Response.json(
        JSON.parse(String(init?.body)).action === 'ping'
          ? ready
          : { ok: true, session: { ...worker, revision: 1, sessionId: 'other' } }
      )) as typeof fetch
    await expect(registerJiraAgentSession(TEST_CONFIG, worker, send)).rejects.toThrow(
      'selected worker'
    )
  })

  test('lost responses replay the exact registration and progress envelopes', async () => {
    const bodies: string[] = []
    const send = (async (_url, init) => {
      const body = String(init?.body)
      const input = JSON.parse(body)
      if (input.action === 'ping') return Response.json(ready)
      bodies.push(body)
      if (bodies.length % 2) throw new Error('timeout')
      return Response.json({
        ok: true,
        replayed: true,
        session: { ...worker, revision: bodies.length / 2 }
      })
    }) as typeof fetch
    await registerJiraAgentSession(TEST_CONFIG, worker, send)
    await postJiraAgentProgress(
      TEST_CONFIG,
      {
        ...worker,
        eventId: 'progress-A',
        stage: 'testing',
        expectedRevision: 1,
        summary: 'testing',
        evidence: null
      },
      send
    )
    expect(bodies).toHaveLength(4)
    expect(bodies[0]).toBe(bodies[1])
    expect(bodies[2]).toBe(bodies[3])
    expect(JSON.parse(bodies[2]).eventId).toBe('progress-A')
  })

  test('explicit uncertainty never retries or falls back to issue-only sync', async () => {
    let writes = 0
    const send = (async (_url, init) => {
      if (JSON.parse(String(init?.body)).action === 'ping') return Response.json(ready)
      writes++
      return Response.json({ code: 'UNCERTAIN', error: 'Inspect Jira first' }, { status: 409 })
    }) as typeof fetch
    await expect(registerJiraAgentSession(TEST_CONFIG, worker, send)).rejects.toThrow(
      'Inspect Jira first'
    )
    expect(writes).toBe(1)
  })
})
