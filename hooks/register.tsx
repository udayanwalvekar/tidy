import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, RenderElement } from 'claude-code'

import type { Label, Live, Panel } from '../types'
import { CHAT_COLOURS, SCHEMA, SYSTEM, badgeOf, chipPlace, inputIn, namerPrompt, ownSections, panelSections, parseReading, textOf, uniqueName } from './namer'
import type { Context, Reading, Section } from './namer'

// Also, on its own: once Claude has given a chat its 2nd reply, a chat with no name or no
// colour gives itself the missing ones (his call: after a few replies, 6 Dec 2026; 2 not 3, 8 Dec
// 2026). It runs Claude Code's own /rename and /color in that chat, no typing.
//
// Names come from Sonnet, which reads the chat (his first messages, the latest ones) and says
// what it is making or doing in 1 to 7 words (his call, 8 Dec 2026: "get the chats to be sent
// to Sonnet ... it should tell what they are building"). Without an answer, a short form of
// Claude's own title, as before.
//
// /tidy: runs at once, even mid-turn (immediate). It names the chats that have no name with
// Sonnet, then starts worker/tidy.py in the background, which types /rename and /color into
// every open chat that lacks a name or a colour. What it says goes in toasts, not in the
// command's output: an output row is shown only when the turn ends, and the chat's model reads
// it (seen 6 Dec 2026).
//
// A chat outside Terminal (Ghostty, iTerm, tmux) can't be typed into safely, so the worker
// leaves its share in a mailbox file; every chat watches that file and sets its own share.
//
// The panel: a click on the chat's name on the prompt's top rule (no command: his call, 8 Dec 2026) opens a pane beside
// the chat with what this chat is building and names that fit it; a press renames.
//
// Telepathy (messages between teammates' agents, github.com/udayanwalvekar/telepathy), when it is
// here too, has no place of its own on the screen: its count stands on the ✦ and its messages come
// first in the panel. Each draws its own part inside the other's hook, live ($.ui.render), so
// neither keeps a copy of the other's state and either can come or go. tidy says it has room by
// answering `tidy.seat`; without that answer Telepathy shows its cards above the prompt.
const PYTHONS = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']
const WATCH_MS = 11 * 60 * 1000
const EVERY_MS = 5000

const AFTER_REPLIES = 2
const MAIL_EVERY_MS = 3000
const LABEL_EVERY_MS = 4000

const NAMER = 'sonnet'
const PANE = 'tidy-name'

type Status = { started?: number; finished?: number | null; line?: string | null }
type SelfPlan = { rename?: string; color?: string }
const EMPTY_PANEL: Panel = {
  status: 'empty', asked: '', building: '', where: '', onYou: [], left: [], extra: [], options: [],
  turns: -1, readAt: 0, why: '', shown: 'none', ownKey: '',
}
// A read older than this is read again on open, even with no new reply: helpers move on mid-reply.
const STALE_MS = 3 * 60 * 1000
const LIVE_EVERY_MS = 4000

function readOf(got: Reading): Pick<Panel, 'status' | 'asked' | 'building' | 'where' | 'onYou' | 'left' | 'extra' | 'why'> {
  return { status: 'ready', asked: got.asked, building: got.building, where: got.status, onYou: got.onYou, left: got.left, extra: got.extra, why: '' }
}

// His panel, from his plugin options (the config menu): which sections, in what order, and
// questions of his own. Set when the module loads; a change there reloads it.
let sections: Section[] = panelSections('')
let own: { title: string; question: string }[] = []
// Which questions a read answered: answers show only under the questions they were asked for.
const ownKey = (): string => own.map(o => o.question).join('\u0000')

async function now($: EngineInterface): Promise<number> {
  return Number(await $.clock.now())
}

// Change a tag when that atom's type changes (see types/index.d.ts).
const label = atom({ plugin: 'tidy', key: 'label' } as const, { name: '', colour: '' } as Label, {
  shape: 'label-1',
})
const panel = atom(
  { plugin: 'tidy', key: 'panel' } as const,
  EMPTY_PANEL,
  { shape: 'panel-5' },
)
const live = atom(
  { plugin: 'tidy', key: 'live' } as const,
  { state: 'idle', waitingFor: '', agents: [], at: 0 } as Live,
  { shape: 'live-2' },
)

// No ✦ in this chat (a screen reader is on, say): there is nowhere for another plugin's count to
// stand. Set only once it has had time to show, never while the chat opens: what is written then is
// lost when Claude Code starts the session, and a drawing already under way keeps its old answer.
const starless = atom({ plugin: 'tidy', key: 'starless' } as const, false)
const STAR_MS = 6000
let starSeen = false
let starAwaited = false
async function awaitStar($: EngineInterface): Promise<void> {
  if (starSeen || starAwaited) return
  starAwaited = true
  await $.clock.sleep(STAR_MS)
  if (!starSeen) await update($, starless, () => true)
}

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

async function worker($: EngineInterface, args: string[], timeoutMs = 15000): Promise<string> {
  const python = await findPython($)
  if (!python) return ''
  const r = await $.process.run([python, '-I', `${$.plugin.root}/worker/tidy.py`, ...args], { timeoutMs })
  return r.exitCode === 0 ? r.stdout.trim() : '' // a failed run must never read as "no name yet"
}

// Bumped when /clear, /resume, /branch, /rewind or a plan's clear context swaps the conversation: work started for the old one
// (a Sonnet read, a rename) checks it before landing, and is dropped if it moved.
let gen = 0

// ---------- the namer ----------

async function readChat($: EngineInterface, c: Context, taken: readonly string[]): Promise<Reading | null> {
  if (!c.first?.length && !c.recent?.length && !c.title) return null
  const r = await $.model.complete({
    model: NAMER,
    system: SYSTEM,
    prompt: namerPrompt(c, taken),
    maxTokens: 700,
    effort: 'low',
    schema: SCHEMA,
    timeoutMs: 45000,
  })
  return r.isAnswered ? parseReading(r.text) : null
}

// Run Claude Code's own /rename or /color in this chat, then read back what the chat now has:
// a command a mod runs is not heard by the command.run hooks below (only typed ones are), it
// waits for the reply under way to end, and Claude Code refuses a name another chat has.
async function apply($: EngineInterface, command: 'rename' | 'color', args: string): Promise<void> {
  await $.command.run({ command, args })
  await loadLabel($)
}

// ---------- this chat names itself ----------

// This chat already has its name and colour (or never gets them): stop checking.
let settled = false
let checking = false
// Sonnet's read of this chat, kept for a retry when the chat got busy before it could be used.
let pendingSelf: { sid: string; got: Reading | null; fallback: string; turns: number } | null = null

async function tidySelf($: EngineInterface): Promise<void> {
  if (settled || checking || mailBusy) return
  checking = true
  const g = gen
  try {
    const turns = await $.session.turns()
    if (turns < AFTER_REPLIES) return
    const sid = await $.session.id()
    const out = await worker($, ['--self', sid])
    if (!out) {
      if (!(await findPython($))) settled = true
      return
    }
    const plan = JSON.parse(out) as SelfPlan
    // Still this conversation, between replies, and what the chat has now, read from disk last
    // with nothing slow after it. A failed read gives up for now (try after the next reply).
    const still = async (): Promise<{ name: string; colour: string } | null> => {
      const disk = JSON.parse((await worker($, ['--label', sid])) || 'null') as { name?: unknown; colour?: unknown; stale?: unknown } | null
      if (!disk || typeof disk.name !== 'string' || typeof disk.colour !== 'string') return null
      if (g !== gen || (await $.session.id()) !== sid || !(await idle($))) return null
      // A name /clear carried over from one tidy chose counts as none: the new conversation gets its own.
      return { name: disk.stale === true ? '' : disk.name, colour: disk.colour }
    }
    let named = !('rename' in plan)
    if (!named) {
      // Sonnet's name if it answers (kept for a retry), else the short form of Claude's title
      // the worker gave now; neither yet (no title, no answer): try again after the next reply.
      if (pendingSelf?.sid !== sid) {
        const ctx = JSON.parse((await worker($, ['--context', sid])) || '{}') as Context
        ctx.questions = own.map(o => o.question)
        const got = await readChat($, ctx, ctx.taken ?? []).catch(() => null)
        if (got) pendingSelf = { sid, got: { ...got, others: fits(got.others, ctx.taken ?? []) }, fallback: '', turns }
      }
      const got = pendingSelf?.sid === sid ? pendingSelf.got : null
      // The slow look at the other chats' names comes first, then the last check, then the rename.
      const taken = (JSON.parse((await worker($, ['--context', sid])) || '{}') as Context).taken ?? []
      const name = (got && uniqueName(got.name, taken)) || plan.rename || ''
      const now0 = await still()
      if (!now0) return
      if (now0.name) named = true // he (or something else) named it meanwhile: his stands
      else if (name) {
        await apply($, 'rename', name)
        named = (await read($, label)).name === name // Claude Code refuses a name another chat took
        if (named) await worker($, ['--gave', sid, name]) // tidy chose it: after /clear it is replaced
        // Its read fills the panel only if it is of this reply; an older one is read afresh on open.
        if (named && got && pendingSelf?.turns === turns) {
          const at = await now($)
          const options = fits(got.others, [...taken, name])
          await update($, panel, (p): Panel => ({ ...p, ...readOf(got), options, turns, readAt: at, ownKey: ownKey() }))
        }
      }
    }
    // The colour on its own: never held back by the name, never skipped because Claude was busy.
    let coloured = !plan.color
    if (!coloured) {
      const now1 = await still()
      if (!now1) return
      if (now1.colour) coloured = true
      else {
        await apply($, 'color', plan.color as string)
        coloured = !!(await read($, label)).colour
      }
    }
    if (named && coloured && g === gen) {
      settled = true
      pendingSelf = null
    }
  } catch {
    // try again after the next reply
  } finally {
    checking = false
  }
}

// Names that another open chat already has are no use: Claude Code refuses them.
function fits(names: readonly string[], taken: readonly string[]): string[] {
  const low = new Set(taken.map(t => t.toLowerCase()))
  return names.filter(n => !low.has(n.toLowerCase()))
}

// ---------- the mailbox (chats outside Terminal) ----------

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
        await apply($, command, args)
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

// ---------- the clickable name and the panel ----------

// The name file Claude Code keeps beside the transcript: read on a timer, as a name can come
// from elsewhere too (agent view, another tool). Colour comes from /color, heard below.
let nameFile = ''
let nameSeen = -1

async function loadLabel($: EngineInterface): Promise<void> {
  try {
    const sid = await $.session.id()
    const out = await worker($, ['--label', sid])
    if (!out || (await $.session.id()) !== sid) return // a failed look keeps what it had
    const got = JSON.parse(out) as { name?: string; colour?: string }
    await update($, label, () => ({ name: got.name ?? '', colour: got.colour ?? '' }))
    const { transcriptPath } = await $.session.info()
    if (transcriptPath) nameFile = transcriptPath.replace(/\.jsonl$/, '/custom-title.json')
  } catch {
    // no python or no transcript yet: the name shows unclickable until /rename or /color
  }
}

async function watchName($: EngineInterface): Promise<void> {
  if (!nameFile) return
  try {
    const { mtimeMs } = await $.fs.stat(nameFile)
    if (mtimeMs === nameSeen) return
    const name = (JSON.parse(await $.fs.read(nameFile)) as { customTitle?: string }).customTitle ?? ''
    nameSeen = mtimeMs // only after a good read: a half-written file is read again next time
    if (name) await update($, label, l => (l.name === name ? l : { ...l, name }))
  } catch {
    // no name file yet
  }
}

// Where Claude and its helpers are this minute, straight from Claude Code (no model call).
const AGENT_ON = new Set(['pending', 'running', 'waiting'])

async function refreshLive($: EngineInterface): Promise<void> {
  try {
    const st = (await $.session.info()).state
    const at = await now($)
    const agents = (await $.agent.list())
      .filter(a => AGENT_ON.has(a.status) && !a.parentId)
      .map(a => ({
        what: (a.description || a.name || a.type).slice(0, 60),
        state: a.status,
        mins: Math.max(0, Math.round((at - a.startTime) / 60000)),
        doing: ((a.label || '').split('\n')[0] ?? '').trim().slice(0, 90),
      }))
    // Claude Code before 2.1.333 (the stable release in Dec 2026) gives no state: tidy's own turn
    // tracking says working or not; waiting on you is not known there.
    const status = st?.status ?? (inTurn ? 'busy' : 'idle')
    const state: Live['state'] = status === 'busy' ? 'working' : status === 'waiting' ? 'waiting' : 'idle'
    await update($, live, (): Live => ({ state, waitingFor: st?.waitingFor ?? '', agents, at }))
  } catch {
    // keep the last reading
  }
}

const NOTHING_YET = 'Nothing to say about this chat yet: send it a message first.'
let reading = false
let askSeq = 0
const ASK_MS = 20000

// A click on ✦ opens the side panel, always (his call, 8 Dec 2026). Claude Code seats a panel a
// mod opens by itself (a click on a drawing is not a press it counts as the person's) in a
// window under 144 columns only once the person has opened that panel themselves, from a press,
// and not closed it with Claude Code's own ✕ since. So the first time in a narrow window a one-row
// band offers that press ("Open the side panel"); after it, every ✦ opens the panel at once, in
// this chat and the next ones. A second ✦ closes it (as the mod, which keeps that). The panel
// leaves the keyboard in the prompt.
async function openPanel($: EngineInterface): Promise<void> {
  const { shown } = await read($, panel)
  const paneOpen = shown === 'pane' && (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)
  if (paneOpen || shown === 'ask') return closePanel($)
  if (!paneOpen) {
    const placed = await $.ui.open({ id: PANE, title: 'This chat' })
    if (!placed.isPlaced) {
      await $.ui.close({ id: PANE }).catch(() => undefined) // never later, by surprise
      await update($, panel, (p): Panel => ({ ...p, shown: 'ask' }))
      // Never left standing: if the row can't show (no room above a tall prompt), it goes away.
      const asked = ++askSeq
      $.clock.after(ASK_MS, () => {
        if (asked === askSeq) void update($, panel, (p): Panel => (p.shown === 'ask' ? { ...p, shown: 'none' } : p)).catch(() => undefined)
      })
      return
    }
    await update($, panel, (p): Panel => ({ ...p, shown: 'pane' }))
  }
  await readThisChat($)
}

// The band's button: a press, so Claude Code seats the panel at any width, and from then on a ✦.
async function openAsked($: EngineInterface): Promise<void> {
  const placed = await $.ui.open({ id: PANE, title: 'This chat' })
  if (!placed.isPlaced) await $.ui.close({ id: PANE }).catch(() => undefined)
  await update($, panel, (p): Panel => ({ ...p, shown: placed.isPlaced ? 'pane' : 'none' }))
  if (placed.isPlaced) await readThisChat($)
}

async function readThisChat($: EngineInterface): Promise<void> {
  const g = gen
  await refreshLive($)
  const turns = await $.session.turns()
  const was = await read($, panel)
  const fresh = was.status === 'ready' && was.turns === turns && was.ownKey === ownKey() && (await now($)) - was.readAt < STALE_MS
  if (reading || fresh) return
  reading = true
  try {
    await update($, panel, (p): Panel => ({ ...p, status: 'reading' }))
    const sid = await $.session.id()
    const ctx = JSON.parse((await worker($, ['--context', sid])) || '{}') as Context
    ctx.agents = (await read($, live)).agents.map(a => `${a.what}: ${a.state}, ${a.mins} min${a.doing ? `, ${a.doing}` : ''}`)
    ctx.questions = own.map(o => o.question)
    const empty = !ctx.first?.length && !ctx.recent?.length && !ctx.title
    const got = empty ? null : await readChat($, ctx, ctx.taken ?? [])
    if (g !== gen) return // the conversation was swapped meanwhile: this read is for the old one
    if (!got) {
      const why = empty ? NOTHING_YET : 'Sonnet did not answer.'
      await update($, panel, (p): Panel => ({ ...p, status: 'failed', why }))
      return
    }
    const options = fits([got.name, ...got.others], [...(ctx.taken ?? []), ctx.name ?? ''])
    const at = await now($)
    await update($, panel, (p): Panel => ({ ...p, ...readOf(got), options, turns, readAt: at, ownKey: ownKey() }))
  } catch (err) {
    if (g === gen)
      await update($, panel, (p): Panel => ({ ...p, status: 'failed', why: `Could not read this chat: ${String(err).slice(0, 120)}` }))
  } finally {
    reading = false
  }
}

// A rename asked mid-reply waits for the reply to end (Claude Code's rule for a mod's command):
// say so, rather than seem to do nothing. Then say what the chat really took.
async function renameTo($: EngineInterface, name: string): Promise<void> {
  const before = (await read($, label)).name
  await closePanel($)
  if (!(await idle($))) $.ui.toast(`Renaming to ${name} when Claude finishes this reply.`, { timeoutMs: 6000 })
  await apply($, 'rename', name)
  if ((await read($, label)).name !== name) {
    $.ui.toast(`Claude Code kept the old name: another open chat may be called ${name}.`, { timeoutMs: 8000 })
    return
  }
  await update($, panel, p => ({ ...p, options: [before, ...p.options.filter(o => o !== name)].filter(Boolean) }))
  $.ui.toast(`Renamed to ${name}`, { timeoutMs: 4000 })
}

async function closePanel($: EngineInterface): Promise<void> {
  const { shown } = await read($, panel)
  await update($, panel, (p): Panel => ({ ...p, shown: 'none' }))
  if (shown === 'pane') await $.ui.close({ id: PANE }).catch(() => undefined)
}

type Els = ReturnType<EngineInterface['ui']['resolve']>

// ---------- Telepathy's part of the panel ----------

// Its count, for the ✦; '' when it isn't here or nothing waits. Only from inside a drawing.
async function waiting($: EngineInterface): Promise<string> {
  if (!sections.includes('messages')) return ''
  return badgeOf(await $.ui.render({ plugin: 'telepathy', component: 'badge', props: {} }).catch(() => null))
}

// Its messages, laid out for this width; null when there is nothing to show.
async function messages($: EngineInterface, columns: number, isFocused: boolean): Promise<RenderElement | null> {
  if (!sections.includes('messages')) return null
  const tree = await $.ui.render({ plugin: 'telepathy', component: 'messages', props: { columns, isFocused } }).catch(() => null)
  box = inputIn(tree)
  return tree && textOf(tree) ? tree : null
}

// The box to type in that is on the panel now, if any. Only the plugin that opened a panel may give
// it the keyboard, so after a press that brought a new box up tidy does: typing would otherwise land
// in Claude's prompt, and Enter would send it to Claude. Claude Code says no while the prompt holds
// text of his; the box is told it has no keys then (`isFocused`), and says what to press.
let box = ''
async function giveKeys($: EngineInterface, before: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    if (box && box !== before) {
      await $.ui.open({ id: PANE, title: 'This chat', focus: true }).catch(() => undefined)
      return
    }
    await $.clock.sleep(50) // the press's own work, then the redraw
  }
}

// The house look (ccd's /usage): sky = working, amber = waits on him, teal = done, violet =
// something to press; the chat's own colour for its title. Section heads are solid bars across
// the panel, like a GUI's section headers ("proper GUI inside TUI", his words, 8 Dec 2026).
const SKY = '#38bdf8'
const AMBER = '#fbbf24'
const TEAL = '#2dd4bf'
const VIOLET = '#a78bfa'
const HEAD_BG = '#2b2e3f'
const HEAD_FG = '#e2e8f0'
// The panel's own even surface: Claude Code otherwise paints grey behind each run of text in a
// side panel, which reads as patchy.
const SURFACE = '#1f2029'

function ago(ms: number): string {
  const m = Math.round(ms / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}

// The side panel: the chat's name, then the sections he chose, in his order (by default the
// messages Telepathy has for him, what he asked for, what is being built, where it stands with Claude and each helper live, what waits on
// him, what is next, names to rename it to), then sections of his own.
function body(els: Els, $: EngineInterface, l: Label, p: Panel, now: Live, columns: number, from: { tree: RenderElement | null; count: string }) {
  const { Box, Text, Button } = els
  const chat = CHAT_COLOURS.includes(l.colour) ? `${l.colour}_FOR_SUBAGENTS_ONLY` : 'claude'
  const reading = p.status === 'reading' || (p.status === 'empty' && !p.asked)
  const w = Math.max(16, columns - 4)
  const bar = (t: string, amber = false) => (
    <Text bold backgroundColor={amber ? AMBER : HEAD_BG} color={amber ? '#111111' : HEAD_FG}>
      {` ${t}`.padEnd(w).slice(0, w)}
    </Text>
  )
  const block = (key: string, title: string, children: RenderChildren, amber = false) => (
    <Box key={key} flexDirection="column" marginTop={1}>
      {bar(title, amber)}
      <Box flexDirection="column" paddingLeft={1}>
        {children}
      </Box>
    </Box>
  )
  const quiet = (t: string) => <Text dimColor>{t}</Text>

  const claudeRow =
    now.state === 'working' ? (
      <Text color={SKY}>◐ Claude is working</Text>
    ) : now.state === 'waiting' ? (
      <Text>
        <Text color={AMBER}>● Claude is waiting on you</Text>
        {now.waitingFor ? <Text dimColor>{` · ${now.waitingFor}`}</Text> : null}
      </Text>
    ) : (
      <Text color={TEAL}>✓ Claude is done · your turn</Text>
    )

  const mail = from.tree ? block('messages', `Messages${from.count ? ` · ${from.count}` : ''}`, from.tree, from.count !== '') : null
  const one = (s: Section): RenderChildren => {
    if (s === 'messages') return mail
    if (s === 'asked') return p.asked ? block(s, 'Asked', <Text>{p.asked}</Text>) : null
    if (s === 'building') return p.building ? block(s, 'Building', <Text>{p.building}</Text>) : null
    if (s === 'now')
      return block(
        s,
        'Now',
        <Box flexDirection="column">
          {claudeRow}
          {now.agents.map((a, i) => (
            <Text key={`agent${i}`} wrap="truncate-end">
              {a.state === 'waiting' ? <Text color={AMBER}>● </Text> : a.state === 'pending' ? <Text dimColor>○ </Text> : <Text color={SKY}>◐ </Text>}
              {a.what}
              <Text dimColor>{` · ${a.mins}m${a.doing ? ` · ${a.doing}` : ''}`}</Text>
            </Text>
          ))}
          {p.where ? <Text>{p.where}</Text> : null}
        </Box>,
      )
    if (s === 'on_you')
      return block(
        s,
        'On you',
        p.onYou.length
          ? p.onYou.map((t, i) => (
              <Text key={`you${i}`}>
                <Text color={AMBER}>→ </Text>
                {t}
              </Text>
            ))
          : quiet('Nothing right now.'),
        p.onYou.length > 0,
      )
    if (s === 'next')
      return block(
        s,
        'Next',
        p.left.length
          ? p.left.map((t, i) => (
              <Text key={`next${i}`}>
                <Text dimColor>○ </Text>
                {t}
              </Text>
            ))
          : quiet('Nothing left.'),
      )
    if (s === 'rename') {
      if (!p.options.length) return null
      return block(
        s,
        'Rename to',
        p.options.slice(0, 3).map((o, i) => (
          <Button key={`opt${i}`} plain label={o} onPress={() => renameTo($, o)}>
            <Text color={VIOLET}>› </Text>
            {o}
          </Button>
        )),
      )
    }
    return null
  }
  const answered = p.ownKey === ownKey()
  const mine = own.map((o, i) =>
    block(`own${i}`, o.title, answered && p.extra[i] ? <Text>{p.extra[i]}</Text> : quiet('No answer yet.')),
  )

  return (
    <Box flexDirection="column" paddingX={2} paddingY={1} backgroundColor={SURFACE} flexGrow={1}>
      <Box flexDirection="row" justifyContent="space-between" gap={2}>
        <Text bold color={l.name ? chat : undefined} wrap="truncate-end">{`● ${l.name || 'No name yet'}`}</Text>
        {quiet(reading ? 'reading…' : p.readAt ? ago(now.at - p.readAt) : '')}
      </Box>
      {reading || p.status === 'failed' ? mail : null}
      {reading ? (
        <Box marginTop={1}>
          <Text color={SKY}>◐ Sonnet is reading this chat…</Text>
        </Box>
      ) : p.status === 'failed' ? (
        <Box marginTop={1} flexDirection="row" gap={2}>
          {quiet(p.why)}
          {p.why === NOTHING_YET ? null : <Button key="retry" variant="primary" label="Retry" onPress={() => readThisChat($)} />}
        </Box>
      ) : (
        [...sections.map(one), ...mine]
      )}
      <Box marginTop={1}>
        {quiet(`${!reading && p.status === 'ready' && sections.includes('rename') && p.options.length ? 'Click a name to rename · ' : ''}✦ closes`)}
      </Box>
    </Box>
  )
}

// The one-time row above the prompt in a narrow window: the press Claude Code needs to seat the
// side panel there, and after which every ✦ opens it straight away.
function askRow(els: Els, $: EngineInterface, l: Label, columns: number) {
  const { Box, Text, Button } = els
  // From 110 columns one press is enough for good; narrower, Claude Code never docks a panel
  // beside the chat (it opens above the prompt), and asks for the press each time.
  const once = columns >= 110
  const chat = CHAT_COLOURS.includes(l.colour) ? `${l.colour}_FOR_SUBAGENTS_ONLY` : 'claude'
  return (
    <Box flexDirection="row" gap={2} paddingX={1}>
      <Text color={chat}>✦</Text>
      <Button key="side" variant="primary" label={once ? 'Open the side panel' : 'Open the panel'} onPress={() => openAsked($)} />
      <Text dimColor>{once ? 'once: after this, ✦ opens it straight away' : 'this window is too narrow for a side panel'}</Text>
      <Button key="later" plain label="✕" onPress={() => closePanel($)} />
    </Box>
  )
}

// ---------- hooks ----------

// What is above the prompt was folded away when last drawn.
let folded = false
// The rows it takes now, whichever plugin's they are: its height, or the most it may have (a taller
// one scrolls inside them), which shrinks as he types more lines. Claude Code places a floating drawing from the top of them, so without this a card lifts
// the ✦ off the prompt's line and out of sight.
let above = 0
let tall = 0
let tallest = Infinity
const LOADED = performance.now() // tells a measure of an earlier load of this module from a new one
function setAbove($: EngineInterface, rows: number) {
  tall = rows
  const on = Math.min(tall, tallest)
  if (on === above) return
  above = on
  $.ui.invalidate('ui.render')
}

// The conversation under this chat changed (/clear, /resume, /branch, /rewind): forget the old one's name and panel.
async function startAfresh($: EngineInterface): Promise<void> {
  try {
    const { shown } = await read($, panel)
    if (shown === 'pane') await $.ui.close({ id: PANE }).catch(() => undefined)
    await update($, panel, (): Panel => EMPTY_PANEL)
    gen++
    reading = false
    settled = false
    pendingSelf = null
    nameFile = ''
    nameSeen = -1
    await loadLabel($)
  } catch {
    // the next rename sets it right
  }
  chatSid = await $.session.id().catch(() => chatSid)
}

// The session id this chat last had. A swap nobody typed (a plan's "clear context", another
// mod's load) gives the chat a new id: the name check every few seconds notices and starts afresh.
let chatSid = ''

async function watchSwap($: EngineInterface): Promise<void> {
  const sid = await $.session.id().catch(() => '')
  if (!sid) return
  if (chatSid && sid !== chatSid) await startAfresh($)
  chatSid = sid
}

export const register: Register = (on, options) => {
  sections = panelSections(options?.panel_sections)
  own = ownSections(options?.own_sections)

  on('turn.start', async ($, e, next) => {
    if (!e.agentId) inTurn = true
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) inTurn = false
    const done = await next(e)
    // A turn cut short or failed gave no reply: it does not count toward naming.
    if (!e.agentId && !settled && !e.isAborted) $.clock.after(1000, () => void tidySelf($))
    return done
  })

  on('session.start', async ($, e, next) => {
    // A name Claude Code refuses (one of its own) must not take the rest of session.start down.
    await $.command
      .register({
        name: 'tidy',
        description: 'Name and colour your open chats in the background (keeps names and colours already set)',
        immediate: true,
        isTerminalOnly: true,
      })
      .catch(() => undefined)
    if (e.isInteractive) {
      $.clock.after(1000, () => void watchMail($)) // not in -p or SDK runs
      $.clock.after(500, () => void loadLabel($))
      $.clock.every(LABEL_EVERY_MS, () => void watchSwap($).then(() => watchName($)))
      $.clock.every(LIVE_EVERY_MS, () => {
        void read($, panel).then(p => (p.shown === 'pane' ? refreshLive($) : undefined)).catch(() => undefined)
      })
    }
    return next(e)
  })

  // /clear, /resume, /branch or /rewind swap the conversation under the same process, and
  // session.start does not run again: start this chat's name, panel and self-naming afresh.
  // Heard as the command typed, not as session.load: that event arrived in Claude Code 2.1.333,
  // and a hook on an event a build lacks stops the whole module loading there (2.1.332 is the
  // stable release in Dec 2026). A session.* glob was tried: it also hears every $.session call
  // and prints "hook was skipped" lines in the chat on 2.1.332. Swaps nobody types (a plan's
  // clear context) change the session id, which watchSwap notices within a few seconds. An
  // Esc Esc rewind keeps the id, so only a typed /rewind starts the panel afresh.
  on('command.run', { command: ['clear', 'reset', 'new', 'resume', 'branch', 'rewind'] }, async ($, e, next) => {
    const done = await next(e)
    await startAfresh($)
    return done
  }).catch(($, e, next) => next(e)) // tidy failing never stops or changes the person's /clear

  // Closed with Claude Code's own ✕ (or by anything but us): the next ✦ opens it again.
  // Closed with Claude Code's own ✕: tidy closes it itself instead. Claude Code counts a panel
  // a person closed by hand as never opened by them, and then wants a press again before a ✦
  // may open it in a window under 144 columns; a close by the mod keeps that.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin?.kind === 'person') {
      // Whatever tidy thought was open: it is closed now, and by tidy.
      await update($, panel, (p): Panel => ({ ...p, shown: 'none' })).catch(() => undefined)
      $.clock.after(0, () => void $.ui.close({ id: PANE }).catch(() => undefined))
      return { value: undefined } // answered here: Claude Code's own close doesn't run
    }
    const done = await next(e)
    if (e.id === PANE) await update($, panel, (p): Panel => (p.shown === 'pane' ? { ...p, shown: 'none' } : p)).catch(() => undefined)
    return done
  })

  // Hear this chat's own /rename and /color, typed or run, so the clickable name keeps up.
  on('command.run', { command: 'rename' }, async ($, e, next) => {
    const done = await next(e)
    await loadLabel($) // what the chat really took: Claude Code refuses a name another chat has
    return done
  })
  on('command.run', { command: 'color' }, async ($, e, next) => {
    const done = await next(e)
    await loadLabel($)
    return done
  })

  on('ui.message', async ($, e, next) => {
    const data = e.data as { open?: boolean; rows?: number } | null
    if (e.module.endsWith('chip.tsx') && data?.open) void openPanel($).catch(() => undefined)
    if (e.module.endsWith('tall.tsx') && data?.rows) setAbove($, data.rows)
    return next(e)
  })

  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    // The terminal alone: its prompt's top rule is where the name is drawn.
    if (e.surface !== 'terminal') return next(e)
    const l = await read($, label)
    starSeen = true
    if (await read($, starless)) $.clock.after(0, () => void update($, starless, () => false).catch(() => undefined))
    // There from the chat's first second, named or not (grey until it has a colour): never hidden
    // and never moved, whatever card stands above the prompt: it is the only way in.
    const shown = (await read($, panel)).shown
    const { right, ...chip } = chipPlace(l.name, e.props.floatColumns, shown === 'none' ? 'open' : 'close', await waiting($))
    const bg = CHAT_COLOURS.includes(l.colour) ? `${l.colour}_FOR_SUBAGENTS_ONLY` : 'inactive'
    const { Box, Client } = $.ui.resolve(e)
    return (
      <Box width={0}>
        <Box position="absolute" anchor="above" bottom={-2 - above} right={right}>
          <Client key="chip" module="./chip.tsx" props={{ ...chip, bg, badge: AMBER }} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) =>
    body($.ui.resolve(e), $, await read($, label), await read($, panel), await read($, live), e.props.bodyColumns, {
      // Inside the panel's own padding and a section's indent.
      tree: await messages($, Math.max(16, e.props.bodyColumns - 5), e.props.isFocused),
      count: await waiting($),
    }),
  )

  // Telepathy asks, from inside its own drawing: is there a ✦ here, and a panel that shows messages?
  on('ui.render', { plugin: 'tidy', component: 'seat' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || !sections.includes('messages') || e.viewport?.isFullscreen === false) return next(e)
    $.clock.after(0, () => void awaitStar($).catch(() => undefined))
    if (await read($, starless)) return next(e)
    const { Text } = $.ui.resolve(e)
    return <Text>yes</Text>
  })

  // One of its buttons, in tidy's panel: if that brought up a box to type in, the panel takes the keys.
  on('ui.press', { plugin: 'telepathy', component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const before = box
    const done = await next(e)
    $.clock.after(0, () => void giveKeys($, before))
    return done
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // Folding what is above the prompt (its [-], or ctrl+x ctrl+a) takes the ✦ with it: Claude Code
    // draws nothing beside the prompt while it is folded. A mod can't undo that, so say how to.
    if (e.surface === 'terminal' && e.props.isCollapsed !== folded) {
      folded = e.props.isCollapsed
      if (folded) $.ui.toast('Folding that row hides the ✦ too. Click “plugin panel hidden” to bring both back.', { timeoutMs: 10_000 })
    }
    const p = await read($, panel)
    if (p.shown !== 'ask' || e.props.hasSurvey) return next(e)
    return askRow($.ui.resolve(e), $, await read($, label), e.viewport?.columns ?? e.props.bodyColumns)
  })

  // Every plugin's row above the prompt, stacked: measured where it is drawn.
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    const rows = await next(e)
    if (e.surface !== 'terminal') return rows
    tallest = e.props.maxRows
    $.clock.after(0, () => setAbove($, e.props.rows.length ? tall : 0))
    if (!e.props.rows.length) return rows
    const { Box, Client } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {rows}
        <Box position="absolute" top={0} bottom={0} right={0} width={1}>
          <Client key="tall" module="./tall.tsx" props={{ loaded: LOADED }} />
        </Box>
      </Box>
    )
  })

  on('command.run', { command: 'tidy' }, async $ => {
    const python = await findPython($)
    if (!python) {
      $.ui.toast('Tidy needs python3 (Homebrew or the Xcode command line tools).', { timeoutMs: 8000 })
      return {}
    }

    // A run already going: say so before paying for any Sonnet call.
    if ((await worker($, ['--busy'])) === 'busy') {
      $.ui.toast('Tidy is already running; it will finish on its own.', { timeoutMs: 6000 })
      return {}
    }
    // Name the chats that have none with Sonnet first; the worker falls back to Claude's title.
    const args = ['--detach']
    try {
      const unnamed = JSON.parse((await worker($, ['--unnamed'], 20000)) || '{}') as {
        taken?: string[]
        chats?: Context[]
      }
      const chats = unnamed.chats ?? []
      if (chats.length) {
        $.ui.toast(`Tidy: Sonnet is reading ${chats.length} chat${chats.length === 1 ? '' : 's'} to name them…`, {
          timeoutMs: 6000,
        })
        const names: Record<string, string> = {}
        await Promise.all(
          chats.map(async c => {
            const got = await readChat($, c, unnamed.taken ?? []).catch(() => null)
            if (got && c.sid) names[c.sid] = got.name
          }),
        )
        const where = await worker($, ['--where'])
        if (where && Object.keys(names).length) {
          const file = where.replace(/[^/]+$/, `names-${Date.now()}.json`) // this run's own
          await $.fs.write(file, JSON.stringify(names))
          args.push('--names', file)
        }
      }
    } catch {
      // the worker names them from Claude's titles
    }

    let first = ''
    let statusPath = ''
    try {
      const r = await $.process.run([python, '-I', `${$.plugin.root}/worker/tidy.py`, ...args], {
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
