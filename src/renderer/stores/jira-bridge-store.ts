import { create } from 'zustand'
import { logFrontendError } from '@/lib/log-api'
import { randomUUID } from '@/lib/uuid'
import {
  enrichJiraIssueSpec,
  fetchJiraContextBundle,
  JiraBridgeError,
  listJiraIssues,
  listTeamAgentActivity,
  pingJiraBridge,
  postJiraAgentProgress,
  registerJiraAgentSession
} from '@/lib/velageist-jira/client'
import type {
  JiraBridgeConfig,
  JiraContextBundle,
  JiraIssueSummary,
  JiraProgressDraft,
  JiraRegistration,
  VelageistAgentSession
} from '@/lib/velageist-jira/types'
import { checkoutFor, progressFor } from '@/lib/velageist-jira/worker'
import { worktreeApi } from '@/lib/worktree-api'
import { useAcpStore } from './acp-store'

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

export interface WorkerRegistration {
  payload: JiraRegistration
  status: 'pending' | 'synced' | 'failed' | 'unconfigured'
  checkBranch?: boolean
  message?: string
}

function configured(config: JiraBridgeConfig): boolean {
  return Boolean(config.bridgeUrl.trim() && config.bridgeToken.trim())
}

function registrationError(err: unknown): string {
  if (err instanceof JiraBridgeError) {
    if (err.status === 401 || err.status === 403)
      return 'Check your token in Bridge Setup, then retry.'
    if (err.code === 'UNCERTAIN') return 'Check Jira for this worker before retrying.'
    if (err.status === 409) return 'Check the session in Mission Control before retrying.'
    if (err.code === 'NETWORK') return 'Check your connection and retry.'
  }
  return 'Check the bridge URL and parallel session support, then retry.'
}

interface JiraBridgeState {
  registrations: Record<string, WorkerRegistration>
  markBranchMismatch: (payload: JiraRegistration) => void
  registerWorker: (payload: JiraRegistration) => Promise<void>
  retryRegistration: (sessionId: string) => Promise<void>
  setupRequested: boolean
  openSetup: () => void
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
  syncProgress: (
    worker: VelageistAgentSession,
    projectId: string,
    draft: JiraProgressDraft
  ) => Promise<string | null>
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

  registrations: {},
  setupRequested: false,
  openSetup: () => set({ isOpen: true, setupRequested: true }),
  markBranchMismatch: (payload) =>
    set((state) => ({
      registrations: {
        ...state.registrations,
        [payload.sessionId]: {
          payload,
          checkBranch: true,
          status: 'failed',
          message: 'Switch back to the original branch before retrying.'
        }
      }
    })),
  registerWorker: async (payload) => {
    const id = payload.sessionId
    const existing = get().registrations[id]
    if (existing?.status === 'pending' || existing?.status === 'synced') return
    const config = get().config
    const write = (entry: WorkerRegistration) =>
      set((state) => ({
        registrations: { ...state.registrations, [id]: entry }
      }))
    if (!configured(config)) {
      write({ payload, status: 'unconfigured', checkBranch: existing?.checkBranch })
      return
    }
    // The pending state is installed synchronously, before the first await.
    const pending: WorkerRegistration = { payload, status: 'pending' }
    write(pending)
    let outcome: WorkerRegistration
    try {
      if (existing?.checkBranch) {
        const session = useAcpStore.getState().sessions[id]
        const listing = await worktreeApi.list(session.cwd).catch(() => null)
        const checkout = listing?.success ? checkoutFor(session.cwd, listing.data ?? []) : undefined
        if (checkout?.branchName !== payload.branchName) {
          get().markBranchMismatch(payload)
          return
        }
      }
      await registerJiraAgentSession(config, payload)
      outcome = { payload, status: 'synced' }
    } catch (err) {
      outcome = { payload, status: 'failed', message: registrationError(err) }
      void logFrontendError({
        level: 'warn',
        source: 'velageist.jira.register',
        message: 'Jira registration not confirmed.'
      })
    }
    if (get().registrations[id] !== pending) return
    const latest = get().config
    if (!configured(latest)) write({ payload, status: 'unconfigured' })
    else if (latest.bridgeUrl !== config.bridgeUrl || latest.bridgeToken !== config.bridgeToken) {
      write({
        payload,
        status: 'failed',
        message: 'Bridge settings changed. Retry with the current settings.'
      })
    } else write(outcome)
  },
  retryRegistration: async (sessionId) => {
    const entry = get().registrations[sessionId]
    const local = useAcpStore.getState().sessions[sessionId]
    if (!entry || !local || local.status === 'closed') return
    await get().registerWorker(entry.payload)
  },

  open: () => set({ isOpen: true, setupRequested: false }),
  close: () => set({ isOpen: false, setupRequested: false }),
  toggle: () => set((s) => ({ isOpen: !s.isOpen })),

  updateConfig: (patch) => {
    const next = { ...get().config, ...patch }
    const previous = get().config
    const registrations = { ...get().registrations }
    if (next.bridgeUrl !== previous.bridgeUrl || next.bridgeToken !== previous.bridgeToken) {
      for (const [id, entry] of Object.entries(registrations)) {
        if (entry.status === 'pending') continue
        registrations[id] = {
          payload: entry.payload,
          status: 'unconfigured',
          checkBranch: entry.checkBranch
        }
      }
    }
    savePersistedConfig(next)
    set({
      config: next,
      registrations,
      teamSessions: [],
      selectedBundle: null,
      issues: [],
      selectedIssueKey: null
    })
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
    const config = get().config
    set({ loadingIssues: true })
    try {
      const [issueRes, teamRes] = await Promise.all([
        listJiraIssues(config, { projectKey: config.defaultProjectKey, jql }),
        listTeamAgentActivity(config, config.defaultProjectKey)
      ])
      if (get().config !== config) return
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
      if (get().config !== config) return
      set({
        teamSessions: [],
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

  syncProgress: async (worker, projectId, draft) => {
    if (get().syncingProgress) return null
    const config = get().config
    set({ syncingProgress: true })
    try {
      const local = worker.sessionId && useAcpStore.getState().sessions[worker.sessionId]
      if (
        !local ||
        local.status === 'closed' ||
        local.projectId !== projectId ||
        !get().teamSessions.includes(worker)
      ) {
        throw new Error('Reload the session list and select a local worker in this project.')
      }
      const listing = await worktreeApi.list(local.cwd)
      const checkout = listing.success ? checkoutFor(local.cwd, listing.data ?? []) : undefined
      const input = progressFor(worker, checkout, draft, randomUUID())
      if (get().config !== config) throw new Error('Bridge changed. Reload sessions first.')
      const result = await postJiraAgentProgress(config, input)
      await get().refreshIssues()
      if (get().selectedIssueKey === worker.issueKey) await get().selectIssue(worker.issueKey)
      if (draft.testResults && !input.testResults && !input.evidence) {
        return 'HEAD changed or is unavailable. Results were omitted. Sync testing at the current commit before sending new evidence.'
      }
      if (result.replayed)
        return 'Forge confirmed the previous event. No duplicate update was sent to Jira.'
      return result.session.confidence?.reason || 'Forge confirmed the worker update.'
    } catch (err) {
      void logFrontendError({
        level: 'warn',
        source: 'velageist.jira.progress',
        message: 'Worker update not confirmed.'
      })
      set({
        connectionStatus: 'error',
        connectionMessage: err instanceof Error ? err.message : 'Failed to sync progress to Jira'
      })
      return null
    } finally {
      set({ syncingProgress: false })
    }
  }
}))

export const useJiraBridgeOpen = (): boolean => useJiraBridgeStore((s) => s.isOpen)
