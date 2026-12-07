import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { rowId } from '@/components/settings/row-id'
import { SettingsCard, SettingsGroup } from '@/components/settings/SettingsGroup'
import { SettingsRow } from '@/components/settings/SettingsRow'
import { Button } from '@/components/ui/button'
import { invoke } from '@/lib/tauri-core'
import { confirm } from '@/lib/tauri-dialog'
import { isTauriContext } from '@/lib/tauri-runtime'
import { hasActiveTerminalSessions } from '@/lib/tauri-safe-update'
import { useChatActivityStore } from '@/stores/chat-activity-store'

/** `rune_handoff_status` (src-tauri/src/rune_handoff). */
interface RuneHandoffStatus {
  available: boolean
  client: 'react' | 'rune'
  installedVersion: string | null
}

/** Whether a chat turn is streaming on this host. Quitting ends it. */
function hasStreamingChats(): boolean {
  return Object.values(useChatActivityStore.getState().sessions).some((record) => record.busy)
}

/** The confirm text, which names what quitting closes, as the updater's does. */
export function runeSwitchPrompt(terminals: boolean, streams: boolean): string {
  const running =
    terminals && streams
      ? ' Your running terminal sessions close and the chats that are working stop.'
      : terminals
        ? ' Your running terminal sessions close.'
        : streams
          ? ' The chats that are working stop.'
          : ''
  return `Velageist downloads Rune if needed, closes, and opens Rune with the same projects and chats.${running} Continue?`
}

/**
 * Settings → About → Experimental, nightly desktop builds only: "Use Rune on
 * this computer" installs the signed Rune desktop app from the nightly release
 * and hands off to it. The choice is this computer's alone; Rune's Settings,
 * About switches back.
 */
export function ExperimentalGroup(): React.JSX.Element | null {
  const [status, setStatus] = useState<RuneHandoffStatus | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!isTauriContext()) return
    let live = true
    // Through a resolved promise: a mocked invoke may return no promise.
    Promise.resolve()
      .then(() => invoke<RuneHandoffStatus>('rune_handoff_status'))
      .then((next) => {
        if (live && next) setStatus(next)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  if (!status?.available) return null

  const switchToRune = async (): Promise<void> => {
    const confirmed = await confirm(
      runeSwitchPrompt(hasActiveTerminalSessions(), hasStreamingChats()),
      {
        title: 'Use Rune on this computer',
        kind: 'warning',
        okLabel: 'Switch to Rune',
        cancelLabel: 'Not now'
      }
    )
    if (!confirmed) return
    setBusy(true)
    try {
      await invoke<string>('rune_handoff_install')
      await invoke('rune_handoff_switch')
    } catch (error) {
      setBusy(false)
      toast.error('Could not switch to Rune', {
        description: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return (
    <SettingsGroup
      title="Experimental"
      description="Early previews. They may change or go away in a later build."
    >
      <SettingsCard>
        <SettingsRow
          id={rowId('use-rune')}
          describes="use-rune"
          label="Use Rune on this computer"
          description={
            status.client === 'rune'
              ? 'This computer is set to open Rune; this window was opened as the classic app. Switch again to open Rune now.'
              : 'Opens the Rune desktop app, the native client in preview, instead of this app on this computer. Rune’s Settings, About switches back.'
          }
        >
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={busy}
            onClick={() => void switchToRune()}
          >
            {busy ? 'Installing Rune…' : 'Use Rune'}
          </Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsGroup>
  )
}
