<div align="center">

# Velageist Desktop Client

**Context-aware multi-agent coding workspace bridged with Atlassian Forge & MCP**

Built for **Codegeist 2026** (*"Build with context. Ship with confidence."*). Velageist connects Atlassian Jira & Rovo context directly into isolated local Git worktrees running Claude Code, Codex, Gemini CLI, and other ACP coding agents.

</div>

---

## Companion Repositories

- **Atlassian Forge App (`rovo:mcp`, `rovo:agent`, Jira Issue Panel, Mission Control, `SKILL.md`):**
  https://github.com/wenn-id/velageist-forge
- **Velageist Desktop Client (this repository, branch `feat/velageist-codegeist`):**
  https://github.com/wenn-id/velageist-client

## What's New in Velageist (Codegeist 2026)

- **Native Jira Bridge (`Jira Bridge` in left rail & `Ctrl+K` → `Jira: Open Velageist Bridge`):**
  - Connects directly to the deployed Atlassian Forge `webtrigger` bridge using an encrypted `@forge/kvs` workspace token (`vlg_...`) — plus an offline **Quick Paste JSON Dispatch Payload** mode.
  - Displays live Jira issues alongside their **0–100 Context Readiness Score** and missing-context warnings.
- **One-Click Isolated Worktree Handoff (`src/renderer/lib/velageist-jira/`):**
  - Click **Start Working in Worktree** on any Jira issue to spawn an isolated Git worktree (`chat/<issue-key>-<slug>`), launch your configured ACP coding agent with full Jira context + the `velageist-atlassian-bridge` `SKILL.md` workflow, and register the live session back to Jira.
- **Live Progress & PR Verification Sync:**
  - Push live stages (`planning`, `coding`, `testing`, `pr-ready`, `blocked`), test verification evidence, PR links, and structured ADF Jira comments straight from Velageist Desktop to **Velageist Mission Control** in Jira.

## Key Velageist Files Added

- `src/renderer/lib/velageist-jira/types.ts` — Shared Jira context, readiness, and Forge session contracts
- `src/renderer/lib/velageist-jira/client.ts` & `client.test.ts` — Authenticated Forge Web Trigger client & dispatch payload parser
- `src/renderer/lib/velageist-jira/prompt.ts` & `prompt.test.ts` — Branch slug generator & context-rich handoff prompt builder
- `src/renderer/lib/velageist-jira/handoff.ts` — Isolated Git worktree & ACP agent launcher
- `src/renderer/stores/jira-bridge-store.ts` — Persisted Zustand store for Forge bridge config, issues, and active team sessions
- `src/renderer/components/jira/JiraBridgeModal.tsx` — 3-tab Jira Bridge UI (Issues & Worktree Launch, Sync Progress to Jira, Bridge Setup & Quick Paste)

## Jira worker sync

Requires the Forge bridge capability `parallel-sessions-v1` from [Forge #17](https://github.com/wenn-id/velageist-forge/pull/17), built on [Ship Confidence #16](https://github.com/wenn-id/velageist-forge/pull/16). A legacy bridge can still serve reads. Session registration and progress stop before writing if the capability is missing.

1. Launch a Jira worker. Registration uses the adopted ACP session ID, actual branch and full Git HEAD from the launch directory. A missing SHA is sent as an empty string.
2. In Sync Progress select the local worker by issue, branch and session ID. The list matches recent Forge sessions to open ACP sessions in the active project. Closed workers, missing checkouts and branch mismatches cannot submit progress.
3. After committing changes, sync Coding or Testing to establish the new HEAD before reporting PR Ready. If HEAD differs or is unknown the client omits previous results and sends `evidence: null`. A plain text report remains self-reported. To submit CI results paste only the signed v1 evidence JSON object for the current commit. Forge makes the verification decision.
4. Each registration uses event ID `register` scoped to the issue and session. Progress carries a fresh event ID and the displayed revision. A transport failure retries the identical request once. For STALE reload the worker list. For UNCERTAIN inspect Jira and the session before making any further update. The client never retries as an issue-only write.

### Recover a Jira registration

The worker chat shows local launch and Jira registration separately. If the bridge is unconfigured, open **Bridge Setup**, save the connection and select **Register in Jira**. If a request fails, check the message and choose **Retry registration** on the same chat. A retry reuses the original issue, session ID, event ID, branch and launch commit with the current bridge settings. If the branch changed during launch, restore it first.

Registration state stays in memory for this app run. The retry record contains no bridge credentials. Replaying a confirmed event does not create another worker or reseed its draft. After a commit change, sync Coding or Testing to establish the new HEAD before submitting CI evidence.

## Development

```bash
bun install
bun run typecheck:web
bun run test src/renderer/lib/velageist-jira/
bun run dev
```

## License & Open-Source Attribution

Licensed under the **MIT License** — see [`LICENSE`](LICENSE).

Velageist Desktop Client is transparently built on top of the open-source [`gnoviawan/troupe`](https://github.com/gnoviawan/troupe) multi-agent workspace runtime (MIT License). Internal Rust workspace crates (`troupe-protocol`, `troupe-update`) and upstream attributions are retained for compatibility and license compliance.
