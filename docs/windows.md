# Native Windows (experimental)

t3t now has native Windows integrations; WSL is not required. Use Windows 10/11 with
Windows Terminal and the supported T3 server on the same machine.

A native Windows CI job runs on GitHub (see Automated coverage below). Windows Terminal mouse,
keyboard, resizing and exit restoration still need a hands-on trial. Do not describe Windows
as fully verified until that passes. Wine is not a substitute for that trial.

## First run

1. Install T3 and at least one provider (for example Claude Code or Codex, signed in).
   t3t needs the `t3` command to sign in, so install T3 from npm (Node 20.11 or newer):
   `npm install -g t3`
2. In one Windows Terminal tab, start the server and leave it running: `t3`. Add a project in
   the web app, or with `t3 project add <folder>`.
3. In another tab, install t3t (no Bun needed):
   `irm https://raw.githubusercontent.com/Steven-ODell/t3code-tui/main/install.ps1 | iex`
4. `t3t doctor`, then `t3t`.

If PowerShell refuses to run `t3` because scripts are disabled, type `t3.cmd` instead.

## Installation and updates

The command above installs `t3t.exe` into `%LOCALAPPDATA%\Programs\t3t` and adds that folder
to your user PATH. No administrator rights are needed. Update with `t3t upgrade`.
To install with Bun 1.4.0 or newer instead, download `install.ps1` and run
`.\install.ps1 -Method bun`; run it again to update. `T3T_SOURCE` can select a tag/commit.

Settings are in `%USERPROFILE%\.config\t3t\settings.json`, unless an absolute
`XDG_CONFIG_HOME` overrides that location. Use forward slashes in JSON paths to avoid escaping
each backslash.

## Platform behavior

- Clipboard text and images, file dialogs and the default URL/file opener use Windows
  PowerShell and Windows APIs. No Unix clipboard tools or extra PowerShell installation.
- External terminal editors open in a separate PowerShell console. GUI editors launch
  directly; configure their real `.exe`, including an absolute path if needed.
- The embedded editor uses Bun's native ConPTY support. Install Neovim or configure
  `commands.embeddedEditor`; Windows does not include `vi` by default.
- Images fall back to colored blocks when a terminal does not advertise Kitty/Sixel support.
- A configured `commands.run` must use a Windows executable/script. Linux examples using
  `foot`, `bash` or `tmux` are not Windows commands. Templates never interpolate transcript
  text into PowerShell or cmd source.
- Built-in automatic microphone discovery currently supports Linux/macOS. On Windows,
  `dictation.recorder` can configure a local recorder producing 16 kHz mono float32 PCM;
  `commands.dictation` remains available. Automatic Windows microphone setup is unverified.
- Read aloud: `t3t readback setup` keeps the Kokoro files in `%LOCALAPPDATA%\t3t\kokoro`
  (the venv's Python is `.venv\Scripts\python.exe`). Set `readback.home` or `KOKORO_HOME` to use
  another folder; forward slashes are fine in settings. Setup and playback are tested with
  Windows paths only, not on a real Windows machine.
- Branch/PR/worktree operations use T3 server RPCs. Workspace paths are server paths, and must
  remain intact, including drive letters, spaces and UNC shares. Windows does not add GitHub
  credentials; set those up through T3 as usual.

## Automated coverage

`.github/workflows/windows.yml` runs on an actual Windows GitHub runner:

1. Install dependencies and typecheck the shared source.
2. Test native PowerShell data handling, clipboard text/PNG, drive-letter attachment paths,
   embedded PTY input/resize/save/exit and shared keyboard/mouse renderer behavior.
3. Run Git workflow tests present in the checkout, including Windows/UNC workspace fixtures.
4. Check the committed bundle and install a local staged package through `install.ps1`,
   then invoke the globally installed `t3t` executable.
5. Download pinned stock T3 0.1.8, start it against a disposable repository/data directory,
   issue a test token and reach a live authenticated snapshot. No provider turns, PR posts
   or real repository changes are involved.
6. In a separate job, follow the first run above in Windows PowerShell 5.1: install the newest
   published release with `install.ps1`, install the newest T3 from npm and sign in to it.

Linux/macOS CI retain their full suite, including POSIX shell stubs. Windows runs the native
suite and selected shared tests; it does not claim coverage of those POSIX-only rigs.

Manual acceptance still needs Windows Terminal: start t3t; navigate/click panes; paste
multiline text and an image; attach a file from a directory with spaces/Unicode; resize; edit
and save; open a URL; quit and confirm the prompt and cursor recover. Test branch/worktree
switches and PR views once the Git workflow loop is integrated. Use a disposable repository;
posting a GitHub review is not required for this trial.
