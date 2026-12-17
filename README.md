# tidy

tidy gives every Claude Code chat a name that says what it is doing, and its own colour. New chats name themselves after Claude's 2nd reply, and `/tidy` names and colours every open chat that has none, at once. Click the ✦ beside a chat's name to see what it is working on and pick a better name.

![A Claude Code chat that tidy named "Spring houseplant sale email" and coloured blue, with the ✦ panel open beside it: what was asked, where it stands, what waits on you, what is next, and three names to pick from](docs/panel.png)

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

- **Names** come from Sonnet, which reads the chat (your first messages and Claude's first replies, the latest ones, and Claude Code's own title) and says what it is making or doing, in 1 to 7 words: "Spring sale invite email", "Checkout retry bug fix", not just "Spring sale". It fixes a name your voice typing misheard when the chat spells it right elsewhere. If Sonnet does not answer, the name is a short form of Claude Code's own title. Names are kept unique across open chats.
- **Colours** are the eight `/color` choices, least-used first, random between equals, so open chats look different.

## New chats tidy themselves

You do not have to type anything for new chats. Once Claude has given a chat its **2nd reply**, a chat that has no name or no colour gives itself the missing ones, using the same rules (Sonnet's name, kept unique; the least-used colour). One-question chats are left as they are. The name costs one small Sonnet call (about 1,500 words in, a few words out, about 3 seconds), on the chat's own login. You will see two short lines in that chat, as if you had typed them: `/rename <name>` and `/color <colour>`.

![The same chat twice. After Claude's 1st reply it has no name and no colour. After the 2nd reply tidy has run /rename Duplicate Stripe webhook question and /color purple, and the name shows on the prompt line with a ✦ at its end](docs/new-chat.png)

After `/clear` the chat is about something new. Claude Code carries the old name over; if tidy chose that name, the chat names itself again after the new conversation's 2nd reply. A name you typed with `/rename` or picked in the ✦ panel stays through `/clear`. Tidy keeps a list of the names it chose (one small file per conversation in `~/.claude/tidy/given/`); names it gave before 0.6.3 are not on it, so those stay too.

Why after the 2nd reply and not at the start: a chat usually starts with a question, not a project name; by the 2nd reply there is enough to say what it is doing. To change the number, edit `AFTER_REPLIES` in `hooks/register.tsx`.

## What is this chat? Click ✦

A chat with a name and a colour shows a small ✦ joined to its name on the prompt's top line (`── ✦ Spring houseplant sale email ─`). Click it for what that chat is about, read by Sonnet (the picture at the top of this page):

- **Asked**: what you asked for, in a sentence.
- **Building**: the thing being made, when that says more than the ask.
- **Now**: where it stands, with Claude (working, waiting on you, or done) and each helper agent it has running, live.
- **On you**: what waits on you (a question, a choice, a yes).
- **Next**: what is left after that.
- **Rename to**: three names that fit; click one to rename the chat.

Click ✦ again to close it. The keyboard stays in your prompt. Opening it again within a few minutes, with nothing new in the chat, shows the same read at once.

It always opens on the side. Claude Code seats a panel a plugin opens on a click only in a window at least 144 columns wide, unless you have opened that panel yourself before. So the very first time in a narrower window a row shows above the prompt with **Open the side panel**: press it once, and from then on ✦ opens the panel straight away, in every chat. Closing the panel with Claude Code's own ✕ (the grey bar on top) resets that; closing it with ✦ doesn't.

**Make it yours** in `/config` (search "panel"): *Panel sections* picks which of `asked, building, now, on_you, next, rename` show, in your order; *Your own panel sections* adds questions Sonnet answers too, as `Title: question`, several split by `|` (`Risks: what could go wrong? | Cost: what has this cost so far?`).

Why a ✦ and not the name itself: Claude Code draws the name and keeps clicks on it; the line right beside it is free. A very long name gets its ✦ at the right end instead. The ✦ needs the fullscreen layout (`"tui": "fullscreen"` in settings), as clicks do.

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

On macOS with Terminal and Claude Code 2.1.337: typed into a chat in the middle of a reply, `/tidy` ran at once (the reply was still going), its first run named 2 chats and coloured 7: eight of those changes landed within 6 seconds, and the last waited for a chat with a message queued and went in when that chat finished. Chats with text half-typed or a question open were left alone. A new test chat (tidy 0.4.0, which waited for the 3rd reply) had no name or colour after replies 1 and 2, named and coloured itself right after reply 3, and its Claude carried on without remarking on it. The tests break each safety rule on purpose and fail when it is gone.

On Claude Code 2.1.339, in a hidden test terminal: a new chat named itself "Goa trip plan for four friends" right after its 2nd reply; clicking ✦ opened the side panel; at 135 columns the one-time row opened it, and after that ✦ opened it straight away; picking a name renamed the chat and the ✦ followed. Sonnet's names for 18 real chats were checked by hand against the old short forms.

Outside Terminal, on Claude Code 2.1.332 (tidy 0.5.0, before Sonnet names and the ✦): a chat in a tmux session, loaded with this plugin, named and coloured itself (`/rename Terminal mailbox`, `/color orange`) within 3 seconds of a run, and the run counted both as done.

On older Claude Code (8 Dec, tidy 0.6.1): its tests pass unchanged on 2.1.333, 2.1.335, 2.1.336 and 2.1.337. On 2.1.333, in a hidden test terminal 135 columns wide, a new chat named itself "Goa weekend beach and stay" right after its 2nd reply and took a colour; clicking ✦ opened the side panel (Asked, Now, On you, Next, Rename to); picking a name renamed the chat.

On Claude Code's stable release (9 Dec, tidy 0.6.2, 2.1.332): tests pass on 2.1.332 and 2.1.340. On 2.1.332, in a hidden test terminal 135 columns wide, a new chat named itself ("Goa weekend beach picks") after its 2nd reply and took a colour; ✦ opened the side panel; clicking a suggested name renamed the chat; typing `/clear` reached tidy (checked with a marker file, on 2.1.340 too). After `/clear` and a new topic, a chat tidy had named took a new name ("Black cat name pick" became "First marathon tips"), and a name typed with `/rename` stayed, on 2.1.332 and 2.1.340 (tidy 0.6.3).

## Needs

- macOS. Terminal tabs are typed into through AppleScript; chats in any other terminal set their own name and colour (see above)
- Claude Code 2.1.332 or later: the stable release works, not only the newest. On 2.1.332 the panel's **Now** can say working or done but not that Claude waits on you, and Sonnet's replies come without Claude Code's structured-output check (tidy reads them either way). Update with `claude update`. On 2.1.333 to 2.1.336, a click on a suggested name can now and then be missed while the panel redraws (click again), and on 2.1.332 and 2.1.333 a chat that turns tidy on after it started may need a restart to get it.
- `python3` (Homebrew or the Xcode command line tools)
- For the ✦: Claude Code's fullscreen layout (`"tui": "fullscreen"` in settings), as clicks need it

The first run may ask macOS to let Terminal control Terminal; allow it.

## Files

- `hooks/register.tsx` registers `/tidy`, asks Sonnet for names, starts the worker, shows the notes, tidies a chat after its 2nd reply, takes the chat's share from the mailbox, draws the ✦ and the panel
- `hooks/namer.ts` the prompt Sonnet gets and what is done with its answer; where the ✦ goes
- `hooks/chip.tsx` the ✦ itself, which hears the click
- `worker/tidy.py` finds the chats, reads what the namer needs, plans, types and checks (`--dry-run` prints the plan and types nothing; `--self <chat id>` says what one chat lacks; `--context <chat id>` what Sonnet reads; `--mail <chat id>` gives one chat its share of the running `/tidy`)
- `tests/test_tidy.py` checks the safety rules and what the namer reads: `python3 -I tests/test_tidy.py`
- `tests/tidy.test.tsx` checks naming after the 2nd reply, the ✦, the one-time row, the side panel, renaming and the panel settings: `claude plugin test .`
- `docs/` the pictures on this page: real tidy screens (Claude Code 2.1.351, tidy 0.6.3) from test chats on made-up conversations

## License

MIT
