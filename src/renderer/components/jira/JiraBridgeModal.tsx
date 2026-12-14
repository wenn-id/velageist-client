import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  ArrowRightLeft,
  Bot,
  CheckCircle2,
  ClipboardPaste,
  Globe,
  Settings,
  Upload
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { parseDispatchPayloadJson } from '@/lib/velageist-jira/client'
import { launchJiraIssueWorktree } from '@/lib/velageist-jira/handoff'
import { issueFromDispatchPayload } from '@/lib/velageist-jira/prompt'
import type { JiraIssueSummary, VelageistStage } from '@/lib/velageist-jira/types'
import { useAcpStore } from '@/stores/acp-store'
import { useJiraBridgeStore } from '@/stores/jira-bridge-store'
import { useActiveProject } from '@/stores/project-store'

type ModalTab = 'issues' | 'sync' | 'setup'

const STAGES: Array<{ id: VelageistStage; label: string }> = [
  { id: 'planning', label: 'Planning' },
  { id: 'coding', label: 'Coding' },
  { id: 'testing', label: 'Testing' },
  { id: 'pr-ready', label: 'PR Ready' },
  { id: 'blocked', label: 'Blocked' }
]

function readinessBadgeClass(score: number): string {
  if (score >= 80) return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
  if (score >= 50) return 'bg-amber-500/15 text-amber-400 border-amber-500/30'
  return 'bg-rose-500/15 text-rose-400 border-rose-500/30'
}

export function JiraBridgeModal(): React.JSX.Element {
  const isOpen = useJiraBridgeStore((s) => s.isOpen)
  const close = useJiraBridgeStore((s) => s.close)
  const config = useJiraBridgeStore((s) => s.config)
  const updateConfig = useJiraBridgeStore((s) => s.updateConfig)
  const connectionStatus = useJiraBridgeStore((s) => s.connectionStatus)
  const connectionMessage = useJiraBridgeStore((s) => s.connectionMessage)
  const issues = useJiraBridgeStore((s) => s.issues)
  const loadingIssues = useJiraBridgeStore((s) => s.loadingIssues)
  const selectedIssueKey = useJiraBridgeStore((s) => s.selectedIssueKey)
  const selectedBundle = useJiraBridgeStore((s) => s.selectedBundle)
  const loadingBundle = useJiraBridgeStore((s) => s.loadingBundle)
  const teamSessions = useJiraBridgeStore((s) => s.teamSessions)
  const syncingProgress = useJiraBridgeStore((s) => s.syncingProgress)
  const testConnection = useJiraBridgeStore((s) => s.testConnection)
  const refreshIssues = useJiraBridgeStore((s) => s.refreshIssues)
  const selectIssue = useJiraBridgeStore((s) => s.selectIssue)
  const enrichIssue = useJiraBridgeStore((s) => s.enrichIssue)
  const syncProgress = useJiraBridgeStore((s) => s.syncProgress)

  const activeProject = useActiveProject()
  const [tab, setTab] = useState<ModalTab>(() => (config.bridgeToken ? 'issues' : 'setup'))
  const setupRequested = useJiraBridgeStore((s) => s.setupRequested)
  useEffect(() => {
    if (setupRequested) setTab('setup')
  }, [setupRequested])

  const [useWorktree, setUseWorktree] = useState(true)
  const [autoSend, setAutoSend] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [enriching, setEnriching] = useState(false)

  // Quick-paste JSON fallback (works even before entering a Bridge Token)
  const [pasteJson, setPasteJson] = useState('')

  // Sync progress form state
  const [workerKey, setWorkerKey] = useState('')
  const localSessions = useAcpStore((s) => s.sessions)
  const workers = teamSessions.filter((row) => {
    const local = row.sessionId && localSessions[row.sessionId]
    return (
      local && activeProject && local.projectId === activeProject.id && local.status !== 'closed'
    )
  })
  const worker = workers.find((row) => `${row.issueKey}:${row.sessionId}` === workerKey)
  const [syncStage, setSyncStage] = useState<VelageistStage>('pr-ready')
  const [syncSummary, setSyncSummary] = useState('')
  const [syncTestResults, setSyncTestResults] = useState('')
  const [syncPrUrl, setSyncPrUrl] = useState('')
  const [syncAddComment, setSyncAddComment] = useState(true)

  useEffect(() => {
    if (isOpen && tab !== 'setup' && config.bridgeToken.trim()) void refreshIssues()
  }, [isOpen, tab, config.bridgeToken, refreshIssues])

  const selectWorker = (key: string) => {
    setWorkerKey(key)
    setSyncSummary('')
    setSyncTestResults('')
    setSyncPrUrl('')
  }

  const activeIssue: JiraIssueSummary | null =
    selectedBundle?.issue ?? issues.find((i) => i.issueKey === selectedIssueKey) ?? null

  const handleLaunchIssue = async (issue: JiraIssueSummary): Promise<void> => {
    if (!activeProject) {
      toast.error('Open a project folder in Velageist first.')
      return
    }
    setLaunching(true)
    try {
      const ok = await launchJiraIssueWorktree({
        projectId: activeProject.id,
        isGitRepo: Boolean(activeProject.isGitRepo),
        issue,
        useWorktree,
        autoSend
      })
      if (ok) {
        close()
      }
    } finally {
      setLaunching(false)
    }
  }

  const handleQuickPasteLaunch = async (): Promise<void> => {
    try {
      const parsed = parseDispatchPayloadJson(pasteJson)
      const issue = issueFromDispatchPayload(parsed)
      await handleLaunchIssue(issue)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid dispatch payload JSON')
    }
  }

  const handleSyncSubmit = async (): Promise<void> => {
    if (!activeProject || !worker || !syncSummary.trim()) {
      toast.error('Select a local worker and enter a progress summary first.')
      return
    }
    const message = await syncProgress(worker, activeProject.id, {
      stage: syncStage,
      summary: syncSummary.trim(),
      testResults: syncTestResults.trim() || undefined,
      prUrl: syncPrUrl.trim() || undefined,
      addComment: syncAddComment
    })
    if (message) {
      toast.success(`Synced ${worker.issueKey} [${syncStage}] to Forge`, { description: message })
      setSyncSummary('')
      setSyncTestResults('')
    } else {
      toast.error(
        useJiraBridgeStore.getState().connectionMessage || 'Sync failed. Reload sessions.'
      )
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (!open ? close() : undefined)}>
      <DialogContent className="flex max-h-[86vh] w-full max-w-4xl flex-col gap-4 overflow-hidden p-0">
        <div className="border-b border-border px-5 pt-5 pb-3">
          <DialogHeader>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex size-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <ArrowRightLeft size={16} aria-hidden="true" />
                </span>
                <div>
                  <DialogTitle className="text-base font-semibold">
                    Velageist — Atlassian Jira Bridge
                  </DialogTitle>
                  <DialogDescription className="text-xs">
                    Pull Jira context bundles from Forge, launch isolated agent worktrees, and sync
                    verified progress back to Jira.
                  </DialogDescription>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {connectionStatus === 'connected' && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-2xs font-medium text-emerald-400">
                    <CheckCircle2 size={12} /> Connected
                  </span>
                )}
                {connectionStatus === 'error' && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-2xs font-medium text-rose-400">
                    <AlertTriangle size={12} /> Disconnected
                  </span>
                )}
              </div>
            </div>
          </DialogHeader>

          <div className="mt-3 flex items-center gap-1.5" role="tablist">
            <Button
              variant={tab === 'issues' ? 'secondary' : 'ghost'}
              size="xs"
              onClick={() => setTab('issues')}
            >
              <Bot size={14} /> Issues & Worktree Launch
            </Button>
            <Button
              variant={tab === 'sync' ? 'secondary' : 'ghost'}
              size="xs"
              onClick={() => setTab('sync')}
            >
              <Upload size={14} /> Sync Progress to Jira ({teamSessions.length})
            </Button>
            <Button
              variant={tab === 'setup' ? 'secondary' : 'ghost'}
              size="xs"
              onClick={() => setTab('setup')}
            >
              <Settings size={14} /> Bridge Setup & Quick Paste
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {tab === 'issues' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
              <div className="flex flex-col gap-2 md:col-span-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Project {config.defaultProjectKey || 'ALL'} Issues
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={loadingIssues}
                    onClick={() => void refreshIssues()}
                  >
                    {loadingIssues ? <Spinner size={12} decorative /> : null}
                    Refresh
                  </Button>
                </div>

                {!config.bridgeToken.trim() ? (
                  <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                    <p className="font-medium text-foreground">Pair with Jira Forge first</p>
                    <p className="mt-1">
                      Open <strong>Velageist Mission Control</strong> in your Jira project, reveal
                      your Bridge Token, and paste it in the <strong>Bridge Setup</strong> tab (or
                      use Quick Paste JSON).
                    </p>
                    <Button
                      variant="secondary"
                      size="xs"
                      className="mt-2.5"
                      onClick={() => setTab('setup')}
                    >
                      Open Bridge Setup
                    </Button>
                  </div>
                ) : loadingIssues && issues.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-lg border border-border p-4 text-xs text-muted-foreground">
                    <Spinner size={14} decorative /> Loading issues from Atlassian Forge...
                  </div>
                ) : issues.length === 0 ? (
                  <div className="rounded-lg border border-border p-4 text-xs text-muted-foreground">
                    No issues returned for project <strong>{config.defaultProjectKey}</strong>.
                    Create a ticket in Jira (e.g. KAN-1) and click Refresh.
                  </div>
                ) : (
                  <div className="flex max-h-[420px] flex-col gap-1.5 overflow-y-auto pr-1">
                    {issues.map((issue) => {
                      const isSelected = issue.issueKey === selectedIssueKey
                      return (
                        <button
                          key={issue.issueKey}
                          type="button"
                          onClick={() => void selectIssue(issue.issueKey)}
                          className={cn(
                            'flex flex-col gap-1 rounded-lg border p-2.5 text-left transition-colors',
                            isSelected
                              ? 'border-primary bg-primary/10'
                              : 'border-border bg-card hover:bg-muted/60'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-foreground">
                              {issue.issueKey}
                            </span>
                            <span
                              className={cn(
                                'rounded-full border px-1.5 py-0.5 text-[10px] font-medium',
                                readinessBadgeClass(issue.readiness.score)
                              )}
                            >
                              Context {issue.readiness.score}/100
                            </span>
                          </div>
                          <p className="line-clamp-2 text-xs text-foreground">{issue.summary}</p>
                          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span>{issue.status}</span>
                            {issue.activeSession ? (
                              <span className="font-medium text-primary">
                                Active: {issue.activeSession.stage}
                              </span>
                            ) : null}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 md:col-span-7">
                {loadingBundle ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Spinner size={14} decorative /> Loading full context bundle...
                  </div>
                ) : !activeIssue ? (
                  <div className="text-xs text-muted-foreground">
                    Select a Jira issue on the left to inspect its Context Readiness Score,
                    acceptance criteria, and launch an isolated coding agent worktree.
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-primary">
                            {activeIssue.issueKey}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {activeIssue.status}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {activeIssue.priority}
                          </span>
                          {activeIssue.risk ? (
                            <span
                              className={cn(
                                'rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase',
                                activeIssue.risk.riskLevel === 'high'
                                  ? 'border-rose-500/30 bg-rose-500/15 text-rose-400'
                                  : activeIssue.risk.riskLevel === 'medium'
                                    ? 'border-amber-500/30 bg-amber-500/15 text-amber-400'
                                    : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400'
                              )}
                            >
                              {activeIssue.risk.riskLevel} risk ({activeIssue.risk.riskScore})
                            </span>
                          ) : null}
                        </div>
                        <h3 className="mt-1 text-sm font-semibold text-foreground">
                          {activeIssue.summary}
                        </h3>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium',
                          readinessBadgeClass(activeIssue.readiness.score)
                        )}
                      >
                        {activeIssue.readiness.score}/100
                      </span>
                    </div>

                    {activeIssue.readiness.missing.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-300">
                        <div>
                          <span className="font-medium">Missing context signals: </span>
                          {activeIssue.readiness.missing.join(' · ')}
                        </div>
                        {config.bridgeToken.trim() ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={enriching}
                            onClick={async () => {
                              setEnriching(true)
                              try {
                                const score = await enrichIssue(activeIssue.issueKey)
                                if (score !== null) {
                                  toast.success(
                                    `Enriched ${activeIssue.issueKey} — Context Readiness: ${score}/100`
                                  )
                                }
                              } finally {
                                setEnriching(false)
                              }
                            }}
                          >
                            {enriching ? <Spinner size={12} decorative /> : null}
                            Enrich Spec in Jira
                          </Button>
                        ) : null}
                      </div>
                    )}

                    {activeIssue.confluenceDocs && activeIssue.confluenceDocs.length > 0 && (
                      <div className="rounded-md border border-sky-500/30 bg-sky-500/10 p-2.5 text-xs">
                        <div className="font-medium text-sky-300">
                          Matched Confluence Specs ({activeIssue.confluenceDocs.length})
                        </div>
                        <ul className="mt-1 flex flex-col gap-1 text-[11px] text-foreground">
                          {activeIssue.confluenceDocs.map((doc) => (
                            <li key={doc.id} className="truncate">
                              <span className="font-medium">{doc.title}</span>{' '}
                              <span className="text-muted-foreground">({doc.space})</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="max-h-40 overflow-y-auto rounded-md border border-border bg-muted/30 p-2.5 text-xs whitespace-pre-wrap text-foreground">
                      {activeIssue.description || 'No description provided on this Jira ticket.'}
                    </div>

                    <div className="rounded-md border border-border bg-muted/20 p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Target Git Worktree Branch</span>
                        <code className="font-mono text-xs text-foreground">
                          {activeIssue.suggestedBranchName}
                        </code>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-2">
                        <div className="flex items-center gap-2 text-xs text-foreground">
                          <Switch
                            id="velageist-use-worktree"
                            checked={useWorktree}
                            onCheckedChange={setUseWorktree}
                            disabled={!activeProject?.isGitRepo}
                          />
                          <label htmlFor="velageist-use-worktree">
                            Isolate in new Git worktree
                          </label>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-foreground">
                          <Switch
                            id="velageist-auto-send"
                            checked={autoSend}
                            onCheckedChange={setAutoSend}
                          />
                          <label htmlFor="velageist-auto-send">Auto-send prompt immediately</label>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-muted-foreground">
                        {activeProject
                          ? `Target project: ${activeProject.name}`
                          : 'Open a project folder first'}
                      </span>
                      <Button
                        size="sm"
                        disabled={!activeProject || launching}
                        onClick={() => void handleLaunchIssue(activeIssue)}
                      >
                        {launching ? <Spinner size={14} decorative /> : <Bot size={14} />}
                        {launching ? 'Launching worktree…' : 'Start Working in Worktree'}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {tab === 'sync' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 md:col-span-7">
                <h3 className="text-sm font-semibold text-foreground">
                  Report worker progress to Jira
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">Local worker</span>
                    <select
                      value={workerKey}
                      disabled={syncingProgress || loadingIssues}
                      onChange={(e) => selectWorker(e.target.value)}
                      className="min-w-0 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                    >
                      <option value="">
                        {workers.length ? 'Select a worker' : 'No registered workers here'}
                      </option>
                      {workers.map((row) => (
                        <option
                          key={`${row.issueKey}:${row.sessionId}`}
                          value={`${row.issueKey}:${row.sessionId}`}
                        >
                          {row.issueKey} / {row.branchName} / {row.sessionId}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">Stage</span>
                    <select
                      value={syncStage}
                      onChange={(e) => setSyncStage(e.target.value as VelageistStage)}
                      className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                    >
                      {STAGES.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {worker ? (
                  <p className="break-all font-mono text-xs text-muted-foreground">
                    {worker.issueKey} / {worker.branchName} / r{worker.revision} /{' '}
                    {worker.headCommit?.slice(0, 12) || 'HEAD unknown'}
                  </p>
                ) : null}
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">Progress Summary</span>
                  <textarea
                    rows={3}
                    value={syncSummary}
                    onChange={(e) => setSyncSummary(e.target.value)}
                    placeholder="Implemented health check endpoint and unit tests."
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">
                    Test output or signed CI JSON (optional)
                  </span>
                  <input
                    type="text"
                    value={syncTestResults}
                    onChange={(e) => setSyncTestResults(e.target.value)}
                    placeholder="bun test: 14 passed, tsc --noEmit: 0 errors"
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">Pull Request URL (optional)</span>
                  <input
                    type="url"
                    value={syncPrUrl}
                    onChange={(e) => setSyncPrUrl(e.target.value)}
                    placeholder="https://github.com/org/repo/pull/42"
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                  />
                </label>

                <div className="flex items-center gap-2 text-xs text-foreground">
                  <Switch
                    id="velageist-add-comment"
                    checked={syncAddComment}
                    onCheckedChange={setSyncAddComment}
                  />
                  <label htmlFor="velageist-add-comment">
                    Post structured ADF progress comment on the Jira issue
                  </label>
                </div>

                <Button
                  size="sm"
                  disabled={syncingProgress || loadingIssues || !worker}
                  onClick={() => void handleSyncSubmit()}
                >
                  {syncingProgress ? <Spinner size={14} decorative /> : <Upload size={14} />}
                  {syncingProgress ? 'Syncing to Jira…' : 'Sync Progress to Jira'}
                </Button>
              </div>

              <div className="flex flex-col gap-2 md:col-span-5">
                <span className="text-xs font-medium text-muted-foreground">
                  Active Team Sessions (Mission Control)
                </span>
                {teamSessions.length === 0 ? (
                  <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
                    No active team sessions tracked yet.
                  </div>
                ) : (
                  teamSessions.map((s) => (
                    <div
                      key={`${s.issueKey}:${s.sessionId}`}
                      className="flex flex-col gap-1 rounded-lg border border-border bg-card p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-primary">{s.issueKey}</span>
                        <div className="flex items-center gap-1">
                          {s.confidence?.status === 'policy-bypass' ? (
                            <span>POLICY BYPASS</span>
                          ) : s.confidence?.status === 'verified' ? (
                            <span className="rounded border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                              VERIFIED
                            </span>
                          ) : s.confidence?.status === 'unverified' ? (
                            <span className="rounded border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-400">
                              UNVERIFIED
                            </span>
                          ) : null}
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase">
                            {s.stage}
                          </span>
                        </div>
                      </div>
                      <span className="font-medium text-foreground">{s.agentName}</span>
                      <code className="text-[11px] text-muted-foreground">
                        {s.branchName} / {s.sessionId ?? 'legacy'}
                      </code>
                      {s.summary ? <p className="text-muted-foreground">{s.summary}</p> : null}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'setup' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
                <div className="flex items-center gap-2">
                  <Globe size={15} className="text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    Live Atlassian Forge Bridge
                  </h3>
                </div>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">Forge Web Trigger URL</span>
                  <input
                    type="url"
                    value={config.bridgeUrl}
                    onChange={(e) => updateConfig({ bridgeUrl: e.target.value })}
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">
                    Workspace Bridge Token (from Jira → Velageist Mission Control)
                  </span>
                  <input
                    type="password"
                    value={config.bridgeToken}
                    onChange={(e) => updateConfig({ bridgeToken: e.target.value })}
                    placeholder="vlg_..."
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">Default Jira Project Key</span>
                  <input
                    type="text"
                    value={config.defaultProjectKey}
                    onChange={(e) =>
                      updateConfig({ defaultProjectKey: e.target.value.toUpperCase() })
                    }
                    placeholder="KAN"
                    className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                  />
                </label>

                {connectionMessage && (
                  <p
                    className={cn(
                      'text-xs',
                      connectionStatus === 'error' ? 'text-rose-400' : 'text-emerald-400'
                    )}
                  >
                    {connectionMessage}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    disabled={connectionStatus === 'checking'}
                    onClick={async () => {
                      const ok = await testConnection()
                      if (ok) {
                        await refreshIssues()
                        setTab('issues')
                      }
                    }}
                  >
                    {connectionStatus === 'checking' ? <Spinner size={14} decorative /> : null}
                    Test & Sync Issues
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
                <div className="flex items-center gap-2">
                  <ClipboardPaste size={15} className="text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    Quick Paste Dispatch Payload
                  </h3>
                </div>
                <p className="text-xs text-muted-foreground">
                  Copy the JSON payload directly from the <strong>Velageist Agent Bridge</strong>{' '}
                  panel on any Jira issue and launch an isolated coding worktree immediately — no
                  token required.
                </p>
                <textarea
                  rows={8}
                  value={pasteJson}
                  onChange={(e) => setPasteJson(e.target.value)}
                  placeholder='{"issueKey":"KAN-1","summary":"Add health check endpoint","description":"..."}'
                  className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!pasteJson.trim() || !activeProject || launching}
                  onClick={() => void handleQuickPasteLaunch()}
                >
                  <Bot size={14} /> Launch Worktree from Payload
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
