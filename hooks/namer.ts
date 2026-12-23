// The parts of tidy with no engine in them: the namer's prompt and what is done with its
// answer, and where the click target sits. Kept apart so a test or a trial can run them alone.

export type Context = {
  first?: string[]
  replies?: string[]
  recent?: string[]
  claude?: string[]
  title?: string | null
  name?: string | null
  colour?: string | null
  taken?: string[]
  sid?: string
  // Claude's helpers running now, one line each ("Fresh review of the code: running, 3 min").
  agents?: string[]
  // His own panel sections: questions Sonnet answers too, in order.
  questions?: string[]
}

// Sonnet's read of one chat: what he asked for, what is being built (empty when that would
// only repeat the ask), where it stands, what waits on him, what is left, and names for it.
export type Reading = {
  asked: string
  building: string
  status: string
  onYou: string[]
  left: string[]
  name: string
  others: string[]
  // One answer per question of his own, in order.
  extra: string[]
}

export const SYSTEM =
  'You read one of the Claude Code chats a person runs side by side (about ten at once) and tell ' +
  'him at a glance what it is for, where it stands and what is pending, and name it.'

const LIST = { type: 'array', items: { type: 'string' } }
export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['asked', 'building', 'status', 'on_you', 'left', 'name', 'others', 'extra'],
  properties: {
    asked: { type: 'string' },
    building: { type: 'string' },
    status: { type: 'string' },
    on_you: LIST,
    left: LIST,
    name: { type: 'string' },
    others: LIST,
    extra: LIST,
  },
}

function block(tag: string, items: readonly string[] | undefined): string {
  const list = (items ?? []).filter(Boolean)
  if (!list.length) return ''
  return `<${tag}>\n${list.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n</${tag}>\n`
}

export function namerPrompt(c: Context, taken: readonly string[]): string {
  return (
    block('his_first_messages', c.first) +
    block('claude_first_replies', c.replies) +
    block('his_latest_messages', c.recent) +
    block('claude_latest_replies', c.claude) +
    block('claude_helpers_running_now', c.agents) +
    (c.title ? `<claude_code_title>${c.title}</claude_code_title>\n` : '') +
    (taken.length ? `<his_other_chats>${taken.join(' | ')}</his_other_chats>\n` : '') +
    block('his_own_questions', c.questions) +
    `
Above is one of his chats: his first messages (what he set out to do) and Claude's first replies, his latest messages and Claude's latest replies (the last one is where things stand now), the helpers Claude has running now, and the title Claude Code gave it on its own.

Reply with JSON only: {"asked": "...", "building": "...", "status": "...", "on_you": ["..."], "left": ["..."], "name": "...", "others": ["...", "...", "..."], "extra": ["..."]}

This shows in a narrow side panel he reads at a glance. Write to him: call him "you", never "he" or "the user". Plain everyday words: no file names, code, function names or jargon. Short: every word must earn its place.

asked: what he asked for, one sentence, at most 18 words, starting with a noun, not "You asked" ("A launch email for the team pricing page, tested on a few people first."). Fold in later changes that changed the job.

building: the thing being made, at most 12 words. An empty string when it would only repeat "asked".

status: where it stands now, at most 20 words: what is done, and what Claude or its helpers are doing this minute, if anything.

on_you: what waits on him now: an unanswered question Claude asked him, a choice, a yes. At most 2, each at most 8 words, starting with a verb ("Pick a subject line"). An empty list when nothing does.

left: what is still to be done after that, most important first, at most 2, each at most 8 words, starting with a verb. An empty list when nothing is.

extra: one answer per question in his_own_questions, in order, each at most 20 words. An empty list when there are none.

name: what this chat is making or doing, so he can tell it from his other chats at a glance.
- Say the thing AND the job: "Spring sale landing page", "Refund email copy", "Instagram ads for the meetup", "Checkout retry bug". A brand, event or topic alone is never a name: it does not say what is being done.
- 1 to 7 words, as many as it needs and no more. One word is fine when one word says it.
- Go by his first messages: they say what he set out to do. If the chat has clearly moved on to something else, name what it is doing now.
- His words for products, people and events, spelled right. He types by voice, so his messages misspell names ("Sales Faucet" for Salesforce). Where Claude's replies or his other chats' names spell a name differently from his messages, use their spelling, here and in every field.
- No quotes, emoji, dates or ending punctuation. Never "chat", "session", "help with", "working on".
- Not the same as any of his other chats' names.

others: three more good names, each different from the name and from each other (say, a shorter one, and one naming the stage it is at now).`
  )
}

// A name as Claude Code's /rename takes it: one line, no quotes, no ending punctuation, 7 words.
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let s = raw.replace(/[\u0000-\u001f"\\`]/g, ' ').replace(/\s+/g, ' ').trim()
  s = s.replace(/^['“”‘’]+|['“”‘’]+$/g, '').replace(/[.,;:!?]+$/, '').trim()
  const words = s.split(' ').filter(Boolean)
  if (words.length > 7) s = words.slice(0, 7).join(' ')
  return s.slice(0, 70).trim()
}

export function uniqueName(name: string, taken: readonly string[]): string {
  const low = new Set(taken.map(t => t.toLowerCase()))
  if (!name || !low.has(name.toLowerCase())) return name
  for (let n = 2; n < 10; n++) if (!low.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`
  return ''
}

const sentence = (v: unknown, max = 400): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''

const items = (v: unknown, most: number): string[] =>
  (Array.isArray(v) ? v : []).map(x => sentence(x, 120)).filter(Boolean).slice(0, most)

export function parseReading(text: string): Reading | null {
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  const name = cleanName(raw.name)
  if (!name) return null
  const seen = new Set([name.toLowerCase()])
  const others: string[] = []
  for (const o of Array.isArray(raw.others) ? raw.others : []) {
    const n = cleanName(o)
    if (n && !seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase())
      others.push(n)
    }
  }
  return {
    extra: (Array.isArray(raw.extra) ? raw.extra : []).slice(0, 8).map(x => sentence(x, 200)), // order kept: one per question
    asked: sentence(raw.asked),
    building: sentence(raw.building),
    status: sentence(raw.status),
    onYou: items(raw.on_you, 2),
    left: items(raw.left, 2),
    name,
    others: others.slice(0, 3),
  }
}

// Claude Code draws a chat's name on the prompt's top rule as a pill: " name " in the chat's
// colour, its last cell one column in from the rule's right end. A mod cannot paint over that
// pill or hear clicks on it (its letters stay on top), but the rule's dashes beside it give way
// (8 Dec 2026, read off a hidden terminal). So the click target is a ✦ joined to the pill's
// left, in the same colour (Claude Code's own theme names for the eight chat colours, which give
// exactly its codes), and at its right end when a long name leaves no room on the left. A chat
// with no name yet has no pill: the ✦ stands alone where the pill will come.
export const CHAT_COLOURS = ['red', 'orange', 'blue', 'green', 'yellow', 'purple', 'pink', 'cyan']
const MARK = '✦'

// Terminal cells a string takes: two for wide characters (CJK, Hangul, fullwidth forms, most emoji).
export function cells(s: string): number {
  let n = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    const wide =
      (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd)
    const zero = (c >= 0x300 && c <= 0x36f) || c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)
    n += zero ? 0 : wide ? 2 : 1
  }
  return n
}

export function chipPlace(
  name: string,
  floatColumns: number,
  does: 'open' | 'close' = 'open',
  count = '', // how many messages wait, beside the ✦
): { text: string; hot: string; count: string; hotCount: string; lit: boolean; right: number } {
  const width = name ? cells(name) + 2 : 0 // the pill: a space either side
  const badge = count ? ` ${count} ` : ''
  // "  ✦ " joined to the pill's left, and under the pointer " ✦ open " (or " ✦ close ") in its
  // place (same right edge, so it grows to the left); the widest must fit. A count never moves it:
  // there is always room for one beside the plain ✦, and under the pointer it gives way if need be.
  if (width + 1 + 9 <= floatColumns)
    return {
      text: `  ${MARK} `,
      hot: ` ${MARK} ${does} `,
      count: badge,
      hotCount: width + 1 + 9 + badge.length <= floatColumns ? badge : '',
      lit: false,
      right: width + 1,
    }
  // A long name: on the last dash, after the pill. One cell, so no number fits: the ✦ itself turns
  // amber while something waits, and is never replaced (it is what he is told to click).
  return { text: MARK, hot: MARK, count: '', hotCount: '', lit: count !== '', right: 0 }
}

// What another plugin drew, as the plain text in it: a count on its badge, or nothing at all when
// that plugin isn't there (Claude Code answers an empty Box for a component nobody draws).
export function textOf(tree: unknown): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (Array.isArray(tree)) return tree.map(textOf).join('')
  if (!tree || typeof tree !== 'object') return ''
  const t = tree as { children?: unknown; props?: { children?: unknown } }
  return textOf(t.children ?? t.props?.children)
}

// The box to type in that another plugin's drawing holds, by its key; '' when it has none.
export function inputIn(tree: unknown): string {
  if (Array.isArray(tree)) return tree.map(inputIn).find(Boolean) ?? ''
  if (!tree || typeof tree !== 'object') return ''
  const t = tree as { type?: unknown; key?: unknown; children?: unknown; props?: { key?: unknown; children?: unknown } }
  if (t.type === 'Input') return String(t.key ?? t.props?.key ?? 'input')
  return inputIn(t.children ?? t.props?.children)
}

// A badge as the ✦ shows it: a number up to 99, or "!" for trouble. Anything else is no badge.
export const badgeOf = (tree: unknown): string => {
  const t = textOf(tree).trim()
  return /^([1-9]\d?|!)$/.test(t) ? t : /^\d{3,}$/.test(t) ? '99' : ''
}

// His panel, as his plugin options set it: the sections in order, and sections of his own
// ("Title: question", several split by "|"). Unknown names are skipped; none known: the default.
export const SECTIONS = ['messages', 'asked', 'building', 'now', 'on_you', 'next', 'rename'] as const
export type Section = (typeof SECTIONS)[number]

export function panelSections(raw: unknown): Section[] {
  const known = new Set<string>(SECTIONS)
  const got = String(raw ?? '')
    .toLowerCase()
    .split(/[,\s]+/)
    .map(w => w.replace(/[^a-z_]/g, ''))
    .filter((w, i, all) => known.has(w) && all.indexOf(w) === i) as Section[]
  return got.length ? got : [...SECTIONS]
}

export function ownSections(raw: unknown): { title: string; question: string }[] {
  return String(raw ?? '')
    .split('|')
    .map(part => {
      const at = part.indexOf(':')
      const title = (at > 0 ? part.slice(0, at) : '').replace(/\s+/g, ' ').trim().slice(0, 24)
      const question = (at > 0 ? part.slice(at + 1) : part).replace(/\s+/g, ' ').trim().slice(0, 200)
      return { title: title || question.slice(0, 24), question }
    })
    .filter(s => s.question)
    .slice(0, 4)
}
