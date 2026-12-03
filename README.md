# tercet: a terminal client (TUI) for T3 Code

tercet is a terminal UI for [T3 Code](https://github.com/pingdotgg/t3code). Your threads,
transcripts and composer run in the terminal, next to the web app, on the same server. It works
over SSH and inside tmux, and needs no window.

<p>
  <img src="docs/media/preview.gif" width="74%" alt="tercet: thread list, a reply streaming with tool calls, an image in the transcript, diff review, model picker, quick jump and the integrated terminal">
  <img src="docs/media/preview-phone.png" width="22%" alt="tercet's phone layout on a narrow screen">
</p>

- **The web app's behavior, in a terminal.** Same thread list, shelves and models, live
  streaming, a composer with `@file`, `/skill` and `:emoji`, diffs and the files panel. Mouse
  and keyboard (vim keys in the transcript) both work.
- **Images in any terminal.** Kitty graphics where the terminal has them, Sixel, colored blocks
  everywhere else, and a plain placeholder when you ask for one, rather than an empty box.
- **Your machine stays yours.** Shell, editor, clipboard targets, openers and your own commands
  live in one settings file. Anything you don't set up has no button, and `tercet doctor`
  tells you what works on your setup.

## What it can do

### Threads

- The web app's thread list: pinned, active, snoozed and settled threads, live status, and
  subagents you can open read-only.
- Jump by title (`Ctrl+p`), search across threads (`Ctrl+/`), start a thread in a project,
  branch or worktree (`Ctrl+n`).
- Thread actions (`.`): settle, pin, rename, archive, fork, delete and undo.
- **Needs you** (`[!]`) lists the threads waiting on you.
- Watch replies and tool calls stream in. Tool calls collapse to one row each, or one per batch;
  Enter or a click expands them.
- Find text in a transcript (`/`), move and yank with vim keys, copy code blocks, and bookmark
  messages (right-click).

### Composing

- Multi-line drafts with `@file`, `/skill` and `:emoji` completion and
  [spell check](docs/settings.md#spell-check).
- While a turn runs, queue a message, steer the running turn, edit or drop what is queued, or stop.
- Answer the agent's questions and approve or deny its requests in place.
- Pick the model, effort and permissions (`Alt+m`, `Alt+e`) and keep
  [favorites](docs/settings.md#favorites).
- See context use (`Alt+u`), the agent's checklist and its MCP servers (`/mcp`).

### Reviewing code

- **Diff** (`Alt+d`): all changes or one turn at a time. Mark files reviewed to hide them until
  they change.
- **Files** (`Alt+f`): browse, find and search the workspace, preview, and
  [edit in Neovim inside tercet](docs/settings.md#embedded-terminal-editor) or your own editor.
- **Terminal** (`Alt+j`): the thread's terminal.
- **Branches and worktrees** (`Alt+g`): see status, create and switch.
- **Pull requests** (`Alt+w`): checks and discussion, comment, approve or request changes (each
  confirmed first), and create a PR. More on [branches and
  PRs](docs/git-workflows.md#branches).

Reviewed marks and bookmarks are tercet's own, kept on the machine it runs on.

### Images and voice

- Images draw in the transcript: Kitty graphics, Sixel or colored blocks, whatever your terminal
  can do. Video shows a first frame (with `ffmpeg`) and opens in your
  player. See [images and
  video](docs/media.md).
- Paste an image (`Alt+p`), attach files (`Alt+a`) or capture part of the screen (`Alt+y`,
  [screenshots](docs/media.md#screenshots)). Which of these appear depends on the tools on your
  machine.
- **Dictation** (`Alt+v` or `[mic]`): speak into the draft, using your T3 server's speech model.
  It needs a recorder and a model: [dictation](docs/settings.md#dictation).
- **Read aloud** (`[read]` under a reply): Kokoro speech, after a one-time
  `tercet readback setup` (about 354 MB): [read aloud](docs/settings.md#response-readback-kokoro).

### Remote and phone use

- SSH to the machine that runs your T3 server and run `tercet`. tercet adds no tunnels or
  pairing, so use whatever already reaches that machine.
- Under 70 columns or 24 rows (a phone over SSH) it switches to a [compact
  layout](docs/settings.md#layout): one view at a time, tappable tabs and a menu with every
  command.
- Copied text reaches the computer you type on, if your terminal allows OSC 52.

### Yours to configure

One [settings file](docs/settings.md) holds keys, 15 theme presets, icons and your own commands
(editor, terminal, extra clipboards, a `[run]` button on shell blocks).

## Install and first run

You need a [T3 Code](https://github.com/pingdotgg/t3code) server on the same machine, with at
least one project (add it in the web app or with `t3 project add <folder>`) and one provider
(Codex, Claude and so on) set up. tercet is built and tested against T3 0.1.9; other versions
start under a warning banner.

```bash
# Linux and macOS: prebuilt binary, checksum-verified, goes in ~/.local/bin
curl -fsSL https://raw.githubusercontent.com/Steven-ODell/tercet/main/install.sh | sh
```

```powershell
# Windows (experimental)
irm https://raw.githubusercontent.com/Steven-ODell/tercet/main/install.ps1 | iex
```

With Bun 1.4.0 or newer you can instead run `bun install -g github:Steven-ODell/tercet`.
Building from a clone, updating, removing and every option: [installing](docs/install.md).

Then:

```bash
tercet doctor   # what tercet found: server, token, terminal, images, clipboard
tercet          # open it
```

tercet connects to `http://127.0.0.1:3773`, the address `t3` serves on, and on first start gets
a session token from the local `t3` command. If your server is elsewhere or `t3` is not found,
see [connecting](docs/install.md#connecting-to-your-server).

## Basic workflow

1. Run `tercet`. Pick a thread with `j`/`k` and Enter, or press `Ctrl+n` for a new one.
2. Type and press Enter. The reply streams in. While it runs, Enter queues your next message and
   `Alt+Enter` steers the running turn.
3. `Alt+d` to review what changed; `v` marks a file reviewed.
4. `Ctrl+p` to jump to the next thread. `Ctrl+c` twice quits.

The mouse works too. `?` shows every key inside the app and `tercet keys` prints them, both with
your own bindings.

| Key                                   | Does                                              |
| ------------------------------------- | ------------------------------------------------- |
| `Ctrl+p`, `Ctrl+n`, `Ctrl+/`          | palette, new thread, search threads               |
| `.`                                   | thread actions                                    |
| `Alt+m`, `Alt+e`                      | model, effort and permissions                     |
| `Alt+f`, `Alt+d`, `Alt+j`             | files, diff, terminal                             |
| `Alt+g`, `Alt+w`                      | branches, pull requests                           |
| `Alt+l`                               | panels: also agent checklist, PC health, agents   |
| `Alt+h`, `Ctrl+j`, `Ctrl+k`, `Ctrl+l` | move between panes                                |
| `Esc`                                 | close an overlay, or go to the next pane          |
| `i a o`                               | write in the composer                             |
| `Alt+Enter`, `Ctrl+s`                 | in the composer: steer, stop                      |
| `Ctrl+u`, `Ctrl+x`                    | in the composer: edit or drop a queued message    |
| `h j k l w b e`, `gg G`               | move in the transcript                            |
| `/`, then `n` or `N`                  | find in the transcript                            |
| `v V`, `y yy`                         | select, yank                                      |
| `Y`, `O`                              | copy or open the block, link or selection         |

Rebinding, and keys that depend on your terminal: [keys](docs/settings.md#keys). On macOS, Alt
needs "Use Option as Meta key" or similar.

### From the command line

```bash
tercet list                  # threads as a table (--json for scripts, --all for archived)
tercet attach 3f9a1c2e       # one thread full screen: its id, short id or part of its title
tercet tmux --watch          # a tmux window for each thread that is working
tercet upgrade               # replace the binary with the newest release
```

Details: [command line](docs/cli.md).

## Terminals

| Terminal                | Images                              | Tested                                      |
| ----------------------- | ----------------------------------- | ------------------------------------------- |
| Ghostty on Linux        | Kitty graphics                      | yes, daily use                              |
| kitty                   | Kitty graphics, expected            | untested                                    |
| WezTerm                 | Kitty graphics, expected            | untested                                    |
| foot                    | Sixel, expected                     | untested                                    |
| iTerm2                  | Sixel if it reports it, else blocks | untested                                    |
| Alacritty               | colored blocks, expected            | untested                                    |
| macOS Terminal          | colored blocks, expected            | untested                                    |
| tmux 3.8 inside Ghostty | Kitty graphics through passthrough  | yes, `tercet doctor` and the acceptance run |
| zellij, screen          | colored blocks, expected            | untested                                    |

macOS is tested in CI only (typecheck, unit tests, the bundle). Native Windows support is
experimental; use Windows Terminal and Bun 1.4.0 or newer. See [Windows setup and test
coverage](docs/windows.md).
"Expected" follows from how tercet detects images: it asks the terminal, and uses whatever the
terminal answers. Run `tercet doctor` in yours and see the `images` line. Reports of other
terminals are welcome.

## Troubleshooting

- **If you use tmux.** tercet runs fine in it, but images and the Ctrl+Shift keys need two
  lines in `~/.tmux.conf`, then a tmux restart:

  ```
  set -g allow-passthrough on
  set -s extended-keys on
  ```

  Without passthrough tercet draws images as colored blocks, says so on the status bar once,
  and `tercet doctor` shows the setting. Other multiplexers (zellij, screen) are untested.
- **Boxes or question marks instead of icons.** `"icons": "nerd"` needs a Nerd Font in the
  terminal that draws the screen (over SSH, the one you type on). Use `"unicode"`, the default,
  or `"ascii"`.
- **A terminal that claims more than it can do.** Some terminals answer the image queries and
  then draw nothing, or draw garbage. Set `"media": { "protocol": "blocks" }`, or `"none"` for
  placeholders.
- **"Built for T3 0.1.9, you're on ..." banner.** Your T3 server is a version tercet was not
  tested on. It still works, but screens or actions T3 added since may be missing or broken.
  `Alt+x` or a click hides the banner for the session; `"hideWarning": true` under `server` in
  the settings file never draws it. Update tercet when a release for your T3 version is out.
- **"Provider update available" banner.** T3 found a newer Claude, Codex or other provider
  release. `Alt+n` (or a click on `[ Update ]`) runs the server's update command, like the web
  app's popup; `Alt+x` dismisses that release for good. A provider T3 cannot update itself says so.
- **"Usage limit reached" banner.** The selected thread stopped on a usage limit. `Alt+z` (or a
  click) turns auto-continue at the reset on or off for that run, the web composer's
  "Resume at reset".
- **"Incompatible server protocol".** The server speaks another orchestration protocol, so
  tercet stops before it connects. Update tercet (or T3). `tercet --ignore-version`, or
  `"ignoreVersion": true` under `server` in the settings file, tries anyway at your own risk.
- **Can't connect.** `tercet doctor` checks the server and token. A server on another port or
  host needs `server.url`; one started with another `--base-dir` needs `server.baseDir`.
- **Settings stop startup.** The error names the file, line and key. `tercet doctor` also lists
  keys tercet ignored, which is how you find a typo.
- **No `[mic]`, screenshot or `[read]` working.** Each needs a tool on your machine;
  `tercet doctor` says what is missing.

## Known limits

- Native Windows support is experimental until it has had a hands-on terminal trial.
- Over SSH tercet can write your local clipboard (OSC 52) but not read it, so paste with your
  terminal's own paste. A `commands.paste` template can fetch it another way.
- T3 Code's RPC is not a public, stable API. tercet pins the T3 versions it was tested with and
  says so when the server is newer; expect an update after a T3 release.
- No plan-mode UI. Approvals are minimal. Browser and device views open the web app.

## Credits

tercet is built on [OpenTUI](https://github.com/anomalyco/opentui) and React, and vendors part of
[T3 Code](https://github.com/pingdotgg/t3code) (MIT, T3 Tools Inc.) to speak its protocol; see
[THIRD_PARTY.md](THIRD_PARTY.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

tercet is an unofficial, community client. It is not made by or affiliated with T3 Tools Inc.

MIT License, Steven O'Dell.
