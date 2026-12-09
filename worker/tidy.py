#!/usr/bin/env -S python3 -I
"""/tidy worker: a short name and a /color for every open Claude Code chat.

A chat that already has a name keeps it (a /rename, --name, or an earlier tidy), and a
chat that already has a colour keeps it (/color default counts as a choice). Only the
missing ones are filled in.

How: Claude Code's own /rename and /color are typed into that chat's Terminal tab
(AppleScript `do script`, the tab found by its tty at the moment of typing). Both are
built-in "immediate" commands, so they apply at once even while the chat is busy.
Typing happens only when Claude is the tab's foreground program and its input box is
the bottom-most thing on screen and empty on two reads a second apart: never over
half-typed text, never into a question or a permission dialog. A chat that is not
ready is tried again every 15 s for 10 minutes.

A chat outside Terminal (Ghostty, iTerm, tmux, an editor) is never typed into: its
share goes in a mailbox file for the run, and the tidy plugin in that chat sets it
with the same /rename and /color once the chat is idle.

Names: Sonnet reads the chat (its first messages, the latest ones) and names what is
being made or done, 1 to 7 words; the plugin makes that call and hands the names in
(--names). Without one, a short form of Claude's own title. Unique among the open chats.
Colours: the least-used of the eight among the open chats, random between equals.

  tidy.py --detach      plan, print one line, do the typing in the background
  tidy.py --dry-run     print the plan only, type nothing
  tidy.py --self <id>   what that one chat lacks, as JSON (the chat then sets it itself)
  tidy.py --mail <id>   that chat's share of the running /tidy, as JSON (it sets it itself)
  tidy.py --where       the mailbox file's path
  tidy.py --busy        "busy" while a /tidy run is going, else "free"
  tidy.py --context <id>  what that chat is about, for the namer, as JSON
  tidy.py --label <id>  that chat's name and colour, as JSON
  tidy.py --unnamed     every open chat with no name, each with its context, as JSON
  tidy.py --detach --names <file>   as --detach, with the names in that file ({id: name})

A chat with the mailbox watcher leaves an empty file named after itself in seen/ (next
to the mailbox) as soon as it sees a run's mailbox, busy or not. A chat that leaves none
(opened before this version, not reloaded) is not waited for.
"""
import glob
import json
import os
import random
import re
import shutil
import signal
import subprocess
import sys
import time

CONFIG = os.path.expanduser(os.environ.get("CLAUDE_CONFIG_DIR") or "~/.claude")
PROJECTS = os.path.join(CONFIG, "projects")
STATE = os.path.join(CONFIG, "tidy")
STATUS = os.path.join(STATE, "last.json")
LOCK = os.path.join(STATE, "run.lock")
LOG = os.path.join(STATE, "log.txt")
MAILBOX = os.path.join(STATE, "mailbox.json")
OSA = "/usr/bin/osascript"
PS = "/bin/ps"

COLOURS = ["red", "blue", "green", "yellow", "purple", "orange", "pink", "cyan"]
TAIL = 4 * 1024 * 1024
RETRY_FOR = 600
RETRY_EVERY = 15
VERIFY_FOR = 5.0
SETTLE = 1.0     # two empty reads this far apart before typing
MAX_TYPES = 2    # never type the same command into one chat more than twice
MAX_FOOTER = 12  # lines Claude Code draws under its input box (mode line, agents)
ANSWER_FOR = 10  # a mailbox chat that has not said it watches the mailbox is given up on at the first look after this (~15 s)

RULE_EDGE = re.compile(r"^\s*[─━]{3}.*[─━]\s*$")
DIALOG = re.compile(r"^\s*(\d+\.|[›>»])\s|Do you want|Esc to cancel|Enter to (confirm|select)")
# Grey hints Claude Code shows in an EMPTY box (not anyone's typing).
HINTS = {"Press up to edit queued messages"}


class _Rule:
    """A border of the input box: a line of ─, maybe with the chat's name set in it (── billing ─)."""

    @staticmethod
    def match(line):
        return bool(RULE_EDGE.match(line)) and sum(ch in "─━" for ch in line) >= 8  # a long name leaves few


RULE = _Rule()


# ---------- names ----------

MAX = 18  # ten tabs side by side show about 20 characters each
SKIP = {
    "a", "an", "the", "and", "or", "of", "for", "to", "with", "on", "in",
    "at", "by", "from", "into", "about", "via", "vs", "&", "-", "+",
}


def shorten(title, limit=MAX):
    """Keep the leading meaningful words of a title, at most `limit` characters."""
    words = [w for w in title.split() if w.lower().strip(",:;") not in SKIP]
    name = ""
    for word in words:
        word = word.strip(",:;")
        candidate = f"{name} {word}".strip()
        if len(candidate) > limit:
            break
        name = candidate
    if not name and words:
        return words[0][: limit - 1] + "…"
    kept = name.split()
    if len(kept) == 1 and len(words) > 1 and len(f"{name} {words[1]}") <= limit + 6:
        name = f"{name} {words[1]}"  # one word says too little; the tab trims the end
    return name


def clean_name(name):
    return re.sub(r'[\x00-\x1f"\\]', "", name).strip()


def unique_name(title, taken):
    """A short name for `title` that no other open chat has (Claude Code refuses duplicates)."""
    low = {t.lower() for t in taken}
    for limit in (MAX, MAX + 10):
        name = clean_name(shorten(title, limit))
        if name and name.lower() not in low:
            return name
    base = clean_name(shorten(title))
    if not base:
        return ""
    for n in range(2, 10):
        if f"{base} {n}".lower() not in low:
            return f"{base} {n}"
    return ""


def given_name(name, taken):
    """The namer's name, cleaned, made unique among `taken`; "" if there is none."""
    name = clean_name(name or "")[:80].strip()
    if not name:
        return ""
    low = {t.lower() for t in taken}
    if name.lower() not in low:
        return name
    for n in range(2, 10):
        if f"{name} {n}".lower() not in low:
            return f"{name} {n}"
    return ""


# ---------- reading ----------

def run(argv, timeout=15):
    try:
        return subprocess.run(argv, capture_output=True, text=True, timeout=timeout).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def find_claude():
    for c in (shutil.which("claude"), "~/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"):
        if c and os.access(os.path.expanduser(c), os.X_OK):
            return os.path.expanduser(c)
    return "claude"


CLAUDE = find_claude()


def agents():
    """Open interactive chats: {sessionId: {pid, status, ...}}."""
    try:
        rows = json.loads(run([CLAUDE, "agents", "--json"]) or "[]")
    except ValueError:
        return {}
    return {r["sessionId"]: r for r in rows if r.get("kind") == "interactive" and r.get("sessionId")}


def proc(pid):
    """(tty, is the foreground program of that tty) for a process."""
    out = run([PS, "-o", "tty=,stat=", "-p", str(pid)]).split()
    if len(out) < 2 or out[0] in ("??", "-"):
        return None, False
    return f"/dev/{out[0]}", "+" in out[1]


def transcript(sid):
    hits = glob.glob(os.path.join(PROJECTS, "*", f"{sid}.jsonl"))
    return hits[0] if hits else None


def chat_state(sid):
    """(name it was given, Claude's own title, colour) from the end of its transcript."""
    path = transcript(sid)
    custom = title = colour = None
    if path:
        try:
            with open(path, "rb") as f:
                f.seek(0, os.SEEK_END)
                f.seek(max(0, f.tell() - TAIL))
                chunk = f.read().decode("utf-8", "replace")
        except OSError:
            chunk = ""
        for line in chunk.splitlines():
            if '"type":"custom-title"' in line or '"type":"ai-title"' in line or '"type":"agent-color"' in line:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue  # the first line of a tail read can be cut
                if e.get("type") == "custom-title" and e.get("customTitle"):
                    custom = e["customTitle"]
                elif e.get("type") == "ai-title" and e.get("aiTitle"):
                    title = e["aiTitle"]
                elif e.get("type") == "agent-color" and e.get("agentColor"):
                    colour = e["agentColor"]
        side = os.path.join(os.path.dirname(path), sid, "custom-title.json")
        try:
            with open(side) as f:
                custom = json.load(f).get("customTitle") or custom
        except (OSError, ValueError):
            pass
    return custom, title, colour


def cleared_from(path):
    """The conversation a /clear started this one from (its id), or None. Claude Code writes a
    "derived-from" line near the top of the new conversation."""
    try:
        with open(path, "rb") as f:
            head = f.read(64 * 1024).decode("utf-8", "replace")
    except OSError:
        return None
    for line in head.splitlines():
        if "derived-from" not in line:
            continue
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if not isinstance(e, dict) or e.get("type") != "derived-from" or not isinstance(e.get("sessions"), list):
            continue
        for d in e["sessions"]:
            if isinstance(d, dict) and d.get("via") == "clear" and isinstance(d.get("id"), str):
                return d["id"]
    return None


def given_dir():
    return os.path.join(os.path.dirname(MAILBOX), "given")


def record_given(sid, name):
    """Note the name tidy itself chose for this conversation (one small file per conversation)."""
    if not re.fullmatch(r"[0-9A-Za-z_-]{8,64}", sid or "") or not name:
        return
    try:
        os.makedirs(given_dir(), exist_ok=True)
        tmp = os.path.join(given_dir(), f".{sid}.tmp")
        with open(tmp, "w") as f:
            f.write(name)
        os.replace(tmp, os.path.join(given_dir(), sid))
    except OSError:
        pass


def tidy_gave(sid):
    try:
        with open(os.path.join(given_dir(), sid)) as f:
            return f.read().strip() or None
    except OSError:
        return None


def side_title(path, sid):
    """(name, who set it) from the conversation's custom-title.json, or (None, None)."""
    try:
        with open(os.path.join(os.path.dirname(path), sid, "custom-title.json")) as f:
            e = json.load(f)
    except (OSError, ValueError):
        return None, None
    if not isinstance(e, dict):
        return None, None
    return e.get("customTitle"), e.get("by")


def stale_name(sid):
    """A name /clear carried over from one tidy chose for an earlier conversation.

    On /clear Claude Code copies the old name into the new conversation ("by": "carried" in its
    custom-title.json). The new conversation is about something new, so a name tidy chose counts
    as none there and the chat names itself again. Any other name (typed, picked in the panel,
    set by a hook, or given before tidy kept its list) stays. Claude Code's own "by" cannot tell
    these apart: tidy's typed /tidy runs read as "user", panel picks as "command".
    Udayan, 9 Dec 2026: "yes" to fixing "after /clear and a new topic, the chat takes its old name back".
    """
    path = transcript(sid)
    if not path:
        return False
    name, by = side_title(path, sid)
    if by != "carried" or not name:
        return False
    seen = {sid}
    while len(seen) < 8:
        old = cleared_from(path)
        if not old or old in seen:
            return False
        seen.add(old)
        if tidy_gave(old) == name:
            return True
        path = transcript(old)
        if not path:
            return False
        old_name, old_by = side_title(path, old)
        if old_by != "carried" or old_name != name:
            return False  # where the name started, and tidy did not choose it there
    return False


HEAD = 8 * 1024 * 1024  # how far into a chat to look for its first messages
NOISE = ("<command-", "<local-command", "<task-notification", "<system-reminder", "Caveat:",
         "[Request interrupted", "<bash-", "<user-memory-input")
REMINDER = re.compile(r"<system-reminder>.*?</system-reminder>", re.S)


def said(e):
    """What the person typed in a transcript row, or None for anything else (tools, notices, commands).

    A message he sends while Claude is mid-reply is kept as a queued-command attachment."""
    a = e.get("attachment") if e.get("type") == "attachment" else None
    if isinstance(a, dict):
        if a.get("type") != "queued_command" or (a.get("origin") or {}).get("kind") != "human":
            return None
        text = a.get("prompt")
        text = REMINDER.sub("", text).strip() if isinstance(text, str) else ""
        return text if text and not text.startswith(NOISE) else None
    if e.get("type") != "user" or e.get("isMeta") or e.get("isCompactSummary") or e.get("toolUseResult"):
        return None
    c = (e.get("message") or {}).get("content")
    if isinstance(c, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in c):
            return None
        c = "\n".join(b.get("text", "") for b in c if isinstance(b, dict) and b.get("type") == "text")
    if not isinstance(c, str):
        return None
    c = REMINDER.sub("", c).strip()
    if not c or c.startswith(NOISE):
        return None
    return c


def wrote(e):
    """Claude's own words in a transcript row (no tool calls), or None."""
    if e.get("type") != "assistant":
        return None
    c = (e.get("message") or {}).get("content")
    if not isinstance(c, list):
        return None
    text = "\n".join(b.get("text", "") for b in c if isinstance(b, dict) and b.get("type") == "text").strip()
    return text or None


def cut(text, n):
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= n else text[: n - 1] + "…"


def chat_context(sid, first_n=3, recent_n=6, claude_n=3):
    """What the namer reads: his first messages and Claude's first replies, his latest messages and
    Claude's latest replies, and Claude's own title for the chat."""
    path = transcript(sid)
    custom, title, colour = chat_state(sid)
    out = {"first": [], "replies": [], "recent": [], "claude": [], "title": title, "name": custom, "colour": colour}
    if not path:
        return out
    try:
        with open(path, "rb") as f:
            for raw in f:
                if f.tell() > HEAD or (len(out["first"]) >= first_n and len(out["replies"]) >= 2):
                    break
                if b'"type":"user"' not in raw and b'"type":"assistant"' not in raw and b'"queued_command"' not in raw:
                    continue
                try:
                    e = json.loads(raw)
                except ValueError:
                    continue
                text = said(e)
                if text and len(out["first"]) < first_n:
                    out["first"].append(cut(text, 2500))
                    continue
                text = wrote(e)
                if text and len(out["replies"]) < 2:
                    out["replies"].append(cut(text, 500))  # Claude's first words: often the right spelling
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - TAIL))
            chunk = f.read().decode("utf-8", "replace")
    except OSError:
        return out
    mine, theirs = [], []
    for line in chunk.splitlines():
        if '"type":"user"' not in line and '"type":"assistant"' not in line and '"queued_command"' not in line:
            continue
        try:
            e = json.loads(line)
        except ValueError:
            continue
        t = said(e)
        if t:
            mine.append(cut(t, 600))
            continue
        t = wrote(e)
        if t:
            theirs.append(t)
    seen = {cut(t, 600) for t in out["first"]}
    mine = [t for i, t in enumerate(mine) if i == 0 or t != mine[i - 1]]  # a message stored twice
    out["recent"] = [t for t in mine[-recent_n:] if t not in seen]
    # Claude's last reply says where things stand and what it asked him: keep more of it.
    last = theirs[-claude_n:]
    out["claude"] = [cut(t, 500) for t in last[:-1]] + [cut(t, 1500) for t in last[-1:]]
    return out


# One script for both jobs, the tab looked up by its tty each time (tabs move and close).
TAB_SCRIPT = '''on run argv
set want to item 1 of argv
tell application "Terminal"
repeat with w in windows
set wid to id of w
repeat with i from 1 to count of tabs of w
if tty of tab i of window id wid is want then
if (count of argv) is 1 then return contents of tab i of window id wid
do script (item 2 of argv) in tab i of window id wid
return "TYPED"
end if
end repeat
end repeat
end tell
return "NO-TAB"
end run'''


def terminal_running():
    """This user's Terminal is open (another login's Terminal would not answer ours)."""
    return any(line.endswith("/Terminal.app/Contents/MacOS/Terminal") for line in run([PS, "-xo", "comm="]).splitlines())


def terminal_ttys():
    """Every tty that has a Terminal tab; none, without opening Terminal, when it is not running."""
    if not terminal_running():
        return set()
    script = '''tell application "Terminal"
set out to ""
repeat with w in windows
repeat with i from 1 to count of tabs of w
set out to out & (tty of tab i of w) & linefeed
end repeat
end repeat
return out
end tell'''
    return set(run([OSA, "-e", script]).split())


def screen(tty):
    out = run([OSA, "-e", TAB_SCRIPT, tty])
    return None if out.strip() == "NO-TAB" else out


def type_into(tty, text):
    return run([OSA, "-e", TAB_SCRIPT, tty, text]).strip() == "TYPED"


def box_is_empty(text):
    """True only when Claude's input box is the bottom-most thing on screen and holds nothing.

    The box is a line starting with ❯ between two rules. The LAST ❯ on screen must be
    that box (a dialog's own ❯ further down means a question is open), and under it
    may only come Claude's short footer, nothing that looks like a dialog.
    """
    if not text:
        return False
    lines = text.rstrip("\n").split("\n")
    prompts = [i for i, line in enumerate(lines) if line.lstrip().startswith("❯")]
    if not prompts:
        return False
    p = prompts[-1]
    if p == 0 or not RULE.match(lines[p - 1]):
        return False
    body = [lines[p].lstrip()[1:]]
    q = p + 1
    while q < len(lines) and not RULE.match(lines[q]):
        body.append(lines[q])
        q += 1
    if q >= len(lines):
        return False  # no closing rule: not the box
    footer = [line for line in lines[q + 1:] if line.strip()]
    if len(footer) > MAX_FOOTER or any(DIALOG.search(line) for line in footer):
        return False
    typed = " ".join(b.replace(" ", " ").strip() for b in body).strip()
    return not typed or typed in HINTS


def ready(act):
    """Claude in front in that tab, box empty now and still empty a moment later."""
    _, front = proc(act["pid"])
    if not front or not box_is_empty(screen(act["tty"])):
        return False
    time.sleep(SETTLE)
    return box_is_empty(screen(act["tty"]))


# ---------- deciding ----------

def pick_colours(used, count, rng=random):
    """`count` colours, each the least used so far (open chats included), random between equals."""
    tally = {c: 0 for c in COLOURS}
    for c in used:
        if c in tally:
            tally[c] += 1
    out = []
    for _ in range(count):
        low = min(tally.values())
        c = rng.choice([k for k, v in tally.items() if v == low])
        tally[c] += 1
        out.append(c)
    return out


def open_chats(live=None):
    """Every open interactive chat with its name, Claude's title, colour and tty."""
    live = agents() if live is None else live
    chats = []
    for sid, a in live.items():
        tty, _ = proc(a.get("pid"))
        custom, title, colour = chat_state(sid)
        chats.append({"sid": sid, "pid": a.get("pid"), "tty": tty, "custom": custom, "title": title,
                      "stale": bool(custom) and stale_name(sid),
                      "colour": colour, "label": custom or (shorten(title) if title else a.get("name") or sid[:8])})
    return chats


def self_plan(sid, rng=random):
    """For one chat that tidies itself: {"rename": name, "color": colour}, only what it lacks.

    Used after the chat's own reply (no typing into tabs, works in any terminal).
    A chat that is not an open interactive one (a script, a bot run) gets nothing.
    """
    chats = open_chats()
    me = next((c for c in chats if c["sid"] == sid), None)
    if not me:
        return {}
    others = [c for c in chats if c["sid"] != sid]
    out = {}
    if not me["custom"] or me["stale"]:
        # The short form of Claude's own title, the fallback when the namer does not answer;
        # "" while Claude has not titled the chat yet (the namer may still name it).
        out["rename"] = unique_name(me["title"], [c["custom"] for c in others if c["custom"]]) if me["title"] else ""
    if not me["colour"]:
        out["color"] = pick_colours([c["colour"] for c in others if c["colour"]], 1, rng)[0]
    return out


def make_plan(rng=random, names=None):
    """What to set where. Returns (actions, notes, open chats).

    A chat in a Terminal tab is typed into ("tab"); any other gets its share by mailbox.
    `names` ({id: name}) are the namer's; a chat it has none for gets the short form of
    Claude's own title.
    """
    names = names or {}
    ttys = terminal_ttys()
    actions, notes = [], []
    chats = open_chats()
    used = [c["colour"] for c in chats if c["colour"]]
    taken = [c["custom"] for c in chats if c["custom"]]
    for c in chats:
        c["via"] = "tab" if c["tty"] in ttys else "mailbox"
    left_alone = [c for c in chats if not c["tty"]]
    for c in left_alone:
        if not c["custom"] or c["stale"] or not c["colour"]:
            notes.append(f"{c['label']}: not in a terminal, left alone")
    chats = [c for c in chats if c["tty"]]
    for c in chats:
        if c["custom"] and not c["stale"]:
            continue
        name = given_name(names.get(c["sid"]), taken) or (unique_name(c["title"], taken) if c["title"] else "")
        if not name:
            notes.append(f"{c['label']}: no usable title from Claude yet, not renamed")
            continue
        taken.append(name)
        actions.append({"sid": c["sid"], "pid": c["pid"], "tty": c["tty"], "cmd": "rename",
                        "value": name, "label": c["label"], "via": c["via"]})
    need = [c for c in chats if not c["colour"]]
    for c, colour in zip(need, pick_colours(used, len(need), rng)):
        actions.insert(len([a for a in actions if a["cmd"] == "color"]), {"sid": c["sid"], "pid": c["pid"], "tty": c["tty"], "cmd": "color",
                        "value": colour, "label": c["label"], "via": c["via"]})
    return actions, notes, len(chats)


# ---------- mailbox (chats outside Terminal) ----------

def seen_dir():
    return os.path.join(os.path.dirname(MAILBOX), "seen")


def watching(sid):
    """That chat has seen this run's mailbox: it has the watcher, so it is worth waiting for."""
    return bool(re.fullmatch(r"[0-9A-Za-z_-]{8,64}", sid)) and os.path.exists(os.path.join(seen_dir(), sid))


def post_mail(actions, until):
    """Leave each mailbox chat its share of this run, readable until `until`."""
    chats = {}
    for a in actions:
        if a.get("via") == "mailbox":
            chats.setdefault(a["sid"], {})[a["cmd"]] = a["value"]
    os.makedirs(os.path.dirname(MAILBOX), exist_ok=True)
    shutil.rmtree(seen_dir(), ignore_errors=True)  # only this run's answers count
    tmp = MAILBOX + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"until": until, "chats": chats}, f)
    os.replace(tmp, MAILBOX)


def clear_mail():
    try:
        os.remove(MAILBOX)
    except OSError:
        pass
    shutil.rmtree(seen_dir(), ignore_errors=True)


def mail_plan(sid):
    """This chat's share of the running /tidy, less anything it has set meanwhile."""
    if not re.fullmatch(r"[0-9A-Za-z_-]{8,64}", sid):
        return {}
    try:
        with open(MAILBOX) as f:
            box = json.load(f)
    except (OSError, ValueError):
        return {}
    if not isinstance(box, dict) or time.time() > float(box.get("until") or 0):
        return {}
    share = (box.get("chats") or {}).get(sid) or {}
    if not share:
        return {}
    custom, _, colour = chat_state(sid)
    out = {}
    if isinstance(share.get("rename"), str) and (not custom or stale_name(sid)):
        out["rename"] = clean_name(share["rename"])
    if share.get("color") in COLOURS and not colour:
        out["color"] = share["color"]
    return out


# ---------- typing ----------

def landed(act):
    end = time.time() + VERIFY_FOR
    while time.time() < end:
        custom, _, colour = chat_state(act["sid"])
        if act["cmd"] == "rename" and custom == act["value"]:
            return True
        if act["cmd"] == "color" and colour == act["value"]:
            return True
        time.sleep(0.5)
    return False


def describe(act):
    return f"{act['label']}: {'name' if act['cmd'] == 'rename' else 'colour'} {act['value']}"


def gave_up(act):
    if act["via"] == "tab":
        return "never free: busy typing, a question on screen, or not taking it"
    if watching(act["sid"]):
        return "the chat did not set it: busy all along, or it did not take"
    return "that chat needs /reload-plugins or a restart to take it"


def execute(actions, log=print):
    done, skipped = [], []
    pending = [dict(a, typed=0) for a in actions]
    dropped = []  # mailbox chats given up on early; one may still set its share before the end
    begun = time.time()
    end = begun + RETRY_FOR
    while pending:
        live, left = agents(), []
        for act in pending:
            what = describe(act)
            if not live:
                left.append(act)  # the chat list did not load this round: look again, drop no one
                continue
            if act["sid"] not in live:
                skipped.append(f"{what} (chat closed)")
                continue
            custom, _, colour = chat_state(act["sid"])
            if act["via"] == "mailbox" and (custom if act["cmd"] == "rename" else colour) == act["value"]:
                done.append(what)
                log(f"{time.strftime('%H:%M:%S')} done {what}")
                continue
            if (act["cmd"] == "rename" and custom and not stale_name(act["sid"])) or (act["cmd"] == "color" and colour):
                continue  # someone named or coloured it meanwhile: theirs stands
            if act["via"] == "mailbox":
                if not watching(act["sid"]) and time.time() - begun >= ANSWER_FOR:
                    dropped.append(act)
                    continue
                left.append(act)  # the chat sets it itself; wait for it
                continue
            if act["typed"] >= MAX_TYPES:
                skipped.append(f"{what} (typed twice, did not take)")
                continue
            if not ready(act):
                left.append(act)
                continue
            if not type_into(act["tty"], f"/{act['cmd']} {act['value']}"):
                skipped.append(f"{what} (its tab is gone)")
                continue
            act["typed"] += 1
            if landed(act):
                done.append(what)
                log(f"{time.strftime('%H:%M:%S')} done {what}")
            else:
                left.append(act)
        pending = left
        if pending and time.time() >= end:
            skipped += [f"{describe(a)} ({gave_up(a)})" for a in pending]
            break
        if pending:
            time.sleep(RETRY_EVERY)
    for act in dropped:
        custom, _, colour = chat_state(act["sid"])
        if (custom if act["cmd"] == "rename" else colour) == act["value"]:
            done.append(describe(act))
        else:
            skipped.append(f"{describe(act)} ({gave_up(act)})")
    for act in actions:
        if act["cmd"] == "rename" and describe(act) in done:
            record_given(act["sid"], act["value"])  # tidy chose it: after /clear it is replaced
    return done, skipped


# ---------- running ----------

def write_status(**fields):
    os.makedirs(STATE, exist_ok=True)
    tmp = STATUS + ".tmp"
    with open(tmp, "w") as f:
        json.dump(fields, f)
    os.replace(tmp, STATUS)


def lock_is_live():
    try:
        age = time.time() - os.path.getmtime(LOCK)
        pid = int(open(LOCK).read().strip() or 0)
    except (OSError, ValueError):
        return False
    if age > RETRY_FOR + 180 or pid <= 0:
        return False  # left behind by a run that was killed (or a restart reused its number)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def take_lock():
    """Atomically become the one run; False if another run is live."""
    os.makedirs(STATE, exist_ok=True)
    for _ in range(2):
        try:
            fd = os.open(LOCK, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        except FileExistsError:
            if lock_is_live():
                return False
            try:
                os.remove(LOCK)
            except OSError:
                pass
            continue
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        return True
    return False


def drop_lock():
    try:
        os.remove(LOCK)
    except OSError:
        pass


def summary_line(actions, total):
    names = sum(a["cmd"] == "rename" for a in actions)
    colours = sum(a["cmd"] == "color" for a in actions)
    if not actions:
        return f"Nothing to do: all {total} open chats already have a name and a colour."
    parts = []
    if names:
        parts.append(f"naming {names}")
    if colours:
        parts.append(f"colouring {colours}")
    return f"{' and '.join(parts).capitalize()} of your {total} open chats in the background."


def final_line(done, skipped):
    line = f"Tidy finished: {len(done)} set"
    if done:
        line += " (" + "; ".join(done) + ")"
    if skipped:
        line += ". Not done: " + "; ".join(skipped)
    return line + "."


def main():
    args = sys.argv[1:]
    if "--self" in args:
        i = args.index("--self")
        sid = args[i + 1] if i + 1 < len(args) else ""
        if not re.fullmatch(r"[0-9A-Za-z_-]{8,64}", sid):
            print("{}")
            return 0
        if not agents():
            return 3  # Claude Code's list of chats did not load: try again later, decide nothing
        print(json.dumps(self_plan(sid)))
        return 0
    if "--mail" in args:
        i = args.index("--mail")
        print(json.dumps(mail_plan(args[i + 1] if i + 1 < len(args) else "")))
        return 0
    if "--gave" in args:
        i = args.index("--gave")
        record_given(args[i + 1] if i + 1 < len(args) else "", args[i + 2] if i + 2 < len(args) else "")
        return 0
    if "--where" in args:
        print(MAILBOX)
        return 0
    if "--busy" in args:
        print("busy" if lock_is_live() else "free")
        return 0
    if "--context" in args:
        i = args.index("--context")
        sid = args[i + 1] if i + 1 < len(args) else ""
        if not re.fullmatch(r"[0-9A-Za-z_-]{8,64}", sid):
            print("{}")
            return 0
        ctx = chat_context(sid)
        ctx["taken"] = [c["custom"] for c in open_chats() if c["custom"] and c["sid"] != sid]
        print(json.dumps(ctx))
        return 0
    if "--label" in args:
        i = args.index("--label")
        sid = args[i + 1] if i + 1 < len(args) else ""
        ok = re.fullmatch(r"[0-9A-Za-z_-]{8,64}", sid)
        custom, _, colour = chat_state(sid) if ok else (None, None, None)
        # stale: a name /clear carried over, which the chat replaces with one of its own
        print(json.dumps({"name": custom or "", "colour": colour or "", "stale": bool(ok and custom and stale_name(sid))}))
        return 0
    if "--unnamed" in args:
        chats = open_chats()
        taken = [c["custom"] for c in chats if c["custom"]]
        print(json.dumps({"taken": taken, "chats": [dict(chat_context(c["sid"]), sid=c["sid"])
                                                    for c in chats if (not c["custom"] or c["stale"]) and c["tty"]]}))
        return 0
    names = {}
    if "--names" in args:
        i = args.index("--names")
        try:
            with open(args[i + 1]) as f:
                got = json.load(f)
            os.remove(args[i + 1])  # this run's own file, read once
            names = {k: v for k, v in got.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(got, dict) else {}
        except (IndexError, OSError, ValueError):
            names = {}
    if "--dry-run" in args:
        actions, notes, total = make_plan(names=names)
        print(summary_line(actions, total))
        for a in actions:
            print(f"  {a['label']} ({a['tty'] if a['via'] == 'tab' else 'by mailbox'}): /{a['cmd']} {a['value']}")
        for n in notes:
            print(f"  note: {n}")
        return 0
    if not take_lock():
        print("Tidy is already running; it will finish on its own.")
        print(f"status={STATUS}")
        return 0
    try:
        actions, notes, total = make_plan(names=names)
        started = time.time()
        line = summary_line(actions, total)
        write_status(started=started, finished=None if actions else started, line=None)
        if any(a["via"] == "mailbox" for a in actions):
            post_mail(actions, until=started + RETRY_FOR)
        print(line)
        print(f"status={STATUS}", flush=True)
    except BaseException:
        clear_mail()
        drop_lock()
        raise
    if not actions:
        drop_lock()
        return 0
    if "--detach" in args:
        sys.stdout.flush()
        sys.stderr.flush()
        if os.fork() > 0:
            os.wait()
            return 0
        os.setsid()
        if os.fork() > 0:
            os._exit(0)
        out = os.open(LOG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
        nul = os.open(os.devnull, os.O_RDONLY)
        os.dup2(nul, 0)
        os.dup2(out, 1)
        os.dup2(out, 2)
        with open(LOCK, "w") as f:
            f.write(str(os.getpid()))  # the lock now names the process doing the work
    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, lambda *_: sys.exit(1))
    line = "Tidy stopped before it finished."
    done, skipped = [], []
    try:
        print(f"{time.strftime('%H:%M:%S')} plan: " + json.dumps(actions), flush=True)
        done, skipped = execute(actions, log=lambda s: print(s, flush=True))
        line = final_line(done, skipped)
        print(line, flush=True)
    except Exception as e:  # never leave the status unfinished: the toast waits on it
        line = f"Tidy stopped: {type(e).__name__}: {e}"
        print(line, flush=True)
    finally:
        write_status(started=started, finished=time.time(), line=line, done=done, skipped=skipped + notes)
        clear_mail()
        drop_lock()
    return 0


if __name__ == "__main__":
    sys.exit(main())
