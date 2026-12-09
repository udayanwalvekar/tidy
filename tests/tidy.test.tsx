import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { cells, chipPlace, cleanName, ownSections, panelSections, parseReading, uniqueName } from '../hooks/namer'

// Run: claude plugin test <this plugin's folder>. Nothing real is touched: the worker, the
// model, the panes and the commands are all answered by hooks beneath the plugin.

const READING = JSON.stringify({
  asked: 'You asked for a launch email for the team pricing page.',
  building: '',
  status: 'The first draft is written and the subject line is being tightened.',
  on_you: ['Pick one of the three subject lines'],
  left: ['Send a test to yourself'],
  name: 'Team pricing launch email',
  others: ['Pricing email', 'Team pricing email subject lines', 'Pricing email'],
  extra: ['Sending to the wrong list.'],
})

type World = {
  turns: number
  placed: boolean
  commands: string[]
  opened: number
  models: number
  name?: string
  colour?: string
  onModel?: () => void
  busy?: boolean
  failModel?: boolean
  paneUp?: boolean
  labelFails?: boolean
  sid?: string
  stale?: boolean // its name is one /clear carried over from tidy's own
  gave?: string[] // names tidy noted as its own choice (--gave)
}

function world(on: On, w: World) {
  const clock = mock.clock(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.id', () => ({ value: w.sid ?? 'test-session-0001' }))
  on('session.turns', () => ({ value: w.turns }))
  on('session.info', () => ({ value: { transcriptPath: '', state: { status: w.busy ? 'busy' : 'idle' } } }))
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false } }))
  on('process.run', (_, e) => {
    const argv = e.argv.join(' ')
    if (argv.includes('--gave')) {
      w.gave = [...(w.gave ?? []), String(e.argv[e.argv.length - 1])]
      return { value: { stdout: '', stderr: '', exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // The chat as the worker would read it: what it lacks, what it is about, what it has.
    const out = argv.includes('--self')
      ? { ...(w.name && !w.stale ? {} : { rename: 'Team pricing' }), ...(w.colour ? {} : { color: 'green' }) }
      : argv.includes('--context')
        ? { first: ['Write a launch email for the team pricing page'], title: 'Team pricing launch email draft', name: w.name ?? null, taken: ['billing'] }
        : { name: w.name ?? '', colour: w.colour ?? '', stale: !!w.stale }
    const failed = w.labelFails && argv.includes('--label')
    return { value: { stdout: failed ? '' : JSON.stringify(out), stderr: failed ? 'boom' : '', exitCode: failed ? 1 : 0, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('model.complete', () => {
    w.models++
    w.onModel?.()
    if (w.failModel) return { value: { isAnswered: false, reason: 'overloaded' } } as never
    return { value: { isAnswered: true, text: READING, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }
  })
  on('command.run', (_, e) => {
    w.commands.push(`/${e.command} ${e.args}`)
    if (e.command === 'rename') {
      w.name = String(e.args)
      w.stale = false
    }
    if (e.command === 'color') w.colour = String(e.args)
    return {}
  })
  on('ui.open', () => {
    w.opened++
    w.paneUp = w.placed
    return { value: w.placed ? { isPlaced: true } : { isPlaced: false, reason: 'narrow' } }
  })
  on('ui.close', () => {
    w.paneUp = false
    return { value: undefined }
  })
  on('ui.panes', () => ({ value: w.paneUp ? [{ id: 'tidy-name', title: 'This chat', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('agent.list', () => ({
    value: [{ id: 'a1', description: 'Check the email on phones', type: 'general-purpose', status: 'running', taskStatus: 'running', label: 'Looking at 3 phone sizes', startTime: 0, cwd: '/', kind: 'local_agent', tokenCount: 0, tokenSamples: [] }],
  }) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('turn.complete', (_, e) => ({ text: String(e.answer) }))
  return clock
}

const BESIDE = {
  plugin: 'tidy',
  component: 'BesidePrompt',
  surface: 'terminal',
  props: { maxColumns: 20, floatRows: 8, floatColumns: 40, isWorking: false, view: {} },
} as const

const PANE = {
  plugin: 'tidy',
  component: 'Pane',
  requestId: 'tidy-name',
  surface: 'terminal',
  props: { title: 'This chat', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const BAND = {
  plugin: 'tidy',
  component: 'AbovePrompt',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

test('the namer: clean names, no repeats, at most 7 words', () => {
  const r = parseReading('```json\n' + READING + '\n```')
  expect(r?.name).toBe('Team pricing launch email')
  expect(r?.onYou).toEqual(['Pick one of the three subject lines'])
  expect(r?.building).toBe('')
  expect(r?.others).toEqual(['Pricing email', 'Team pricing email subject lines'])
  expect(cleanName('"Spring sale invite email."')).toBe('Spring sale invite email')
  expect(cleanName('one two three four five six seven eight nine')).toBe('one two three four five six seven')
  expect(parseReading('not json')).toBe(null)
  expect(uniqueName('Billing', ['billing'])).toBe('Billing 2')
})

test('the ✦ sits left of the name when it fits, at the right end when not', () => {
  expect(chipPlace('Spring sale invite email', 40)).toEqual({ text: '  ✦ ', hot: ' ✦ open ', right: 27 })
  expect(chipPlace('Spring sale invite email', 40, 'close').hot).toBe(' ✦ close ')
  expect(chipPlace('Goa trip with four friends in January on a budget', 40)).toEqual({ text: '✦', hot: '✦', right: 0 })
  expect(cells('Plan 日本')).toBe(9) // wide characters take two cells
  expect(chipPlace('日本 trip', 40).right).toBe(cells('日本 trip') + 3)
})

test('a new chat names itself with Sonnet after its 2nd reply, not before', async ($, on) => {
  const w: World = { turns: 1, placed: true, commands: [], opened: 0, models: 0 }
  const clock = world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })

  await $.turn.complete({ turnId: 't1', reason: 'end_turn', text: 'ok', answer: 'ok', durationMs: 1, isAborted: false, category: null, explanation: null } as never)
  await clock.advance(2000)
  expect(w.commands).toEqual([])

  w.turns = 2
  await $.turn.complete({ turnId: 't2', reason: 'end_turn', text: 'ok', answer: 'ok', durationMs: 1, isAborted: false, category: null, explanation: null } as never)
  await clock.advance(2000)
  expect(w.commands).toEqual(['/rename Team pricing launch email', '/color green'])
})

test('in a narrow window the first ✦ offers the side panel once; then it opens there, a name renames', async ($, on) => {
  const w: World = { turns: 3, placed: false, commands: [], opened: 0, models: 0 }
  world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.command.run({ command: 'rename', args: 'Pricing' } as never)
  await $.command.run({ command: 'color', args: 'cyan' } as never)
  w.commands.length = 0

  const beside = await $.ui.mount(BESIDE)
  expect(await beside.find({ type: 'Client' })).toBeTruthy()
  await beside.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
  await beside.pointer({ type: 'up', x: 1, y: 0, button: 'left' })
  await beside.unmount()
  expect(w.opened).toBe(1)

  const band = await $.ui.mount(BAND)
  w.placed = true // a press is the person's: Claude Code seats the panel at any width
  await band.press({ key: 'side' })
  await band.unmount()
  expect(w.opened).toBe(2)

  const pane = await $.ui.mount(PANE)
  expect((await pane.find({ type: 'Text', text: /You asked for a launch email/ }))?.text).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: /^ Building/ })).toBe(undefined) // same as the ask: said once
  expect((await pane.find({ type: 'Text', text: /subject line is being tightened/ }))?.text).toBeTruthy()
  expect((await pane.find({ type: 'Text', text: /Check the email on phones/ }))?.text).toBeTruthy()
  expect((await pane.find({ type: 'Text', text: /Pick one of the three subject lines/ }))?.text).toBeTruthy()
  expect((await pane.find({ type: 'Text', text: /Send a test to yourself/ }))?.text).toBeTruthy()
  await pane.press({ key: 'opt0' })
  await pane.unmount()
  expect(w.commands).toEqual(['/rename Team pricing launch email'])
  expect(w.gave).toBe(undefined) // his pick, not tidy's: it stays through /clear

  const band2 = await $.ui.mount(BAND)
  expect(await band2.find({ type: 'Button' })).toBe(undefined) // the one-time row is gone
  await band2.unmount()
})

test('no colour or no name: no ✦', async ($, on) => {
  const w: World = { turns: 3, placed: true, commands: [], opened: 0, models: 0 }
  world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.command.run({ command: 'rename', args: 'Pricing' } as never)
  const beside = await $.ui.mount(BESIDE)
  expect(await beside.find({ type: 'Client' })).toBe(undefined)
  await beside.unmount()
})

test('a name he sets while Sonnet is reading stands', async ($, on) => {
  const w: World = { turns: 2, placed: true, commands: [], opened: 0, models: 0 }
  const clock = world(on, w)
  w.onModel = () => {
    w.name = 'His own name' // he typed /rename while the read was going
  }
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.turn.complete({ turnId: 't2', reason: 'end_turn', text: 'ok', answer: 'ok', durationMs: 1, isAborted: false, category: null, explanation: null } as never)
  await clock.advance(2000)
  expect(w.commands).toEqual(['/color green'])
})

const reply = (turnId: string) =>
  ({ turnId, reason: 'end_turn', text: 'ok', answer: 'ok', durationMs: 1, isAborted: false, category: null, explanation: null }) as never
const renames = (w: World) => w.commands.filter(c => c.startsWith('/rename')).length

test('a typed /clear starts the chat afresh: the new conversation names itself again', async ($, on) => {
  const w: World = { turns: 2, placed: true, commands: [], opened: 0, models: 0 }
  const clock = world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.turn.complete(reply('t2'))
  await clock.advance(2000)
  expect(renames(w)).toBe(1)
  // /clear: a new conversation with no name or colour yet, two replies into it.
  await $.command.run({ command: 'clear', args: '' } as never)
  w.name = undefined
  w.colour = undefined
  await $.turn.complete(reply('t4'))
  await clock.advance(2000)
  expect(renames(w)).toBe(2)
})

test('after /clear, a name carried over from tidy\'s own is replaced; one he typed stays', async ($, on) => {
  const w: World = { turns: 2, placed: true, commands: [], opened: 0, models: 0 }
  const clock = world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.turn.complete(reply('t2'))
  await clock.advance(2000)
  expect(renames(w)).toBe(1)
  expect(w.gave).toEqual(['Team pricing launch email']) // tidy's own choice, noted
  // /clear: Claude Code carries the name into the new conversation; the colour goes.
  await $.command.run({ command: 'clear', args: '' } as never)
  w.stale = true
  w.colour = undefined
  await $.turn.complete(reply('t4'))
  await clock.advance(2000)
  expect(renames(w)).toBe(2)
  expect(w.stale).toBe(false)
  // He types his own name, then /clear again: carried, but his, so it stays.
  await $.command.run({ command: 'rename', args: 'My marathon plan' } as never)
  await $.command.run({ command: 'clear', args: '' } as never)
  w.colour = undefined
  await $.turn.complete(reply('t6'))
  await clock.advance(2000)
  expect(w.name).toBe('My marathon plan')
})

test('a swap nobody typed (a plan\'s clear context: new session id) is noticed within seconds', async ($, on) => {
  const w: World = { turns: 2, placed: true, commands: [], opened: 0, models: 0 }
  const clock = world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  await $.turn.complete(reply('t2'))
  await clock.advance(2000)
  expect(renames(w)).toBe(1)
  w.sid = 'test-session-0002'
  w.name = undefined
  w.colour = undefined
  await clock.advance(5000) // the name check runs every 4 s
  await $.turn.complete(reply('t4'))
  await clock.advance(2000)
  expect(renames(w)).toBe(2)
})

test('his own panel: sections he leaves out are gone, his own questions are answered', { options: { panel_sections: 'on_you, rename', own_sections: 'Risks: what could go wrong?' } }, async ($, on) => {
  const w: World = { turns: 3, placed: true, commands: [], opened: 0, models: 0 }
  world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.command.run({ command: 'rename', args: 'Pricing' } as never)
  await $.command.run({ command: 'color', args: 'cyan' } as never)
  const beside = await $.ui.mount(BESIDE)
  await beside.pointer({ type: 'up', x: 1, y: 0, button: 'left' })
  await beside.unmount()
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ type: 'Text', text: /^ Asked/ })).toBe(undefined)
  expect(await pane.find({ type: 'Text', text: /^ Now/ })).toBe(undefined)
  expect((await pane.find({ type: 'Text', text: /^ On you/ }))?.text).toBeTruthy()
  expect((await pane.find({ type: 'Text', text: /^ Risks/ }))?.text).toBeTruthy()
  expect((await pane.find({ type: 'Text', text: /Sending to the wrong list/ }))?.text).toBeTruthy()
  await pane.unmount()
})

test('panel settings: unknown words are skipped, nothing known means the default', () => {
  expect(panelSections('rename, bogus, on_you')).toEqual(['rename', 'on_you'])
  expect(panelSections('')).toEqual(['asked', 'building', 'now', 'on_you', 'next', 'rename'])
  expect(ownSections('Risks: what could go wrong? | Cost: spent so far?')).toEqual([
    { title: 'Risks', question: 'what could go wrong?' },
    { title: 'Cost', question: 'spent so far?' },
  ])
})

test('a chat busy at its 2nd reply still gets its colour later, never skipped', async ($, on) => {
  const w: World = { turns: 2, placed: true, commands: [], opened: 0, models: 0, name: 'His own name', busy: true }
  const clock = world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  const end = (id: string) => $.turn.complete({ turnId: id, reason: 'end_turn', text: 'ok', answer: 'ok', durationMs: 1, isAborted: false, category: null, explanation: null } as never)
  await end('t2')
  await clock.advance(2000)
  expect(w.commands).toEqual([])
  w.busy = false
  w.turns = 3
  await end('t3')
  await clock.advance(2000)
  expect(w.commands).toEqual(['/color green'])
})

test('a failed read: Retry reads again, and ✦ still closes the panel', async ($, on) => {
  const w: World = { turns: 3, placed: true, commands: [], opened: 0, models: 0, failModel: true }
  world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.command.run({ command: 'rename', args: 'Pricing' } as never)
  await $.command.run({ command: 'color', args: 'cyan' } as never)
  const click = async () => {
    const b = await $.ui.mount(BESIDE)
    await b.pointer({ type: 'up', x: 1, y: 0, button: 'left' })
    await b.unmount()
  }
  await click()
  let pane = await $.ui.mount(PANE)
  expect((await pane.find({ type: 'Text', text: /Sonnet did not answer/ }))?.text).toBeTruthy()
  w.failModel = false
  await pane.press({ key: 'retry' })
  await pane.unmount()
  pane = await $.ui.mount(PANE)
  expect((await pane.find({ type: 'Text', text: /You asked for a launch email/ }))?.text).toBeTruthy()
  await pane.unmount()
  const opened = w.opened
  await click() // ✦ closes it
  expect(w.paneUp).toBe(false)
  await click() // and opens it again
  expect(w.opened).toBe(opened + 1)
})

test('a failed last look at the chat never reads as "no name yet": nothing is renamed', async ($, on) => {
  const w: World = { turns: 2, placed: true, commands: [], opened: 0, models: 0, labelFails: true }
  const clock = world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.turn.complete({ turnId: 't2', reason: 'end_turn', text: 'ok', answer: 'ok', durationMs: 1, isAborted: false, category: null, explanation: null } as never)
  await clock.advance(2000)
  expect(w.commands).toEqual([])
  w.labelFails = false
  w.turns = 3
  await $.turn.complete({ turnId: 't3', reason: 'end_turn', text: 'ok', answer: 'ok', durationMs: 1, isAborted: false, category: null, explanation: null } as never)
  await clock.advance(2000)
  expect(w.commands).toEqual(['/rename Team pricing launch email', '/color green'])
  expect(w.models).toBe(1) // Sonnet's read was kept for the retry, not paid for twice
})

test('the ✦ turns over and says "open" under the pointer, and back when it leaves', async ($, on) => {
  const w: World = { turns: 3, placed: true, commands: [], opened: 0, models: 0 }
  world(on, w)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  await $.command.run({ command: 'rename', args: 'Pricing' } as never)
  await $.command.run({ command: 'color', args: 'cyan' } as never)
  const beside = await $.ui.mount(BESIDE)
  const drawn = async () => JSON.stringify(await beside.drawn({ in: 'chip' }))
  expect(await drawn()).not.toContain('open')
  await beside.pointer({ type: 'enter', x: 1, y: 0 })
  expect(await drawn()).toContain('✦ open')
  await beside.pointer({ type: 'leave', x: 1, y: 0 })
  expect(await drawn()).not.toContain('open')
  await beside.pointer({ type: 'move', x: 1, y: 0 })
  expect(await drawn()).toContain('✦ open')
  await beside.pointer({ type: 'down', x: 1, y: 0, button: 'left' })
  expect(await drawn()).not.toContain('open') // a press puts it out: it can't stick after a click
  await beside.unmount()
})
