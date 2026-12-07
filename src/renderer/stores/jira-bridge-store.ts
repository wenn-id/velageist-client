import { create } from 'zustand'
import {
  enrichJiraIssueSpec,
  fetchJiraContextBundle,
  listJiraIssues,
  listTeamAgentActivity,
  pingJiraBridge,
  postJiraAgentProgress
} from '@/lib/velageist-jira/client'
import type {
  JiraBridgeConfig,
  JiraContextBundle,
  JiraIssueSummary,
  VelageistAgentSession,
  VelageistStage
} from '@/lib/velageist-jira/types'

const STORAGE_KEY = 'velageist.jiraBridge.config.v1'

export const DEFAULT_BRIDGE_URL =
  'https://1a672820-e143-4725-82a6-b66ebc07ad91.hello.atlassian-dev.net/x1/rIwoeE0Lei1Z3_2c_22JCpM8tRM'

function loadPersistedConfig(): JiraBridgeConfig {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<JiraBridgeConfig>
      return {
        bridgeUrl: parsed.bridgeUrl ?? DEFAULT_BRIDGE_URL,
        bridgeToken: parsed.bridgeToken ?? '',
        defaultProjectKey: parsed.defaultProjectKey ?? 'KAN'
      }
    }
  } catch {
    // Ignore storage read errors in restricted environments.
  }
  return {
    bridgeUrl: DEFAULT_BRIDGE_URL,
    bridgeToken: '',
    defaultProjectKey: 'KAN'
  }
}

function savePersistedConfig(config: JiraBridgeConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
    }
  } catch {
    // Ignore storage write errors.
  }
}

export type BridgeConnectionStatus = 'idle' | 'checking' | 'connected' | 'error'

interface JiraBridgeState {
  isOpen: boolean
  config: JiraBridgeConfig
  connectionStatus: BridgeConnectionStatus
  connectionMessage: string | null
  issues: JiraIssueSummary[]
  loadingIssues: boolean
  selectedIssueKey: string | null
  selectedBundle: JiraContextBundle | null
  loadingBundle: boolean
  teamSessions: VelageistAgentSession[]
  syncingProgress: boolean

  open: () => void
  close: () => void
  toggle: () => void
  updateConfig: (patch: Partial<JiraBridgeConfig>) => void
  testConnection: () => Promise<boolean>
  refreshIssues: (jql?: string) => Promise<void>
  selectIssue: (issueKey: string) => Promise<void>
  enrichIssue: (issueKey: string) => Promise<number | null>
  syncProgress: (input: {
    issueKey: string
    stage: VelageistStage
    summary: string
    prUrl?: string
    testResults?: string
    addComment?: boolean
  }) => Promise<boolean>
}

export const useJiraBridgeStore = create<JiraBridgeState>((set, get) => ({
  isOpen: false,
  config: loadPersistedConfig(),
  connectionStatus: 'idle',
  connectionMessage: null,
  issues: [],
  loadingIssues: false,
  selectedIssueKey: null,
  selectedBundle: null,
  loadingBundle: false,
  teamSessions: [],
  syncingProgress: false,

  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
  toggle: () => set((s) => ({ isOpen: !s.isOpen })),

  updateConfig: (patch) => {
    const next = { ...get().config, ...patch }
    savePersistedConfig(next)
    set({ config: next })
  },

  testConnection: async () => {
    set({ connectionStatus: 'checking', connectionMessage: null })
    try {
      const res = await pingJiraBridge(get().config)
      set({
        connectionStatus: 'connected',
        connectionMessage: `Connected to ${res.service} v${res.version}`
      })
      return true
    } catch (err) {
      set({
        connectionStatus: 'error',
        connectionMessage: err instanceof Error ? err.message : 'Connection failed'
      })
      return false
    }
  },

  refreshIssues: async (jql) => {
    set({ loadingIssues: true })
    try {
      const config = get().config
      const [issueRes, teamRes] = await Promise.all([
        listJiraIssues(config, { projectKey: config.defaultProjectKey, jql }),
        listTeamAgentActivity(config, config.defaultProjectKey).catch(() => ({
          projectKey: config.defaultProjectKey,
          count: 0,
          sessions: [] as VelageistAgentSession[]
        }))
      ])
      set({
        issues: issueRes.issues,
        teamSessions: teamRes.sessions,
        connectionStatus: 'connected',
        connectionMessage: `Synced ${issueRes.issues.length} issue(s) from Atlassian Forge`
      })
      if (!get().selectedIssueKey && issueRes.issues.length > 0) {
        void get().selectIssue(issueRes.issues[0].issueKey)
      }
    } catch (err) {
      set({
        connectionStatus: 'error',
        connectionMessage: err instanceof Error ? err.message : 'Failed to fetch Jira issues'
      })
    } finally {
      set({ loadingIssues: false })
    }
  },

  selectIssue: async (issueKey) => {
    set({ selectedIssueKey: issueKey, loadingBundle: true })
    try {
      const bundle = await fetchJiraContextBundle(get().config, issueKey)
      set({ selectedBundle: bundle })
    } catch {
      const fallback = get().issues.find((i) => i.issueKey === issueKey) ?? null
      set({
        selectedBundle: fallback
          ? {
              issue: fallback,
              activeSession: fallback.activeSession ?? null,
              velageistDispatchPrompt: ''
            }
          : null
      })
    } finally {
      set({ loadingBundle: false })
    }
  },

  enrichIssue: async (issueKey) => {
    try {
      const res = await enrichJiraIssueSpec(get().config, issueKey)
      await get().refreshIssues()
      await get().selectIssue(issueKey)
      return res.newReadinessScore
    } catch (err) {
      set({
        connectionStatus: 'error',
        connectionMessage: err instanceof Error ? err.message : 'Failed to enrich issue spec'
      })
      return null
    }
  },

  syncProgress: async (input) => {
    set({ syncingProgress: true })
    try {
      await postJiraAgentProgress(get().config, input)
      await get().refreshIssues()
      if (get().selectedIssueKey === input.issueKey) {
        await get().selectIssue(input.issueKey)
      }
      return true
    } catch (err) {
      set({
        connectionStatus: 'error',
        connectionMessage: err instanceof Error ? err.message : 'Failed to sync progress to Jira'
      })
      return false
    } finally {
      set({ syncingProgress: false })
    }
  }
}))

export const useJiraBridgeOpen = (): boolean => useJiraBridgeStore((s) => s.isOpen)
