"""Drive a real tmux client through a private PTY; never attach a human terminal."""
import difflib
import re
import fcntl
import os
from pathlib import Path
import pty
import select
import shlex
import struct
import subprocess
import sys
import tempfile
import termios
import time
import uuid
import signal

signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))

ROOT = Path(__file__).resolve().parents[1]
MODE = "acceptance"
# acceptance.sh passes the sandbox's screens dir, or acceptance/ itself with --record.
EXPECTED = ROOT / "acceptance"
ARTIFACTS = Path(os.environ.get("T3T_ACCEPTANCE_OUT", EXPECTED))
RECORD = os.environ.get("T3T_ACCEPTANCE_RECORD") == "1"
ARTIFACTS.mkdir(parents=True, exist_ok=True)
CONTROL = Path(tempfile.mkdtemp(prefix="control-", dir=os.environ.get("T3T_SANDBOX_DIR")))
SESSION = MODE + "-" + uuid.uuid4().hex[:10]
# A private socket per run, so acceptance.sh can kill exactly this tmux server.
TMUX = ["tmux", "-L", os.environ.get("T3T_ACCEPTANCE_TMUX", "t3t-test")]
SANDBOX_PATH = re.compile(r"/tmp/t3t-sandbox\.[A-Za-z0-9]{6}")
SPINNER = re.compile("[\u2800-\u28ff](?= )")
SIDEBAR_AGE = re.compile(r" *(?:now|\d{1,2}m)(?=││)")
# A reply's time is flush left, a user message's flush right, so padding sits on either side.
MESSAGE_TIME = re.compile(r"(?<=[│ ])[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}:\d{2} [AP]M *(?=│)")
env = dict(os.environ, TERM="xterm-256color")
env.pop("TMUX", None)
client = None
master = None
wire = bytearray()


def tmux(*args):
    return subprocess.check_output(TMUX + list(args), env=env, stderr=subprocess.PIPE)


def pump():
    if select.select([master], [], [], 0.02)[0]:
        try:
            wire.extend(os.read(master, 65536))
        except OSError:
            pass


def capture():
    return tmux("capture-pane", "-p", "-t", SESSION).decode()


def wait_for(predicate, description):
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        pump()
        if predicate():
            return
    raise AssertionError(description + "\n" + capture())


def mouse(button, x, y, release=False):
    os.write(master, f"\x1b[<{button};{x};{y}{'m' if release else 'M'}".encode())
    pump()


def normalized(text):
    """Mask what changes between runs without moving columns: the sandbox dir's random
    suffix, spinner frame, sidebar age, message timestamps, live token counts and the context bar's fill
    (the live turn's tokens sit on a cell boundary, so it flips between runs). The context
    percentage, bar width and limit still have to match."""
    # Real host pressure varies independently of the deterministic transcript fixture.
    text = text.replace("[PC load]", "")
    text = SANDBOX_PATH.sub("/tmp/t3t-sandbox.XXXXXX", text)
    text = SPINNER.sub("\u280b", text)
    text = SIDEBAR_AGE.sub(lambda m: "now".rjust(len(m.group(0))), text)
    text = MESSAGE_TIME.sub(lambda m: "<local time>".ljust(len(m.group(0))), text)
    return re.sub(
        r" +Context (\d+%) ([▰▱]+) [\d.]+[kM]? /",
        lambda m: f" Context {m.group(1)} {'▱' * len(m.group(2))} <live> /",
        text,
    )


def save(name):
    (ARTIFACTS / (name + ".txt")).write_text(normalized(capture()))


def screen(name, text):
    wait_for(lambda: text in capture(), name + " missing " + text)
    # A popup can show its text a frame before its border and values settle: save the screen
    # once two captures 300 ms apart agree (masked, so spinners and ages don't count), or
    # after 5 s, when the comparison shows whatever still moves.
    last = normalized(capture())
    for _ in range(16):
        time.sleep(0.3)
        now = normalized(capture())
        if now == last:
            break
        last = now
    save(name)


def compare():
    """Every saved screen must equal its recorded copy in acceptance/."""
    failed = []
    for path in sorted(ARTIFACTS.glob("*.txt")):
        expected = EXPECTED / path.name
        want = expected.read_text().splitlines() if expected.exists() else []
        got = path.read_text().splitlines()
        if want != got:
            failed.append(path.stem)
            diff = difflib.unified_diff(want, got, "acceptance/" + path.name, str(path), lineterm="", n=0)
            print("\n".join(list(diff)[:24]), file=sys.stderr)
    if failed:
        raise AssertionError("screens differ from acceptance/: " + ", ".join(failed))


def key(*keys):
    for pressed in keys:
        tmux("send-keys", "-t", SESSION, pressed)
        for _ in range(8):
            pump()


try:
    command = "T3T_ACCEPTANCE_CONTROL=" + shlex.quote(str(CONTROL)) + " exec bun " + shlex.quote(str(ROOT / "scripts/acceptance-app.tsx"))
    tmux("-f", "/dev/null", "new-session", "-d", "-s", SESSION, "-x", "120", "-y", "40", command)
    tmux("set-option", "-t", SESSION, "status", "off")
    tmux("set-option", "-t", SESSION, "mouse", "on")
    tmux("set-option", "-s", "set-clipboard", "on")
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
    client = subprocess.Popen(TMUX + ["attach-session", "-t", SESSION], stdin=slave, stdout=slave, stderr=slave, env=env, start_new_session=True)
    os.close(slave)
    screen("01-thread", "t3t acceptance sandbox")
    key("M-m")
    screen("02-model", "Model · Favorites first")
    tmux("send-keys", "-t", SESSION, "-l", "flint-40b-free")
    wait_for(lambda: any("│flint-40b-free " in line for line in capture().splitlines()), "model filter did not update")
    key("Enter")
    wait_for(lambda: "Model · Favorites first" not in capture(), "model did not apply immediately")
    key("M-e")
    screen("03-model-options", "Apply selection")
    # Click the measured Apply label; never choose a paid model.
    lines = capture().splitlines()
    y = next(i for i,l in enumerate(lines) if "Apply selection" in l)
    x = lines[y].index("Apply selection")
    mouse(0, x+2, y+1); mouse(0, x+2, y+1, True)
    wait_for(lambda: "Apply selection" not in capture(), "model did not apply")
    key("Escape", "Escape")  # launch focus is the sidebar
    tmux("send-keys", "-t", SESSION, "-l", "/mcp")
    key("Enter")
    wait_for(lambda: "MCP servers" in capture(), "local /mcp command did not open")
    key("Escape")
    tmux("send-keys", "-t", SESSION, "-l", "Reply exactly acceptance-stream-ok. Do not use tools or change files.")
    screen("04-send", "Reply exactly")
    key("Enter")
    # The prompt holds the marker once; a second one is the reply.
    wait_for(lambda: capture().count("acceptance-stream-ok") >= 2, "free assistant did not stream")
    # Capture after the turn settles so the screen does not depend on stream timing.
    wait_for(lambda: "checkpoint · completed" in capture() and "Thinking…" not in capture(), "turn did not complete")
    screen("05-stream", "acceptance-stream-ok")
    key("Escape", "Escape")
    # Vim keys: select the last lines (they hold the assistant reply) and yank them.
    key("G", "V", "k", "k", "y")
    def copied():
        try:
            return b"acceptance-stream-ok" in tmux("show-buffer")
        except subprocess.CalledProcessError:
            return False
    wait_for(copied, "OSC52 copy missing")
    screen("06-copy", "Transcript")
    (CONTROL / "question").touch()
    screen("07-question-fixture", "choose Purple")
    key("i", "Enter", "Down", "Down", "Enter")  # vim i moves focus to the composer and its card
    wait_for(lambda: (CONTROL / "answered").exists(), "question response missing")
    save("08-answer-fixture")
    key("M-f")
    screen("09-files", "Folder: Enter or l opens it")
    (CONTROL / "diff").touch()
    wait_for(lambda: (CONTROL / "diff-ready").exists(), "diff fixture not ready")
    key("M-d")
    screen("10-diff-fixture", "acceptance-fixture.ts")
    key("Enter")
    screen("11-patch-fixture", "+purple fixture")
    key("v")
    wait_for(lambda: "All files reviewed" in capture(), "reviewed patch stayed visible")
    key("V")
    wait_for(lambda: "✓ acceptance-fixture.ts" in capture(), "reviewed patch missing in full list")
    key("M-c")
    def palette(label):
        key("C-p")
        tmux("send-keys", "-t", SESSION, "-l", label)
        wait_for(lambda: label in capture(), "palette filter missing")
        key("Enter")
    key("M-l", "h")
    wait_for(lambda: "GiB disk free" in capture(), "host metrics missing")
    key("Escape")
    key("c")
    wait_for(lambda: "No agent checklist" in capture(), "checklist panel missing")
    key("M-c")
    palette("MCP servers")
    wait_for(lambda: "No MCP servers or recorded calls" in capture(), "empty MCP inventory missing")
    key("Escape")
    palette("Skills")
    wait_for(lambda: "default o" in capture() or "No skills for this thread's agent" in capture(), "thread skill list missing")
    key("Escape")
    # Click the assistant reply, then bookmark and jump back to that exact message.
    lines = capture().splitlines()
    y = next(i for i,line in enumerate(lines) if "acceptance-stream-ok" in line and "Reply exactly" not in line)
    x = lines[y].index("acceptance-stream-ok")
    mouse(2,x+2,y+1); mouse(2,x+2,y+1,True)
    wait_for(lambda: "Add bookmark" in capture(), "message context menu missing")
    lines = capture().splitlines()
    menu_y = next(i for i,line in enumerate(lines) if "Add bookmark" in line)
    menu_x = lines[menu_y].index("Add bookmark")
    mouse(0,menu_x+2,menu_y+1); mouse(0,menu_x+2,menu_y+1,True)
    wait_for(lambda: "Bookmark saved" in capture(), "message bookmark missing")
    palette("Project bookmarks")
    wait_for(lambda: "acceptance-stream-ok" in capture() and "Project bookmarks" in capture(), "bookmark menu missing")
    key("Enter")
    wait_for(lambda: "★ Bookmark" in capture() and "Bookmark saved" not in capture() and "Project bookmarks" not in capture(), "bookmark jump failed")
    if not RECORD:
        compare()
    print("PASS: sandbox thread/model/send/free stream/copy/files; deterministic question+diff fixtures; " + ("recorded " if RECORD else "screens match ") + str(EXPECTED))
except Exception as error:
    print(str(error), file=sys.stderr)
    sys.exit(1)
finally:
    # Raw terminal bytes stay private outside the repository.
    (CONTROL / "terminal.bin").write_bytes(wire)
    subprocess.run(TMUX + ["kill-session", "-t", SESSION], env=env, capture_output=True)
    if client:
        client.wait(timeout=5)
    if master is not None:
        os.close(master)
