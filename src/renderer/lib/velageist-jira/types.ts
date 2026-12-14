export type VelageistStage = 'planning' | 'coding' | 'testing' | 'pr-ready' | 'blocked'

export interface JiraReadinessCheck {
  id: string
  label: string
  passed: boolean
  weight: number
}

export interface JiraReadiness {
  score: number
  level: 'ready' | 'partial' | 'needs-context'
  checks: JiraReadinessCheck[]
  missing: string[]
}

export interface JiraLinkedIssue {
  relation: string
  key: string
  summary: string
  status: string
}

export interface JiraComment {
  author: string
  created: string
  body: string
}

export interface VelageistSessionHistoryEntry {
  stage: VelageistStage
  summary: string
  at: string
  eventId?: string
  revision?: number
  confidence?: ShipConfidence
}

export interface JiraConfluenceDoc {
  id: string
  title: string
  space: string
  excerpt: string
  url: string
  lastModified?: string | null
}

export interface JiraRemoteLink {
  title: string
  url: string
}

export interface ShipConfidence {
  status: 'verified' | 'unverified' | 'blocked' | 'in-progress' | 'policy-bypass'
  source?: string
  commit?: string
  runId?: string
  completedAt?: string
  total?: number
  verified: boolean
  reason: string
}

export interface VelageistAgentSession {
  sessionId?: string
  revision?: number
  headCommit?: string
  issueKey: string
  projectKey: string
  agentName: string
  branchName: string
  planSummary?: string
  stage: VelageistStage
  summary: string
  prUrl?: string
  testResults?: string
  confidence?: ShipConfidence | null
  transitionedTo?: string
  startedAt?: string
  updatedAt: string
  history?: VelageistSessionHistoryEntry[]
}

export interface IssueRiskAnalysis {
  riskScore: number
  riskLevel: 'low' | 'medium' | 'high'
  strategy: 'single-worktree' | 'review-checkpoints' | 'decompose-first'
  strategyLabel: string
  factors: Array<{ id: string; label: string; weight: number; mitigation: string }>
}

export interface JiraIssueSummary {
  issueKey: string
  projectKey: string
  issueType: string
  summary: string
  description: string
  status: string
  priority: string
  assignee: string
  labels: string[]
  updated: string | null
  linkedIssues: JiraLinkedIssue[]
  remoteLinks?: JiraRemoteLink[]
  confluenceDocs?: JiraConfluenceDoc[]
  confluenceStatus?: string
  recentComments: JiraComment[]
  suggestedBranchSlug: string
  suggestedBranchName: string
  readiness: JiraReadiness
  risk?: IssueRiskAnalysis
  sessions?: VelageistAgentSession[]
  activeSession?: VelageistAgentSession | null
}

export interface JiraContextBundle {
  issue: JiraIssueSummary
  sessions?: VelageistAgentSession[]
  activeSession: VelageistAgentSession | null
  velageistDispatchPrompt: string
}

export interface JiraBridgeConfig {
  bridgeUrl: string
  bridgeToken: string
  defaultProjectKey: string
}

export interface JiraDispatchPayload {
  issueKey: string
  summary: string
  branchSlug?: string
  branchName?: string
  readinessScore?: number
  description?: string
}

export interface JiraWorker {
  issueKey: string
  sessionId: string
  branchName: string
  headCommit: string
  eventId: string
}

export interface JiraRegistration extends JiraWorker {
  agentName: string
  planSummary?: string
}

export interface JiraProgressDraft {
  stage: VelageistStage
  summary: string
  testResults?: string
  prUrl?: string
  addComment?: boolean
}

export interface JiraProgress extends JiraWorker, JiraProgressDraft {
  expectedRevision: number
  evidence: Record<string, unknown> | null
}
