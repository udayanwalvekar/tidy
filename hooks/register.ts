import type { EngineInterface, Register } from 'claude-code'

// Also, on its own: once Claude has given a chat its 3rd reply, a chat with no name or no
// colour gives itself the missing ones (his call, 6 Dec 2026: not at the start, after a few
// replies, cheaply). It runs Claude Code's own /rename and /color in that chat, no typing.
//
// /tidy: runs at once, even mid-turn (immediate). It starts worker/tidy.py in the
// background, which types /rename and /color into every open chat that lacks a name or a
// colour. What it says goes in toasts, not in the command's output: an output row is shown
// only when the turn ends, and the chat's model reads it (seen 6 Dec 2026).
//
// A chat outside Terminal (Ghostty, iTerm, tmux) can't be typed into safely, so the worker
// leaves its share in a mailbox file; every chat watches that file and sets its own share.
const PYTHONS = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']
const WATCH_MS = 11 * 60 * 1000
const EVERY_MS = 5000

const AFTER_REPLIES = 3
const MAIL_EVERY_MS = 3000

type Status = { started?: number; finished?: number | null; line?: string | null }
type SelfPlan = { rename?: string; color?: string }

async function findPython($: EngineInterface): Promise<string> {
  for (const p of PYTHONS) {
    try {
      await $.fs.stat(p)
      return p
    } catch {
      // not here; try the next
    }
  }
  return ''
}

// This chat already has its name and colour (or never gets them): stop checking.
let settled = false
let checking = false

async function tidySelf($: EngineInterface): Promise<void> {
  if (settled || checking || mailBusy) return
  checking = true
  try {
    if ((await $.session.turns()) < AFTER_REPLIES) return
    const python = await findPython($)
    if (!python) {
      settled = true
      return
    }
    const sid = await $.session.id()
    const r = await $.process.run([python, '-I', `${$.plugin.root}/worker/tidy.py`, '--self', sid], {
      timeoutMs: 15000,
    })
    const plan = JSON.parse(r.stdout.trim() || '{}') as SelfPlan
    if (plan.rename) await $.command.run({ command: 'rename', args: plan.rename })
    if (plan.color) await $.command.run({ command: 'color', args: plan.color })
    settled = true
  } catch {
    // try again after the next reply
  } finally {
    checking = false
  }
}

// Look at the mailbox only when it changes; apply this chat's share once per change.
let mailbox = ''
let mailSeen = 0
// The run waits only for chats that say they watch the mailbox (an empty file in seen/,
// left once per mailbox, busy or not); one opened before this version never says so.
let answered = ''
let answering = false
let mailBusy = false
let watching = false
// A command run mid-turn waits for the turn's end, after the person may have set their own.
let inTurn = false

// Between turns, with no background agent and no question open. The session's own state
// also covers what inTurn misses: a turn already running when the plugin (re)loaded.
async function idle($: EngineInterface): Promise<boolean> {
  if (inTurn) return false
  const status = (await $.session.info()).state?.status
  return status ? status === 'idle' : true
}

// Its own guard: saying so never waits behind a share being applied.
async function answer($: EngineInterface): Promise<void> {
  if (answering) return
  answering = true
  try {
    const { mtimeMs } = await $.fs.stat(mailbox)
    const sid = await $.session.id()
    if (answered === `${sid} ${mtimeMs}`) return
    await $.fs.write(mailbox.replace(/[^/]+$/, `seen/${sid}`), '')
    answered = `${sid} ${mtimeMs}`
  } catch {
    // no mailbox (no run going), or the write failed: said again next tick
  } finally {
    answering = false
  }
}

async function checkMail($: EngineInterface, python: string): Promise<void> {
  if (mailBusy || checking || inTurn) return
  mailBusy = true
  try {
    const { mtimeMs } = await $.fs.stat(mailbox)
    if (mtimeMs === mailSeen || !(await idle($))) return
    const sid = await $.session.id()
    const r = await $.process.run([python, '-I', `${$.plugin.root}/worker/tidy.py`, '--mail', sid], {
      timeoutMs: 15000,
    })
    const share = JSON.parse(r.stdout.trim() || '{}') as SelfPlan
    // Each on its own: a name that fails does not hold back the colour. Anything not set
    // is looked at again next tick, and --mail then gives only what is still missing.
    let all = true
    for (const command of ['rename', 'color'] as const) {
      const args = share[command]
      if (!args) continue
      if (!(await idle($))) {
        all = false
        break
      }
      try {
        await $.command.run({ command, args })
      } catch {
        all = false
      }
    }
    if (all) mailSeen = mtimeMs
  } catch {
    // no mailbox (no run going), or this look failed: the next tick looks again
  } finally {
    mailBusy = false
  }
}

async function watchMail($: EngineInterface): Promise<void> {
  if (watching) return
  watching = true
  const python = await findPython($)
  if (!python) return
  try {
    const r = await $.process.run([python, '-I', `${$.plugin.root}/worker/tidy.py`, '--where'], {
      timeoutMs: 15000,
    })
    mailbox = r.stdout.trim()
  } catch {
    return
  }
  if (mailbox)
    $.clock.every(MAIL_EVERY_MS, () => {
      void answer($)
      void checkMail($, python)
    })
}

export const register: Register = on => {
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) inTurn = true
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) inTurn = false
    const done = await next(e)
    if (!e.agentId && !settled) $.clock.after(1000, () => void tidySelf($))
    return done
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tidy',
      description: 'Name and colour your open chats in the background (keeps names and colours already set)',
      immediate: true,
      isTerminalOnly: true,
    })
    if (e.isInteractive) $.clock.after(1000, () => void watchMail($)) // not in -p or SDK runs
    return next(e)
  })

  on('command.run', { command: 'tidy' }, async $ => {
    const python = await findPython($)
    if (!python) {
      $.ui.toast('Tidy needs python3 (Homebrew or the Xcode command line tools).', { timeoutMs: 8000 })
      return {}
    }

    let first = ''
    let statusPath = ''
    try {
      const r = await $.process.run([python, '-I', `${$.plugin.root}/worker/tidy.py`, '--detach'], {
        timeoutMs: 20000,
      })
      const lines = r.stdout.trim().split('\n')
      first = (lines[0] ?? '').trim()
      statusPath = (lines.find(l => l.startsWith('status=')) ?? '').slice('status='.length)
      if (!first) first = `Tidy could not start (exit ${r.exitCode}). ${r.stderr.trim().split('\n').pop() ?? ''}`
    } catch (err) {
      first = `Tidy could not start: ${String(err).slice(0, 200)}`
    }
    $.ui.toast(first, { timeoutMs: 8000 })

    // Watch for the background run's last line and show it once.
    if (statusPath && first.includes('in the background')) {
      const until = Date.now() + WATCH_MS
      let startedAt = 0
      const look = (): void => {
        $.clock.after(EVERY_MS, () => {
          void (async () => {
            let s: Status = {}
            try {
              s = JSON.parse(await $.fs.read(statusPath)) as Status
            } catch {
              s = {}
            }
            if (!startedAt && s.started) startedAt = s.started
            if (s.finished && s.started === startedAt) {
              if (s.line) $.ui.toast(s.line, { timeoutMs: 12000 })
              return
            }
            if (Date.now() < until) look()
          })()
        })
      }
      look()
    }

    return {}
  })
}
