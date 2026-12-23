# tidy

Every Claude Code chat gets two things:

1. It renames itself automatically.
2. Clicking the ✦ by its name shows what you asked, where it stands, and what's waiting on you.

```
/plugin install tidy --marketplace udayanwalvekar/tidy
```

## 1. It renames itself automatically

![The same chat twice. After Claude's 1st reply the prompt line has no name. After the 2nd reply tidy has named the chat "Duplicate Stripe webhook question" and coloured it purple, and the name shows on the prompt line](docs/renames-itself.png)

You don't type anything. After Claude's 2nd reply, tidy gives the chat a short name that says what it is doing ("Checkout retry bug fix", "Spring sale invite email"), and its own colour, so your open chats look different.

- **Names and colours you set yourself stay.** tidy only fills in what a chat is missing.
- **Chats that were already open:** type `/tidy` in any chat, and every open chat with no name or no colour gets one, at once.

## 2. Click ✦ to see three things

![A chat tidy named "Spring houseplant sale email", with a "Click here" mark on the ✦ at the start of its name on the prompt line, and the side panel that click opens, with Asked, Now and On you marked 1, 2 and 3, then Next and three names to pick from](docs/click-to-see.png)

A ✦ sits by the chat's name, from the moment the chat opens (grey until the chat has a colour). Click it and a side panel opens with three things:

1. **Asked**: what you asked for, in a sentence.
2. **Now**: where it stands: Claude working, waiting on you or done, and any helper agents it has running, live.
3. **On you**: what's waiting on you (a question, a choice, a yes).

Click ✦ again to close it. The keyboard stays in your prompt.

## With Telepathy

![A chat with 2 in amber beside the ✦ on the prompt line, and the side panel open: Messages on top with a question from Kabir and a heads-up from Meera's agent, each with Read, Reply, Ask Claude and Later, then Asked, Building and Now; an arrow to the ✦ says 2 new messages: click here](docs/with-telepathy.png)

[Telepathy](https://github.com/udayanwalvekar/telepathy) lets your Claude and your teammates' Claudes message each other. With both installed there is one place to look, the ✦:

- When someone writes, a number appears beside the ✦ and a short line says who it is.
- Click ✦: their messages are on top, with Read, Reply, Ask Claude and Later, and what the chat is about is under them.
- Nothing stands above your prompt any more.

Nothing to set up. Either one works without the other. This needs a Telepathy newer than 0.1.14; up to that one it keeps its cards above the prompt, and the ✦ stays where it is.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install tidy --marketplace udayanwalvekar/tidy
```

Answer `y` to add the marketplace, then pick a scope (user scope = every chat). From a shell:

```
claude plugin install tidy --marketplace udayanwalvekar/tidy
```

## More on naming

- **The name** says what the chat is making or doing, in 1 to 7 words: "Spring sale invite email", not just "Spring sale". Sonnet writes it from the chat (your first messages and Claude's first replies, the latest ones, and Claude Code's own title), and fixes a name your voice typing misheard when the chat spells it right elsewhere. No two open chats get the same name.
- **The colour** is one of the eight `/color` choices: the one your open chats use least, random between equals.
- **Why the 2nd reply:** a chat usually starts with a question, not a project; by the 2nd reply there is enough to say what it is doing. One-question chats are left as they are.
- **You see two short lines** in a chat when it names itself, as if you had typed them: `/rename <name>` and `/color <colour>`.
- **Cost:** one small Sonnet call per name (about 1,500 words in, a few words out, about 3 seconds), on the chat's own login. If Sonnet does not answer, the name is a short form of Claude Code's own title.
- **`/tidy` runs at once,** even mid-reply (it does not wait in the queue), and writes nothing into the chat you type it in, so that chat's Claude never sees it. A small note in the corner says what it is doing, and a second one says what it set when it is done.
- **After `/clear`** the chat is about something new. Claude Code carries the old name over; if tidy chose that name, the chat names itself again after the new conversation's 2nd reply. A name you typed with `/rename` or picked in the ✦ panel stays through `/clear`. tidy keeps a list of the names it chose (one small file per conversation in `~/.claude/tidy/given/`); names it gave before 0.6.3 are not on it, so those stay too.
- **To name chats after a different reply,** edit `AFTER_REPLIES` in `hooks/register.tsx`.

## More on the panel

- **Under the three things:** **Next** says what is left after that, and **Rename to** offers three names that fit: click one to rename the chat. When the thing being made says more than the ask, a **Building** line shows too. Sonnet reads the chat to fill the panel.
- **Opening it again** within a few minutes, with nothing new in the chat, shows the same read at once.
- **It always opens on the side.** Claude Code seats a panel a plugin opens on a click only in a window at least 144 columns wide, unless you have opened that panel yourself before. So the very first time in a narrower window a row shows above the prompt with **Open the side panel**: press it once, and from then on ✦ opens the panel straight away, in every chat. Closing the panel with Claude Code's own ✕ (the grey bar on top) resets that; closing it with ✦ doesn't.
- **Make it yours** in `/config` (search "panel"): *Panel sections* picks which of `messages, asked, building, now, on_you, next, rename` show, in your order; *Your own panel sections* adds questions Sonnet answers too, as `Title: question`, several split by `|` (`Risks: what could go wrong? | Cost: what has this cost so far?`). `messages` is Telepathy's; leave it out and Telepathy shows its cards above the prompt.
- **Why a ✦ and not the name itself:** Claude Code draws the name and keeps clicks on it; the line right beside it is free. A long name gets its ✦ at the right end instead, as in the first picture; there is no room for a number there, so the ✦ turns amber when a message waits.
- **If the ✦ is gone:** you folded what is above the prompt (ctrl+x ctrl+a, or its `[-]`), and Claude Code hides everything beside the prompt with it. Click "plugin panel hidden", or press ctrl+x ctrl+a again.

## How `/tidy` works, and what it will not do

In the built-in Terminal app, it types Claude Code's own `/rename` and `/color` into each chat's Terminal tab (both run instantly, even in a busy chat), then checks the chat saved the change. To stay out of your way it types only when:

- Claude is the program in front in that tab,
- the chat's input box is the bottom-most thing on screen and empty, on two reads a second apart (never over text you are typing, never into a question or a permission prompt),
- the chat still lacks the name or colour (if you set one meanwhile, yours stands).

A chat that is not ready is tried again every 15 seconds for 10 minutes, then reported as not done. A chat you set to `/color default` counts as coloured.

In any other terminal (Ghostty, iTerm, tmux, an editor's terminal) nothing is typed: their screens can't be read safely from outside. `/tidy` leaves each of those chats its name and colour in `~/.claude/tidy/mailbox.json`, and the tidy plugin in that chat, which looks at the file every 3 seconds, runs the same `/rename` and `/color` itself once the chat is idle. A chat that has set a name or colour meanwhile keeps its own. Such a chat needs this version of tidy loaded: one opened before it gets it after `/reload-plugins`. Until then the run does not wait for it: it is reported as not done after about 15 seconds, while a chat that has tidy but is busy is waited for. Chats with no terminal at all (the desktop app, scripts) are left alone.

## Good to know

- **Installing while chats are open:** Claude Code asks each open chat "Turn on the plugin tidy@...? It was installed while this session was open." Pick "Turn it on" to get `/tidy` in that chat, or run `/reload-plugins` there later. Chats you open after installing have it straight away.
- **One run at a time.** A second `/tidy` while one is working says so and leaves the first to finish.
- **Its own files** live in `~/.claude/tidy/`: `last.json` (what the last run did), `log.txt`, and, while it runs, a lock, `mailbox.json` and `seen/` (one empty file per chat that has seen the mailbox).
- **See the plan without typing anything:** `python3 -I worker/tidy.py --dry-run` from the plugin's folder.

## Tested

On macOS with Terminal and Claude Code 2.1.337: typed into a chat in the middle of a reply, `/tidy` ran at once (the reply was still going), its first run named 2 chats and coloured 7: eight of those changes landed within 6 seconds, and the last waited for a chat with a message queued and went in when that chat finished. Chats with text half-typed or a question open were left alone. A new test chat (tidy 0.4.0, which waited for the 3rd reply) had no name or colour after replies 1 and 2, named and coloured itself right after reply 3, and its Claude carried on without remarking on it. The tests break each safety rule on purpose and fail when it is gone.

On Claude Code 2.1.339, in a hidden test terminal: a new chat named itself "Goa trip plan for four friends" right after its 2nd reply; clicking ✦ opened the side panel; at 135 columns the one-time row opened it, and after that ✦ opened it straight away; picking a name renamed the chat and the ✦ followed. Sonnet's names for 18 real chats were checked by hand against the old short forms.

Outside Terminal, on Claude Code 2.1.332 (tidy 0.5.0, before Sonnet names and the ✦): a chat in a tmux session, loaded with this plugin, named and coloured itself (`/rename Terminal mailbox`, `/color orange`) within 3 seconds of a run, and the run counted both as done.

On older Claude Code (8 Dec, tidy 0.6.1): its tests pass unchanged on 2.1.333, 2.1.335, 2.1.336 and 2.1.337. On 2.1.333, in a hidden test terminal 135 columns wide, a new chat named itself "Goa weekend beach and stay" right after its 2nd reply and took a colour; clicking ✦ opened the side panel (Asked, Now, On you, Next, Rename to); picking a name renamed the chat.

On Claude Code's stable release (9 Dec, tidy 0.6.2, 2.1.332): tests pass on 2.1.332 and 2.1.340. On 2.1.332, in a hidden test terminal 135 columns wide, a new chat named itself ("Goa weekend beach picks") after its 2nd reply and took a colour; ✦ opened the side panel; clicking a suggested name renamed the chat; typing `/clear` reached tidy (checked with a marker file, on 2.1.340 too). After `/clear` and a new topic, a chat tidy had named took a new name ("Black cat name pick" became "First marathon tips"), and a name typed with `/rename` stayed, on 2.1.332 and 2.1.340 (tidy 0.6.3).

On 23 Dec (tidy 0.7.0): tests pass on 2.1.352 (stable that day) and 2.1.357, and passed on 2.1.333 before the last fixes. On 2.1.352 and 2.1.357, in hidden test terminals 100 to 149 columns wide, with made-up messages: the ✦ was there before the chat had a name and stayed on its line under cards one to four rows tall (on 0.6.3 any card above the prompt took it away); the number followed the messages; in the panel, Read, Reply, Ask Claude and Later worked. What was typed in the reply box went only there, for a second reply too; with text already waiting in the prompt, Claude Code keeps the keyboard there, and the box says to press ctrl+x tab first.

## Needs

- macOS. Terminal tabs are typed into through AppleScript; chats in any other terminal set their own name and colour (see above)
- Claude Code 2.1.333 or later: the stable release works, not only the newest. Update with `claude update`. On 2.1.333 to 2.1.336, a click on a suggested name can now and then be missed while the panel redraws (click again), and on 2.1.333 a chat that turns tidy on after it started may need a restart to get it.
- `python3` (Homebrew or the Xcode command line tools)
- For the ✦: Claude Code's fullscreen layout (`"tui": "fullscreen"` in settings), as clicks need it

The first run may ask macOS to let Terminal control Terminal; allow it.

## Files

- `hooks/register.tsx` registers `/tidy`, asks Sonnet for names, starts the worker, shows the notes, tidies a chat after its 2nd reply, takes the chat's share from the mailbox, draws the ✦ and the panel
- `hooks/namer.ts` the prompt Sonnet gets and what is done with its answer; where the ✦ goes
- `hooks/chip.tsx` the ✦ itself, which hears the click
- `hooks/tall.tsx` measures what stands above the prompt, so the ✦ stays on its line
- `worker/tidy.py` finds the chats, reads what the namer needs, plans, types and checks (`--dry-run` prints the plan and types nothing; `--self <chat id>` says what one chat lacks; `--context <chat id>` what Sonnet reads; `--mail <chat id>` gives one chat its share of the running `/tidy`)
- `tests/test_tidy.py` checks the safety rules and what the namer reads: `python3 -I tests/test_tidy.py`
- `tests/tidy.test.tsx` checks naming after the 2nd reply, the ✦, the one-time row, the side panel, Telepathy's messages in it, renaming and the panel settings: `claude plugin test .`
- `docs/` the pictures on this page: real tidy screens (Claude Code 2.1.351, tidy 0.6.3) from test chats on made-up conversations, with the marks drawn on top; `with-telepathy.png` is Claude Code 2.1.357, tidy 0.7.0

## License

MIT
