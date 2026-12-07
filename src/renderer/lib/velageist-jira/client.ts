import type {
  JiraBridgeConfig,
  JiraContextBundle,
  JiraDispatchPayload,
  JiraIssueSummary,
  VelageistAgentSession,
  VelageistStage
} from './types'

export class JiraBridgeError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'JiraBridgeError'
  }
}

async function callBridge<T>(
  config: JiraBridgeConfig,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const url = config.bridgeUrl.trim()
  const token = config.bridgeToken.trim()
  if (!url) {
    throw new JiraBridgeError('Set your Forge Web Trigger URL in Bridge Setup first.')
  }
  if (!token) {
    throw new JiraBridgeError(
      'Paste your Velageist Bridge Token from Jira -> Velageist Mission Control.'
    )
  }

  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Velageist-Token': token
      },
      body: JSON.stringify(payload)
    })
  } catch (err) {
    throw new JiraBridgeError(
      err instanceof Error ? `Network error: ${err.message}` : 'Could not reach Forge Bridge URL.'
    )
  }

  const text = await response.text()
  let parsed: unknown = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = { error: text }
    }
  }

  if (!response.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error?: unknown }).error)
        : `Forge Bridge returned HTTP ${response.status}`
    throw new JiraBridgeError(errMsg, response.status)
  }

  return parsed as T
}

export async function pingJiraBridge(
  config: JiraBridgeConfig,
  fetchImpl?: typeof fetch
): Promise<{ ok: boolean; service: string; version: string; timestamp: string }> {
  return callBridge(config, { action: 'ping' }, fetchImpl)
}

export async function listJiraIssues(
  config: JiraBridgeConfig,
  params?: { projectKey?: string; jql?: string; maxResults?: number },
  fetchImpl?: typeof fetch
): Promise<{ total: number; jql: string; issues: JiraIssueSummary[] }> {
  return callBridge(
    config,
    {
      action: 'listIssues',
      projectKey: params?.projectKey ?? config.defaultProjectKey,
      jql: params?.jql,
      maxResults: params?.maxResults ?? 25
    },
    fetchImpl
  )
}

export async function fetchJiraContextBundle(
  config: JiraBridgeConfig,
  issueKey: string,
  fetchImpl?: typeof fetch
): Promise<JiraContextBundle> {
  return callBridge(config, { action: 'getContextBundle', issueKey }, fetchImpl)
}

export async function enrichJiraIssueSpec(
  config: JiraBridgeConfig,
  issueKey: string,
  fetchImpl?: typeof fetch
): Promise<{ ok: boolean; issue: JiraIssueSummary; newReadinessScore: number }> {
  return callBridge(config, { action: 'enrichSpec', issueKey }, fetchImpl)
}

export async function registerJiraAgentSession(
  config: JiraBridgeConfig,
  input: {
    issueKey: string
    agentName: string
    branchName: string
    planSummary?: string
  },
  fetchImpl?: typeof fetch
): Promise<{ ok: boolean; session: VelageistAgentSession }> {
  return callBridge(config, { action: 'registerSession', ...input }, fetchImpl)
}

export async function postJiraAgentProgress(
  config: JiraBridgeConfig,
  input: {
    issueKey: string
    stage: VelageistStage
    summary: string
    prUrl?: string
    testResults?: string
    addComment?: boolean
    agentName?: string
    branchName?: string
  },
  fetchImpl?: typeof fetch
): Promise<{ ok: boolean; session: VelageistAgentSession; commentPosted: boolean }> {
  return callBridge(config, { action: 'postProgress', ...input }, fetchImpl)
}

export async function listTeamAgentActivity(
  config: JiraBridgeConfig,
  projectKey?: string,
  fetchImpl?: typeof fetch
): Promise<{ projectKey: string; count: number; sessions: VelageistAgentSession[] }> {
  return callBridge(
    config,
    { action: 'listSessions', projectKey: projectKey ?? config.defaultProjectKey },
    fetchImpl
  )
}

export function parseDispatchPayloadJson(raw: string): JiraDispatchPayload {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new JiraBridgeError(
      'Invalid JSON. Copy the Dispatch Payload block from the Jira Issue Panel.'
    )
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new JiraBridgeError('Dispatch payload must be a JSON object.')
  }

  const obj = parsed as Record<string, unknown>
  const issueKey = typeof obj.issueKey === 'string' ? obj.issueKey.trim() : ''
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : ''
  if (!issueKey || !summary) {
    throw new JiraBridgeError('Dispatch payload must include "issueKey" and "summary".')
  }

  return {
    issueKey,
    summary,
    branchSlug: typeof obj.branchSlug === 'string' ? obj.branchSlug : undefined,
    branchName: typeof obj.branchName === 'string' ? obj.branchName : undefined,
    readinessScore: typeof obj.readinessScore === 'number' ? obj.readinessScore : undefined,
    description: typeof obj.description === 'string' ? obj.description : undefined
  }
}
