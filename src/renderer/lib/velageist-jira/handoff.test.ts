import { afterEach, describe, expect, test, vi } from 'vitest'
import type { ChatLaunchRequest } from '@/components/agents/launcher/launch-chat'
import type { JiraRegistration, VelageistAgentSession } from './types'

const { launchChat, list, sessions, seed } = vi.hoisted(() => ({
  launchChat: vi.fn(),
  list: vi.fn(),
  sessions: {} as Record<string, { cwd: string; projectId: string; status: string }>,
  seed: vi.fn()
}))
vi.mock('@/components/agents/launcher/launch-chat', () => ({
  launchChat,
  LaunchAbort: class extends Error {}
}))
vi.mock('@/components/chat/new-chat/open-new-chat', () => ({ openNewChat: vi.fn() }))
vi.mock('@/components/chat/use-composer-draft', () => ({ seedComposerDraft: seed }))
vi.mock('@/lib/api', () => ({ persistenceApi: { read: async () => null } }))
vi.mock('@/lib/log-api', () => ({ logFrontendError: vi.fn() }))
vi.mock('@/lib/worktree-api', () => ({
  worktreeApi: {
    list,
    resolveBaseBranch: async () => ({ success: true, data: { defaultBase: 'main' } })
  }
}))
vi.mock('@/lib/worktree-context', () => ({ getDefaultCwdForProject: () => '/repo' }))
vi.mock('@/stores/acp-store', () => ({
  useAcpStore: { getState: () => ({ sessions, agentConfigs: [{ id: 'demo', name: 'Worker' }] }) }
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

import { useJiraBridgeStore } from '@/stores/jira-bridge-store'
import { launchJiraIssueWorktree } from './handoff'
import { issueFromDispatchPayload } from './prompt'
import { checkoutFor, progressFor } from './worker'

const config = {
  bridgeUrl: 'https://example.invalid/bridge',
  bridgeToken: 'synthetic',
  defaultProjectKey: 'DEMO'
}
const issue = issueFromDispatchPayload({ issueKey: 'DEMO-2', summary: 'Verify handoff' })
const trees = ['a', 'b'].map((name) => ({
  name,
  path: `/repo/${name}`,
  branch: `chat/${name}`,
  headCommit: name.repeat(40)
}))
const worker: VelageistAgentSession = {
  issueKey: issue.issueKey,
  projectKey: 'DEMO',
  agentName: 'Worker',
  sessionId: 'a',
  branchName: 'chat/a',
  headCommit: 'a'.repeat(40),
  revision: 1,
  stage: 'planning',
  summary: 'Started',
  updatedAt: '2026-12-14T00:00:00Z'
}
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Jira worker handoff', () => {
  test('two launches use adopted IDs, actual branches and worktree heads through the progress store', async () => {
    const registrations: JiraRegistration[] = []
    const updates: JiraRegistration[] = []
    const rows: VelageistAgentSession[] = []
    list.mockResolvedValue({ success: true, data: trees })
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const input = JSON.parse(String(init.body))
      if (input.action === 'ping')
        return Response.json({ ok: true, capabilities: ['parallel-sessions-v1'] })
      if (input.action === 'registerSession') {
        registrations.push(input)
        const row = { ...worker, ...input }
        rows.push(row)
        return Response.json({ ok: true, session: row })
      }
      if (input.action === 'listSessions') return Response.json({ sessions: rows })
      if (input.action === 'listIssues') return Response.json({ issues: [] })
      if (input.action !== 'postProgress') throw new Error('Unexpected action')
      updates.push(input)
      return Response.json({ ok: true, session: { ...input, revision: 2 } })
    })
    for (const tree of trees) {
      const id = `adopted-${tree.name}`
      sessions[id] = { cwd: tree.path, projectId: 'project', status: 'active' }
      launchChat.mockImplementationOnce((request: ChatLaunchRequest) => ({
        started: (async () => {
          await request.beforeStart?.({ launchCwd: tree.path, worktreeBranch: tree.branch })
          request.onAdopt?.('placeholder', id)
          return id
        })()
      }))
      expect(
        await launchJiraIssueWorktree({
          projectId: 'project',
          issue,
          useWorktree: true,
          isGitRepo: true,
          autoSend: false,
          bridgeConfig: config
        })
      ).toBe(true)
      expect(seed).toHaveBeenCalledWith('project', id, expect.stringContaining(tree.branch))
    }
    expect(registrations.map((r) => r.sessionId)).toEqual(['adopted-a', 'adopted-b'])
    useJiraBridgeStore.setState({ config, teamSessions: rows })
    for (const tree of trees) {
      const state = useJiraBridgeStore.getState()
      const current = state.teamSessions.find((s) => s.branchName === tree.branch)
      if (!current) throw new Error('Missing worker')
      expect(
        await state.syncProgress(current, 'project', { stage: 'testing', summary: 'Checking' })
      ).toBeTruthy()
    }
    expect(updates).toHaveLength(2)
    for (const [i, tree] of trees.entries()) {
      const expected = {
        issueKey: 'DEMO-2',
        sessionId: `adopted-${tree.name}`,
        branchName: tree.branch,
        headCommit: tree.headCommit
      }
      expect(registrations[i]).toMatchObject(expected)
      expect(updates[i]).toMatchObject({ ...expected, expectedRevision: 1, evidence: null })
      expect(updates[i].eventId).not.toBe(registrations[i].eventId)
      expect(updates[i]).not.toHaveProperty('cwd')
    }
  })

  test('changed or unreadable HEAD discards old output and signed metadata', () => {
    const evidence = {
      source: 'ci',
      commit: worker.headCommit,
      signature: 'synthetic',
      runId: 'run/1'
    }
    const draft = {
      stage: 'testing' as const,
      summary: 'Check',
      testResults: JSON.stringify(evidence)
    }
    const checkout = { branchName: worker.branchName, headCommit: 'a'.repeat(40) }
    expect(progressFor(worker, checkout, draft, '1').evidence).toEqual(evidence)
    for (const headCommit of ['', 'b'.repeat(40)]) {
      const next = progressFor(worker, { ...checkout, headCommit }, draft, '2')
      expect(next.headCommit).toBe(headCommit)
      expect(next.evidence).toBeNull()
      expect(next.testResults).toBeUndefined()
      expect(
        progressFor(worker, { ...checkout, headCommit }, { ...draft, testResults: 'passed' }, '3')
          .testResults
      ).toBeUndefined()
    }
    expect(() =>
      progressFor(
        worker,
        checkout,
        { ...draft, testResults: JSON.stringify({ ...evidence, commit: 'old' }) },
        '4'
      )
    ).toThrow('current commit')
  })

  test('missing and mismatched metadata cannot select another worktree', () => {
    expect(checkoutFor('/repo/missing', trees)).toBeUndefined()
    expect(checkoutFor('/repo/a', [{ ...trees[0], headCommit: 'short' }])?.headCommit).toBe('')
    const draft = { stage: 'testing' as const, summary: 'Check' }
    expect(() => progressFor(worker, checkoutFor('/repo/b', trees), draft, '1')).toThrow(
      'original branch'
    )
    expect(() => progressFor({ ...worker, revision: undefined }, undefined, draft, '2')).toThrow(
      'registered'
    )
  })
})
