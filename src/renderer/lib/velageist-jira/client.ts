import type {
  JiraBridgeConfig,
  JiraContextBundle,
  JiraDispatchPayload,
  JiraIssueSummary,
  JiraProgress,
  JiraRegistration,
  VelageistAgentSession
} from './types'

export class JiraBridgeError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string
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
  let text: string
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Velageist-Token': token
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify(payload)
    })
    text = await response.text()
  } catch {
    throw new JiraBridgeError(
      'Forge did not confirm the request. Check your connection.',
      undefined,
      'NETWORK'
    )
  }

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
    const code =
      typeof parsed === 'object' && parsed !== null && 'code' in parsed
        ? String(parsed.code)
        : undefined
    throw new JiraBridgeError(errMsg, response.status, code)
  }

  return parsed as T
}

export async function pingJiraBridge(
  config: JiraBridgeConfig,
  fetchImpl?: typeof fetch
): Promise<{
  ok: boolean
  service: string
  version: string
  timestamp: string
  capabilities?: string[]
}> {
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

interface WriteResult {
  ok: boolean
  session: VelageistAgentSession
  replayed?: boolean
  commentPosted?: boolean
}

async function writeWorker(
  config: JiraBridgeConfig,
  action: 'registerSession' | 'postProgress',
  input: JiraRegistration | JiraProgress,
  fetchImpl?: typeof fetch
): Promise<WriteResult> {
  const ping = await pingJiraBridge(config, fetchImpl)
  if (!ping?.ok || !ping.capabilities?.includes('parallel-sessions-v1')) {
    throw new JiraBridgeError('This Forge bridge is read-only until it supports parallel sessions.')
  }
  const payload = { action, ...input }
  // Forge reserves an event before Jira effects. Only retry transport failures,
  // never an explicit conflict or an uncertain result from the server.
  const send = () => callBridge<WriteResult>(config, payload, fetchImpl)
  const result = await send().catch((err: unknown) => {
    if (err instanceof JiraBridgeError && err.code === 'NETWORK' && err.status === undefined)
      return send()
    throw err
  })
  const row = result?.session
  if (
    !result?.ok ||
    !row ||
    row.issueKey !== input.issueKey ||
    row.sessionId !== input.sessionId ||
    row.branchName !== input.branchName ||
    !Number.isSafeInteger(row.revision) ||
    (row.revision ?? 0) < 1 ||
    ('expectedRevision' in input && (row.revision ?? 0) <= input.expectedRevision)
  ) {
    throw new JiraBridgeError(
      'Forge did not confirm the selected worker. Reload sessions before retrying.'
    )
  }
  return result
}

export function registerJiraAgentSession(
  config: JiraBridgeConfig,
  input: JiraRegistration,
  fetchImpl?: typeof fetch
): Promise<WriteResult> {
  return writeWorker(config, 'registerSession', input, fetchImpl)
}

export function postJiraAgentProgress(
  config: JiraBridgeConfig,
  input: JiraProgress,
  fetchImpl?: typeof fetch
): Promise<WriteResult> {
  return writeWorker(config, 'postProgress', input, fetchImpl)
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
