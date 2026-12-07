# Command line

The same server and token, without the screen:

```bash
t3t list                  # threads as a table: id, state, project, title
t3t list --json           # the same as JSON, for scripts (add --all for archived ones)
t3t attach 3f9a1c2e       # one thread full screen: its id, short id or part of its title
t3t tmux                  # a tmux window per active thread, each running `t3t attach`
t3t tmux --watch          # keep going: a window opens when a thread starts working
t3t upgrade               # replace the binary with the newest release (--check: only look)
```

`state` is `running`, `waiting` (stopped on an approval or question), `failed`, `limited` or
`idle`. `list --json` gives `id`, `shortId`, `title`, `project`, `projectId`, `state`, `pinned`,
`archived`, `provider`, `model`, `branch` and `updatedAt`, so
`t3t list --json | jq -r '.[] | select(.state == "waiting") | .title'` finds what needs you.

`t3t tmux` puts the active threads (running or waiting) in a session called `t3t`
(`--session NAME` to change it, `--socket NAME` for `tmux -L NAME`) and exits; attach with
`tmux attach -t t3t`. With `--watch` it stays running, opens a window for each thread as it
starts working, and closes a window once its thread has been idle for 30 seconds and nobody is
looking at it (`--keep` never closes). Close a window yourself while its thread still works and
it stays closed until the thread settles. Both commands take the connection options of
`t3t --help`, and `tmux` passes them on to each window.

Inside the app, Enter while a turn runs queues your message after it, Alt+Enter steers it into
the running turn, and `Ctrl+x` drops a queued one.

