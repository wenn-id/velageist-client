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
}

export interface VelageistAgentSession {
  issueKey: string
  projectKey: string
  agentName: string
  branchName: string
  planSummary?: string
  stage: VelageistStage
  summary: string
  prUrl?: string
  testResults?: string
  startedAt?: string
  updatedAt: string
  history?: VelageistSessionHistoryEntry[]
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
  recentComments: JiraComment[]
  suggestedBranchSlug: string
  suggestedBranchName: string
  readiness: JiraReadiness
  activeSession?: VelageistAgentSession | null
}

export interface JiraContextBundle {
  issue: JiraIssueSummary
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
