import { type LastSelectedAgent, PersistenceKeys } from '@shared/types/persistence.types'
import { toast } from 'sonner'
import { LaunchAbort, launchChat } from '@/components/agents/launcher/launch-chat'
import { openNewChat } from '@/components/chat/new-chat/open-new-chat'
import { seedComposerDraft } from '@/components/chat/use-composer-draft'
import type { ContentBlock } from '@/lib/acp-api'
import { persistenceApi } from '@/lib/api'
import { logFrontendError } from '@/lib/log-api'
import { worktreeApi } from '@/lib/worktree-api'
import { getDefaultCwdForProject } from '@/lib/worktree-context'
import { useAcpStore } from '@/stores/acp-store'
import { registerJiraAgentSession } from './client'
import { buildJiraHandoffPrompt, jiraBranchSlug } from './prompt'
import type { JiraBridgeConfig, JiraIssueSummary } from './types'
import { checkoutFor, registrationFor } from './worker'

export interface JiraLaunchOptions {
  projectId: string
  isGitRepo: boolean
  issue: JiraIssueSummary
  useWorktree: boolean
  autoSend: boolean
  bridgeConfig?: JiraBridgeConfig
}

async function resolveHandoffAgent(): Promise<{ id: string; name: string } | null> {
  const configs = useAcpStore.getState().agentConfigs
  if (configs.length === 0) return null
  const saved = await persistenceApi
    .read<LastSelectedAgent>(PersistenceKeys.lastSelectedAgent)
    .catch(() => null)
  const savedId = saved?.success && saved.data?.mode === 'acp' ? saved.data.agentId : null
  const chosen = configs.find((c) => c.id === savedId) ?? configs[0]
  return { id: chosen.id, name: chosen.name }
}

/**
 * Hands a Jira issue into a Velageist ACP coding agent (optionally inside a fresh
 * isolated git worktree named `chat/<issue-key>-<slug>`), and syncs the active
 * session back to Atlassian Forge when bridge credentials are configured.
 */
export async function launchJiraIssueWorktree(options: JiraLaunchOptions): Promise<boolean> {
  const { projectId, isGitRepo, issue, useWorktree, autoSend, bridgeConfig } = options

  const agent = await resolveHandoffAgent()
  if (!agent) {
    toast.error('Set up a coding agent first', {
      description: 'Configure Claude Code, Codex, or Gemini CLI in Velageist, then retry.'
    })
    void openNewChat({ projectId, reason: 'jira-handoff' })
    return false
  }

  const projectRoot = getDefaultCwdForProject(projectId)
  const slug = issue.suggestedBranchSlug || jiraBranchSlug(issue.issueKey, issue.summary)
  let branchName = `chat/${slug}`
  let newWorktree: { projectRoot: string; baseBranch: string; branchSlug: string } | undefined

  if (useWorktree && isGitRepo) {
    const base = await worktreeApi.resolveBaseBranch(projectRoot)
    if (base.success && base.data?.defaultBase) {
      newWorktree = {
        projectRoot,
        baseBranch: base.data.defaultBase,
        branchSlug: slug
      }
    } else {
      toast.warning('Could not resolve default Git branch — launching in current checkout instead.')
    }
  }

  let launchCwd = projectRoot
  let promptText = buildJiraHandoffPrompt(issue, branchName)
  let firstTurnBlocks: ContentBlock[] | null = autoSend
    ? [{ type: 'text', text: promptText }]
    : null

  let draftSeeded = false
  const seedDraft = (sessionId: string): void => {
    if (autoSend || draftSeeded) return
    draftSeeded = true
    seedComposerDraft(projectId, sessionId, promptText)
  }

  try {
    const { started } = launchChat({
      configId: agent.id,
      projectId,
      surface: { kind: 'pane' },
      checkout: { launchCwd: projectRoot },
      newWorktree,
      placeholder: firstTurnBlocks ? { initialUserBlocks: firstTurnBlocks } : undefined,
      beforeStart: async (checkout) => {
        launchCwd = checkout.launchCwd
        const listing =
          isGitRepo && !checkout.worktreeBranch
            ? await worktreeApi.list(launchCwd).catch(() => null)
            : null
        const current = listing?.success ? checkoutFor(launchCwd, listing.data ?? []) : undefined
        branchName = checkout.worktreeBranch || current?.branchName || 'current checkout'
        promptText = buildJiraHandoffPrompt(issue, branchName)
        if (autoSend) firstTurnBlocks = [{ type: 'text', text: promptText }]
        return { blocks: firstTurnBlocks }
      },
      onAdopt: (_from, to) => {
        seedDraft(to)
      }
    })

    const sessionId = await started
    seedDraft(sessionId)

    if (bridgeConfig?.bridgeUrl.trim() && bridgeConfig?.bridgeToken.trim()) {
      try {
        const listing = isGitRepo ? await worktreeApi.list(launchCwd) : null
        const checkout = listing?.success ? checkoutFor(launchCwd, listing.data ?? []) : undefined
        if (checkout && branchName !== 'current checkout' && branchName !== checkout.branchName) {
          throw new Error('Branch changed during launch. Check the worker before registering.')
        }
        await registerJiraAgentSession(
          bridgeConfig,
          registrationFor(issue, agent.name, sessionId, checkout ?? { branchName, headCommit: '' })
        )
      } catch (err) {
        toast.warning('Worker started locally. Jira registration was not confirmed.', {
          description: err instanceof Error ? err.message : 'Check Bridge Setup.'
        })
        void logFrontendError({
          level: 'warn',
          source: 'velageist.jira.register',
          message: 'Jira worker registration was not confirmed.'
        })
      }
    }

    toast.success(`Velageist launched ${issue.issueKey}`, {
      description: newWorktree
        ? `Running ${agent.name} in isolated worktree (${branchName})`
        : `Running ${agent.name} in current workspace`
    })
    return true
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to launch Jira coding session.'
    if (err instanceof LaunchAbort) {
      toast.error(message)
    } else {
      toast.error('Jira handoff failed', { description: message })
    }
    void logFrontendError({
      level: 'error',
      source: 'velageist.jira.handoff',
      message
    })
    return false
  }
}
