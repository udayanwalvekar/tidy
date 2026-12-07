# tidy

`/tidy` for Claude Code: gives every open chat a short name and its own `/color`, in the background, without waiting for the chat you type it in.

If you run many Claude Code chats in terminal tabs, they end up with long or meaningless names and the same grey prompt bar. Type `/tidy` in any of them, even while it is busy, and every open chat that has **no name** gets a short one, and every chat that has **no colour** gets one. Chats you already named or coloured are left exactly as they are.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install tidy --marketplace udayanwalvekar/tidy
```

Answer `y` to add the marketplace, then pick a scope (user scope = every chat). From a shell:

```
claude plugin install tidy --marketplace udayanwalvekar/tidy
```

## Use

Type `/tidy` and press Enter, in any chat, at any time. It runs at once, even mid-turn (it does not wait in the queue), and says nothing to the chat's Claude. A small note in the corner says what it is doing, and a second one says what it set when it is done.

- **Names** are a short form (about 18 characters) of the title Claude Code already gave the chat, e.g. "Refactor payment retry logic for checkout" becomes "Refactor payment". Names are kept unique across open chats.
- **Colours** are the eight `/color` choices, least-used first, random between equals, so open chats look different.

## New chats tidy themselves

You do not have to type anything for new chats. Once Claude has given a chat its **3rd reply**, a chat that has no name or no colour gives itself the missing ones, using the same rules (Claude's own title, kept unique; the least-used colour). Quick one- or two-question chats are left as they are. It costs nothing extra: no AI call, just Claude's own title and a quick look at the other open chats. You will see two short lines in that chat, as if you had typed them: `/rename <name>` and `/color <colour>`.

Why after the 3rd reply and not at the start: a chat usually starts with a question, not a project name. Claude writes its title for the chat from that first question during its first reply, and in practice that title does not change later, so waiting costs nothing in quality and keeps throwaway chats untouched. To change the number, edit `AFTER_REPLIES` in `hooks/register.ts`.

## How `/tidy` works, and what it will not do

In the built-in Terminal app, it types Claude Code's own `/rename` and `/color` into each chat's Terminal tab (both run instantly, even in a busy chat), then checks the chat saved the change. To stay out of your way it types only when:

- Claude is the program in front in that tab,
- the chat's input box is the bottom-most thing on screen and empty, on two reads a second apart (never over text you are typing, never into a question or a permission prompt),
- the chat still lacks the name or colour (if you set one meanwhile, yours stands).

A chat that is not ready is tried again every 15 seconds for 10 minutes, then reported as not done. A chat you set to `/color default` counts as coloured.

In any other terminal (Ghostty, iTerm, tmux, an editor's terminal) nothing is typed: their screens can't be read safely from outside. `/tidy` leaves each of those chats its name and colour in `~/.claude/tidy/mailbox.json`, and the tidy plugin in that chat, which looks at the file every 3 seconds, runs the same `/rename` and `/color` itself once the chat is idle. A chat that has set a name or colour meanwhile keeps its own. Such a chat needs this version of tidy loaded: one opened before it gets it after `/reload-plugins`. Until then the run does not wait for it: it is reported as not done after about 15 seconds, while a chat that has tidy but is busy is waited for. Chats with no terminal at all (the desktop app, scripts) are left alone.

## Good to know

- **Installing while chats are open:** Claude Code asks each open chat "Turn on the plugin tidy@...? It was installed while this session was open." Pick "Turn it on" to get `/tidy` in that chat, or run `/reload-plugins` there later. Chats you open after installing have it straight away.
- **It stays out of the conversation.** `/tidy` writes nothing into the chat you type it in, so that chat's Claude never sees it and carries on with what it was doing. Its notes are toasts in the corner.
- **It never waits.** Typed mid-reply, it runs at once; it does not queue behind the reply.
- **One run at a time.** A second `/tidy` while one is working says so and leaves the first to finish.
- **Its own files** live in `~/.claude/tidy/`: `last.json` (what the last run did), `log.txt`, and, while it runs, a lock, `mailbox.json` and `seen/` (one empty file per chat that has seen the mailbox).
- **See the plan without typing anything:** `python3 -I worker/tidy.py --dry-run` from the plugin's folder.

## Tested

On macOS with Terminal and Claude Code 2.1.337: typed into a chat in the middle of a reply, `/tidy` ran at once (the reply was still going), its first run named 2 chats and coloured 7: eight of those changes landed within 6 seconds, and the last waited for a chat with a message queued and went in when that chat finished. Chats with text half-typed or a question open were left alone. A new test chat had no name or colour after replies 1 and 2, named and coloured itself right after reply 3, and its Claude carried on without remarking on it. The tests break each safety rule on purpose and fail when it is gone.

Outside Terminal, on Claude Code 2.1.332: a chat in a tmux session, loaded with this plugin, named and coloured itself (`/rename Terminal mailbox`, `/color orange`) within 3 seconds of a run, and the run counted both as done.

## Needs

- macOS. Terminal tabs are typed into through AppleScript; chats in any other terminal set their own name and colour (see above)
- Claude Code 2.1.337 or later
- `python3` (Homebrew or the Xcode command line tools)

The first run may ask macOS to let Terminal control Terminal; allow it.

## Files

- `hooks/register.ts` registers `/tidy`, starts the worker, shows the notes, tidies a chat after its 3rd reply, and takes the chat's share from the mailbox
- `worker/tidy.py` finds the chats, plans, types and checks (`--dry-run` prints the plan and types nothing; `--self <chat id>` says what one chat lacks; `--mail <chat id>` gives one chat its share of the running `/tidy`)
- `tests/test_tidy.py` checks the safety rules: `python3 -I tests/test_tidy.py`

## License

MIT
