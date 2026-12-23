// What tidy keeps for the session. Change an atom's `shape` tag in hooks/register.tsx when
// one of these changes: it declines what an earlier version stored, which outlives a reload.

// This chat's name and /color, as the clickable name on the prompt's top rule draws them.
export type Label = { name: string; colour: string }

// What the panel shows: Sonnet's read of this chat (what he asked for, what is being built,
// where it stands, what waits on him, what is left) and the names it suggests.
export type Panel = {
  status: 'empty' | 'reading' | 'ready' | 'failed'
  asked: string
  building: string
  where: string
  onYou: string[]
  left: string[]
  // Answers to his own sections' questions, in their order.
  extra: string[]
  options: string[]
  // Claude's replies and the clock when it was read: the same count, recently, reads the same,
  // so it is not asked again.
  turns: number
  readAt: number
  why: string
  // Where it shows now: the side panel, the one-time row above the prompt that opens it in a
  // narrow window, or neither.
  shown: 'none' | 'pane' | 'ask'
  // The questions of his own this read answered (his settings may have changed since).
  ownKey: string
}

// Claude and its helpers right now, read from Claude Code every few seconds while the panel shows.
export type Live = {
  state: 'working' | 'waiting' | 'idle'
  waitingFor: string
  agents: { what: string; state: string; mins: number; doing: string }[]
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    tidy: {
      label: Shaped<Label>
      panel: Shaped<Panel>
      live: Shaped<Live>
      // The ✦ can't be drawn in this chat.
      starless: boolean
    }
  }
  interface PluginComponents {
    // Drawn (the word "yes") only when tidy has a ✦ and a panel here to show messages in.
    tidy: { seat: Record<string, never> }
    // Telepathy's, drawn by it: how many messages wait, and the messages themselves.
    telepathy: { badge: Record<string, never>; messages: { columns: number; isFocused: boolean } }
  }
}
