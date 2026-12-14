import { Button } from '@/components/ui/button'
import { useJiraBridgeStore, type WorkerRegistration } from '@/stores/jira-bridge-store'

export function JiraRegistrationNotice({
  sessionId
}: {
  sessionId: string
}): React.JSX.Element | null {
  const entry = useJiraBridgeStore((s) => s.registrations[sessionId])
  const configured = useJiraBridgeStore((s) =>
    Boolean(s.config.bridgeUrl.trim() && s.config.bridgeToken.trim())
  )
  if (!entry) return null
  return (
    <RegistrationStatus
      entry={entry}
      configured={configured}
      retry={() => void useJiraBridgeStore.getState().retryRegistration(sessionId)}
      setup={() => useJiraBridgeStore.getState().openSetup()}
    />
  )
}

export function RegistrationStatus({
  entry,
  configured,
  retry,
  setup
}: {
  entry: WorkerRegistration
  configured: boolean
  retry: () => void
  setup: () => void
}): React.JSX.Element {
  const { status, payload, message } = entry
  const pending = status === 'pending'
  const synced = configured && status === 'synced'
  const label = !configured
    ? 'Jira not configured'
    : pending
      ? 'Registering with Jira…'
      : synced
        ? 'Registered in Jira'
        : status === 'failed'
          ? 'Jira registration failed'
          : 'Ready to register'
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/30 px-3 py-1.5 text-xs text-foreground">
      <div className="min-w-0 grow basis-60 break-words" role="status" aria-live="polite">
        <span className="font-medium">{payload.issueKey} · Local worker started</span>
        <span className="ml-2 text-muted-foreground">{label}</span>
        {configured && message && <p className="mt-1 text-muted-foreground">{message}</p>}
      </div>
      {!synced && !pending && (
        <div className="flex items-center gap-1">
          <Button size="xs" variant="ghost" onClick={setup}>
            Bridge Setup
          </Button>
          {configured && (
            <Button size="xs" variant="secondary" onClick={retry}>
              {status === 'failed' ? 'Retry registration' : 'Register in Jira'}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
