"""Tests for the /tidy worker's guards. Run: python3 -I tests/test_tidy.py

No Terminal, no chats touched: screens are fake text, the plan reads fake chats.
"""
import importlib.util
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("tidy", os.path.join(HERE, "..", "worker", "tidy.py"))
tidy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tidy)

R = "─" * 60
FAILS = []


def check(name, got, want):
    if got != want:
        FAILS.append(f"{name}: got {got!r}, want {want!r}")


# The input box: empty, labelled with the chat's name, holding his text, a dialog, no box.
check("empty box", tidy.box_is_empty(f"answer\n{R}\n❯ \n{R}\n  ⏵⏵ bypass permissions on\n"), True)
check("empty box, nbsp", tidy.box_is_empty(f"answer\n{R}\n❯ \n{R}\n"), True)
check("empty box with name in border", tidy.box_is_empty(f"x\n{'─' * 40} billing ─\n❯ \n{R}\n"), True)
check("queued-message hint is empty", tidy.box_is_empty(f"x\n{R}\n❯ Press up to edit queued messages\n{R}\n"), True)
check("his text in box", tidy.box_is_empty(f"x\n{R}\n❯ can you also\n{R}\n"), False)
check("his text on a second line", tidy.box_is_empty(f"x\n{R}\n❯ \n  second line\n{R}\n"), False)
check("permission dialog", tidy.box_is_empty(
    f"x\n{R}\n Bash command\n   rm -rf build\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n"), False)
check("question dialog, no rule above ❯", tidy.box_is_empty(f"x\n Which one?\n❯ 1. A\n  2. B\n{R}\n"), False)
check("empty cursor line inside a dialog", tidy.box_is_empty(f"x\n Tell Claude what to do instead\n❯ \n{R}\n"), False)
check("old empty box above an open question", tidy.box_is_empty(
    f"x\n{R}\n❯ \n{R}\nlater\n Which one?\n❯ 1. Yes\n  2. No\n"), False)
check("old empty box above a free-text question", tidy.box_is_empty(
    f"x\n{R}\n❯ \n{R}\nlater\n Tell Claude why:\n❯ \n"), False)
check("old empty box above a shell prompt",
      tidy.box_is_empty(f"x\n{R}\n❯ \n{R}\n" + "\n".join(f"line {i}" for i in range(20)) + "\n% "), False)
check("box with agents footer", tidy.box_is_empty(
    f"x\n{R}\n❯ \n{R}\n  ⏵⏵ bypass permissions on · 3 shells\n\n  ⏺ main\n  ◯ general-purpose  waiting\n"), True)
check("no closing rule", tidy.box_is_empty(f"x\n{R}\n❯ \n"), False)
check("blank screen", tidy.box_is_empty(""), False)
check("old prompt in transcript, box holds text",
      tidy.box_is_empty(f"{R}\n❯ \n{R}\nlater output\n{R}\n❯ typing\n{R}\n"), False)

# Colours: the least used first, all eight before any repeat.
rng = random.Random(1)
eight = tidy.pick_colours([], 8, rng)
check("eight different colours", sorted(eight), sorted(tidy.COLOURS))
taken = ["red", "blue", "green", "yellow", "purple", "orange", "pink"]
check("the one free colour", tidy.pick_colours(taken, 1, rng), ["cyan"])
check("ninth repeats once", len(set(tidy.pick_colours(tidy.COLOURS, 1, rng)) & set(tidy.COLOURS)), 1)

# Names are safe to type.
check("no quotes or backslashes", tidy.clean_name('Sam\'s "notes" \\ x'), "Sam's notes  x")

# Unique names: Claude Code refuses a name another open chat has.
check("free name kept", tidy.unique_name("Refactor payment retry logic", ["billing"]), "Refactor payment")
check("taken name grows", tidy.unique_name("Refactor payment retry logic", ["refactor payment"]),
      "Refactor payment retry logic")
check("still taken gets a number", tidy.unique_name("Refactor payment", ["Refactor payment"]), "Refactor payment 2")
check("title of skipped words only", tidy.unique_name('"" and the', []), "")

# The plan: named chats keep names, coloured chats keep colours, no tab = left alone.
fake = {
    "s-named-coloured": ("/dev/ttys1", ("billing", "Billing page redesign", "orange")),
    "s-named": ("/dev/ttys2", ("notes", "Meeting notes summary", None)),
    "s-bare": ("/dev/ttys3", (None, "Refactor payment retry logic for checkout", None)),
    "s-untitled": ("/dev/ttys4", (None, None, None)),
    "s-no-tab": ("/dev/ttys9", (None, "Chat bot bridge", None)),
    "s-default": ("/dev/ttys5", ("kept", "Some title", "default")),
    "s-headless": (None, (None, "Background job", None)),
}
tidy.agents = lambda: {sid: {"pid": i, "name": sid} for i, sid in enumerate(fake)}
tidy.proc = lambda pid: (list(fake.values())[pid][0], True)
tidy.chat_state = lambda sid: fake[sid][1]
real_ttys = tidy.terminal_ttys
tidy.terminal_ttys = lambda: {"/dev/ttys1", "/dev/ttys2", "/dev/ttys3", "/dev/ttys4", "/dev/ttys5"}
actions, notes, total = tidy.make_plan(random.Random(2))
got = sorted((a["sid"], a["cmd"]) for a in actions)
check("plan", got, sorted([("s-named", "color"), ("s-bare", "rename"), ("s-bare", "color"),
                           ("s-untitled", "color"), ("s-no-tab", "rename"), ("s-no-tab", "color")]))
check("plan names", [a["value"] for a in actions if a["cmd"] == "rename"], ["Refactor payment", "Chat bot bridge"])
check("plan avoids orange", any(a["value"] == "orange" for a in actions if a["cmd"] == "color"), False)
check("untitled noted", any("no usable title" in n for n in notes), True)
check("total open chats", total, 6)
check("no terminal: left alone", any(a["sid"] == "s-headless" for a in actions), False)
check("no terminal: noted", any("not in a terminal" in n for n in notes), True)

# A chat outside Terminal (Ghostty, iTerm, tmux) is never typed into: it gets its share by mailbox.
outside = sorted((a["cmd"], a["via"]) for a in actions if a["sid"] == "s-no-tab")
check("outside Terminal: by mailbox", outside, [("color", "mailbox"), ("rename", "mailbox")])
check("in a tab: typed", {a["via"] for a in actions if a["sid"] != "s-no-tab"}, {"tab"})
check("outside Terminal: not left alone", any("not in a Terminal tab" in n for n in notes), False)
check("colours across all open chats", len({a["value"] for a in actions if a["cmd"] == "color"}), 4)

# The mailbox: a chat takes only its own share, only while the run lasts, only what it still lacks.
import shutil
import tempfile
MAILDIR = tempfile.mkdtemp()
tidy.MAILBOX = os.path.join(MAILDIR, "mailbox.json")
check("mail: no mailbox", tidy.mail_plan("s-no-tab"), {})
mail = [a for a in actions if a["via"] == "mailbox"]
tidy.post_mail(mail, until=tidy.time.time() + 60)
check("mail: its share", tidy.mail_plan("s-no-tab"), {a["cmd"]: a["value"] for a in mail})
check("mail: another chat's share is not its", tidy.mail_plan("s-untitled"), {})
fake["s-no-tab"] = ("/dev/ttys9", ("mine", "Chat bot bridge", None))
check("mail: named meanwhile keeps its name", sorted(tidy.mail_plan("s-no-tab")), ["color"])
fake["s-no-tab"] = ("/dev/ttys9", (None, "Chat bot bridge", "red"))
check("mail: coloured meanwhile keeps its colour", sorted(tidy.mail_plan("s-no-tab")), ["rename"])
fake["s-no-tab"] = ("/dev/ttys9", (None, "Chat bot bridge", None))
check("mail: a bad id gets nothing", tidy.mail_plan("../x"), {})
tidy.post_mail(mail, until=tidy.time.time() - 1)
check("mail: run over", tidy.mail_plan("s-no-tab"), {})
tidy.clear_mail()
check("mail: cleared", os.path.exists(tidy.MAILBOX), False)

# The run waits for a mailbox chat to set its share, and never types into it.
tidy.RETRY_FOR, tidy.RETRY_EVERY, tidy.VERIFY_FOR = 0.3, 0.05, 0.05
tidy.type_into = lambda tty, text: FAILS.append(f"typed {text!r} into {tty}")
tidy.ready = lambda act: True
name_act = next(a for a in mail if a["cmd"] == "rename")
fake["s-no-tab"] = ("/dev/ttys9", (name_act["value"], "Chat bot bridge", None))
done, skipped = tidy.execute(mail, log=lambda s: None)
check("mailbox: landed counts as done", [d.split(":")[1].strip() for d in done], [f"name {name_act['value']}"])
check("mailbox: not taken is reported", len(skipped) == 1 and "/reload-plugins" in skipped[0], True)

# A chat that never says it watches the mailbox (opened before this version) is not waited for.
fake["s-no-tab"] = ("/dev/ttys9", (None, "Chat bot bridge", None))
tidy.RETRY_FOR, tidy.ANSWER_FOR = 5, 0
t0 = tidy.time.time()
done, skipped = tidy.execute(mail, log=lambda s: None)
check("no watcher: not waited for", tidy.time.time() - t0 < 1, True)
check("no watcher: told to reload", len(skipped) == len(mail) and all("/reload-plugins" in s for s in skipped), True)
# One that says so is waited for, and reported as busy if it never got to it.
os.makedirs(tidy.seen_dir(), exist_ok=True)
open(os.path.join(tidy.seen_dir(), "s-no-tab"), "w").close()
tidy.RETRY_FOR = 0.3
t0 = tidy.time.time()
done, skipped = tidy.execute(mail, log=lambda s: None)
check("watcher: waited for", tidy.time.time() - t0 >= 0.3, True)
check("watcher: reported busy", len(skipped) == len(mail) and all("busy all along" in s for s in skipped), True)
# A chat given up on that still sets its share before the run ends counts as done.
shutil.rmtree(tidy.seen_dir())
tidy.RETRY_FOR, tidy.ANSWER_FOR = 5, 0
looks = []


def late_state(sid):
    """Unnamed when the run looks; named by the time it writes its report."""
    looks.append(sid)
    return ("Late name" if len(looks) > 1 else None), "Chat bot bridge", None


real_state, tidy.chat_state = tidy.chat_state, late_state
late = [dict(name_act, value="Late name")]
done, skipped = tidy.execute(late, log=lambda s: None)
check("given up on, set anyway: done", (len(done), skipped), (1, []))
tidy.chat_state = real_state
tidy.RETRY_FOR = 0.3
# Only this run's answers count: a new mailbox and the end of a run both wipe them.
tidy.post_mail(mail, until=tidy.time.time() + 60)
check("new run: old answers gone", tidy.watching("s-no-tab"), False)
os.makedirs(tidy.seen_dir(), exist_ok=True)
open(os.path.join(tidy.seen_dir(), "s-no-tab"), "w").close()
tidy.clear_mail()
check("run over: answers gone", os.path.exists(tidy.seen_dir()), False)
tidy.ANSWER_FOR = 10

# One failed chat listing (claude timed out) drops no one as "closed": they wait for the next look.
real_agents, tidy.agents = tidy.agents, lambda: {}
done, skipped = tidy.execute(mail, log=lambda s: None)
check("listing failed: none called closed", any("chat closed" in s for s in skipped), False)
check("listing failed: still waited for", len(skipped), len(mail))
tidy.agents = real_agents
shutil.rmtree(MAILDIR)

# Terminal not running: no AppleScript at all (it would open Terminal).
osa = []
real_run, tidy.run = tidy.run, lambda argv, timeout=15: osa.append(argv) or ("/usr/bin/login\n" if argv[0] == tidy.PS else "")
check("Terminal not running: no tabs", real_ttys(), set())
check("Terminal not running: not asked", [a for a in osa if a[0] == tidy.OSA], [])
tidy.run = lambda argv, timeout=15: ("/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal\n"
                                     if argv[0] == tidy.PS else "/dev/ttys1\n")
check("Terminal running: its tabs", real_ttys(), {"/dev/ttys1"})
tidy.run = real_run
fake["s-no-tab"] = ("/dev/ttys9", (None, "Chat bot bridge", None))
check("/color default is his choice", any(a["sid"] == "s-default" for a in actions), False)

# One chat tidying itself after its replies: only what it lacks, never a name another chat has.
me = tidy.self_plan("s-bare", random.Random(3))
check("self: bare chat gets both", sorted(me), ["color", "rename"])
check("self: name from its title", me["rename"], "Refactor payment")
check("self: colour not one in use", me["color"] in ("orange",), False)
check("self: named and coloured gets nothing", tidy.self_plan("s-named-coloured"), {})
check("self: named chat only gets a colour", sorted(tidy.self_plan("s-named")), ["color"])
check("self: /color default kept", tidy.self_plan("s-default"), {})
check("self: unknown chat gets nothing", tidy.self_plan("s-gone"), {})
fake["s-twin"] = ("/dev/ttys6", ("Refactor payment", "Refactor payment retry logic for checkout", "red"))
check("self: unique against other chats", tidy.self_plan("s-bare", random.Random(3))["rename"], "Refactor payment retry logic")
del fake["s-twin"]

# What the namer reads: only what he typed and Claude wrote, never tools, notices or commands.
import json as _json
import tempfile as _tempfile
check("said: plain text", tidy.said({"type": "user", "message": {"content": "Write the email"}}), "Write the email")
check("said: text blocks", tidy.said({"type": "user", "message": {"content": [{"type": "text", "text": "Ads for the meetup"}]}}), "Ads for the meetup")
check("said: tool result is not his", tidy.said({"type": "user", "message": {"content": [{"type": "tool_result", "content": "x"}]}}), None)
check("said: meta row", tidy.said({"type": "user", "isMeta": True, "message": {"content": "x"}}), None)
check("said: task notice", tidy.said({"type": "user", "message": {"content": "<task-notification> done"}}), None)
check("said: slash command", tidy.said({"type": "user", "message": {"content": "<command-name>/rename</command-name>"}}), None)
check("said: reminder stripped", tidy.said({"type": "user", "message": {"content": "<system-reminder>x</system-reminder>Fix the bug"}}), "Fix the bug")
check("said: sent mid-reply", tidy.said({"type": "attachment", "attachment": {"type": "queued_command", "prompt": "No slash command", "origin": {"kind": "human"}}}), "No slash command")
check("said: queued by a plugin is not his", tidy.said({"type": "attachment", "attachment": {"type": "queued_command", "prompt": "x", "origin": {"kind": "plugin"}}}), None)
check("said: other attachments", tidy.said({"type": "attachment", "attachment": {"type": "todo", "prompt": "x"}}), None)
check("wrote: tool call only", tidy.wrote({"type": "assistant", "message": {"content": [{"type": "tool_use"}]}}), None)

rows = [{"type": "user", "message": {"content": f"ask {i}"}} if i % 2 == 0 else
        {"type": "assistant", "message": {"content": [{"type": "text", "text": f"reply {i}"}]}} for i in range(12)]
rows.insert(1, {"type": "user", "message": {"content": [{"type": "tool_result", "content": "noise"}]}})
with _tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as f:
    f.write("\n".join(_json.dumps(r, separators=(",", ":")) for r in rows) + "\n")  # as Claude Code writes them
real_transcript, tidy.transcript = tidy.transcript, lambda sid: f.name
real_state2, tidy.chat_state = tidy.chat_state, lambda sid: (None, "Claude title", "red")
ctx = tidy.chat_context("s-ctx")
tidy.transcript, tidy.chat_state = real_transcript, real_state2
os.remove(f.name)
check("context: his first three", ctx["first"], ["ask 0", "ask 2", "ask 4"])
check("context: Claude's first two", ctx["replies"], ["reply 1", "reply 3"])
check("context: latest, without the first again", ctx["recent"], ["ask 6", "ask 8", "ask 10"])
check("context: Claude's latest three", ctx["claude"], ["reply 7", "reply 9", "reply 11"])
check("context: title", ctx["title"], "Claude title")

# The namer's names: used as given, made unique, cleaned; none falls back to Claude's title.
check("given name kept", tidy.given_name("Spring sale invite email", ["billing"]), "Spring sale invite email")
check("given name made unique", tidy.given_name("Billing", ["billing"]), "Billing 2")
check("given name cleaned", tidy.given_name('"Quoted" name', []), "Quoted name")
check("no given name", tidy.given_name("", []), "")
actions, notes, total = tidy.make_plan(random.Random(2), names={"s-bare": "Checkout retry bug fix"})
check("plan uses the namer's name", [a["value"] for a in actions if a["sid"] == "s-bare" and a["cmd"] == "rename"], ["Checkout retry bug fix"])

# A long name on the box's top line leaves few dashes: the box is still found.
long_rule = "─" * 9 + " A seven word name that is quite long here ─"
check("box under a long name", tidy.box_is_empty(f"x\n{long_rule}\n❯ \n{R}\n"), True)

# Colours go before names, so a new long name never hides the box from the next typing.
acts, _, _ = tidy.make_plan(random.Random(2), names={})
cmds = [a["cmd"] for a in acts]
check("colours before names", cmds == sorted(cmds, key=lambda c: c != "color"), True)

# A long first message is not sent again as a latest one; a message stored twice counts once.
big = "x" * 900
rows2 = [{"type": "user", "message": {"content": big}}, {"type": "assistant", "message": {"content": [{"type": "text", "text": "ok"}]}},
         {"type": "user", "message": {"content": "again"}}, {"type": "user", "message": {"content": "again"}}]
with _tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as f2:
    f2.write("\n".join(_json.dumps(r, separators=(",", ":")) for r in rows2) + "\n")
real_transcript, tidy.transcript = tidy.transcript, lambda sid: f2.name
real_state3, tidy.chat_state = tidy.chat_state, lambda sid: (None, None, None)
ctx2 = tidy.chat_context("s-ctx2", first_n=1)
tidy.transcript, tidy.chat_state = real_transcript, real_state3
os.remove(f2.name)
check("long first message not repeated as latest", ctx2["recent"], ["again"])

# A name /clear carried over: tidy's own (by "command") counts as none, his typed one stays.
import json as _j3
import shutil as _sh3
import tempfile as _t3
_spec3 = importlib.util.spec_from_file_location("tidy_fresh", os.path.join(HERE, "..", "worker", "tidy.py"))
t3 = importlib.util.module_from_spec(_spec3)
_spec3.loader.exec_module(t3)  # earlier tests left fakes in `tidy`
_proj = _t3.mkdtemp()
t3.PROJECTS = _proj
os.makedirs(os.path.join(_proj, "p"))


def _chat(sid, by, from_sid=None):
    with open(os.path.join(_proj, "p", f"{sid}.jsonl"), "w") as f:
        f.write(_j3.dumps({"type": "custom-title", "customTitle": "Black cat name pick", "sessionId": sid}) + "\n")
        if from_sid:
            f.write(_j3.dumps({"type": "derived-from", "v": 1, "sessionId": sid,
                               "sessions": [{"type": "claude_code_session", "id": from_sid, "via": "clear"}]}) + "\n")
    os.makedirs(os.path.join(_proj, "p", sid), exist_ok=True)
    with open(os.path.join(_proj, "p", sid, "custom-title.json"), "w") as f:
        _j3.dump({"customTitle": "Black cat name pick", "by": by}, f)


_chat("aaaaaaaa-tidy", "command")
_chat("bbbbbbbb-clear", "carried", "aaaaaaaa-tidy")
_chat("cccccccc-clear2", "carried", "bbbbbbbb-clear")
_chat("dddddddd-his", "user")
_chat("eeeeeeee-clear", "carried", "dddddddd-his")
_chat("ffffffff-hook", "hook")
_chat("gggggggg-clear", "carried", "ffffffff-hook")
check("tidy's name carried by /clear is stale", t3.stale_name("bbbbbbbb-clear"), True)
check("through two /clears", t3.stale_name("cccccccc-clear2"), True)
check("his typed name carried by /clear stays", t3.stale_name("eeeeeeee-clear"), False)
check("a hook's name carried by /clear stays", t3.stale_name("gggggggg-clear"), False)
check("a name not carried is never stale", t3.stale_name("aaaaaaaa-tidy"), False)
check("an unknown chat is not stale", t3.stale_name("zzzzzzzz-none"), False)
t3.agents = lambda: {"bbbbbbbb-clear": {"pid": 1}, "eeeeeeee-clear": {"pid": 2}}
t3.proc = lambda pid: (f"tty{pid}", None)
t3.terminal_ttys = lambda: {"tty1", "tty2"}
check("the chat with tidy's carried name names itself again", "rename" in t3.self_plan("bbbbbbbb-clear", random.Random(1)), True)
check("the chat with his carried name does not", "rename" in t3.self_plan("eeeeeeee-clear", random.Random(1)), False)
_acts, _notes, _n = t3.make_plan(random.Random(1), names={"bbbbbbbb-clear": "Marathon pacing tips"})
check("a /tidy run renames only the stale one",
      [(a["sid"], a["value"]) for a in _acts if a["cmd"] == "rename"], [("bbbbbbbb-clear", "Marathon pacing tips")])
_sh3.rmtree(_proj)

if FAILS:
    print("\n".join(FAILS))
    sys.exit(1)
print("all passed")
