import type { WorktreeInfo } from '@shared/types/worktree.types'
import { normalizePath } from '@/lib/working-copy'
import type {
  JiraProgress,
  JiraProgressDraft,
  JiraRegistration,
  VelageistAgentSession
} from './types'

type Checkout = Pick<JiraRegistration, 'branchName' | 'headCommit'>

export function checkoutFor(cwd: string, rows: WorktreeInfo[]): Checkout | undefined {
  const key = normalizePath(cwd)
  const row = rows.find((item) => normalizePath(item.path) === key)
  if (!key || !row?.branch || row.outsideProjectRoot) return undefined
  const sha = row.headCommit?.toLowerCase() ?? ''
  return {
    branchName: row.branch,
    headCommit: /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) && !/^0+$/.test(sha) ? sha : ''
  }
}

export function registrationFor(
  issue: { issueKey: string; summary: string },
  agentName: string,
  sessionId: string,
  checkout: Checkout
): JiraRegistration {
  return {
    issueKey: issue.issueKey.toUpperCase(),
    sessionId,
    eventId: 'register',
    ...checkout,
    agentName: `${agentName} (Velageist)`,
    planSummary: `Launched ${agentName} for ${issue.issueKey}: ${issue.summary}`
  }
}

export function progressFor(
  worker: VelageistAgentSession,
  checkout: Checkout | undefined,
  draft: JiraProgressDraft,
  eventId: string
): JiraProgress {
  if (
    !worker.sessionId ||
    worker.revision === undefined ||
    !Number.isSafeInteger(worker.revision)
  ) {
    throw new Error('Reload and select a registered Forge worker.')
  }
  if (!checkout || checkout.branchName !== worker.branchName) {
    throw new Error('The checkout no longer matches this worker. Reopen its original branch.')
  }
  const current = checkout.headCommit !== '' && checkout.headCommit === worker.headCommit
  const output = draft.testResults?.trim()
  let evidence: JiraProgress['evidence'] = null
  // A text report is never promoted to CI. Only forward a signed envelope
  // for the previously registered head. Forge verifies the signature.
  if (current && output?.startsWith('{')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(output)
    } catch {
      throw new Error('Invalid result JSON. Paste a signed CI result or plain text.')
    }
    if (parsed && typeof parsed === 'object' && 'source' in parsed && parsed.source === 'ci') {
      if (
        !('commit' in parsed) ||
        parsed.commit !== checkout.headCommit ||
        !('signature' in parsed) ||
        typeof parsed.signature !== 'string' ||
        !parsed.signature
      ) {
        throw new Error('CI evidence must be signed for the current commit.')
      }
      evidence = parsed
    }
  }
  return {
    issueKey: worker.issueKey,
    sessionId: worker.sessionId,
    expectedRevision: worker.revision,
    eventId,
    ...checkout,
    stage: draft.stage,
    summary: draft.summary,
    prUrl: draft.prUrl,
    addComment: draft.addComment,
    testResults: current && !evidence ? output || undefined : undefined,
    evidence
  }
}
