import { isMultiRepo, readRepositories, type Repository } from "./repositories";
import { useEffect, useRef, useState } from "react";
import type { ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import {
  CommandId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadProjection,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import type { McpSignInTarget } from "./mcp-sign-in";
import type { Client } from "./runtime";
import { localMcpConfig } from "./mcp-config";
import { theme } from "./theme";
import type { Bookmark } from "./thread-marks";

export const toolTitles = {
  mcp: "MCP servers",
  skills: "Skills",
  repos: "Repositories",
  tasks: "Agent checklist",
  health: "PC health",
  bookmarks: "Project bookmarks",
};
export type ToolPage = keyof typeof toolTitles;
type Row = { label: string; run?: () => void };
type Switch = { name: string; enabled: boolean; settingsEnabled: boolean };
// The only agents T3 can hide a single skill from; the rest keep every skill.
const skillDrivers = ["claudeAgent", "codex", "opencode"];

function taskRows(projection?: OrchestrationV2ThreadProjection | null) {
  const plan = projection?.plans.findLast(
    (p) => p.kind === "todo_list" && p.status !== "superseded",
  );
  const item = projection?.visibleTurnItems
    .map((r) => r.item)
    .findLast((i) => i.type === "todo_list");
  const steps =
    plan?.kind === "todo_list" && plan.steps.length
      ? plan.steps
      : (item?.steps ?? []);
  const rows = steps.map((s) => ({
    label:
      (s.status === "completed" ? "✓ " : s.status === "running" ? "▶ " : "□ ") +
      s.text,
  }));
  rows.unshift({
    label: steps.length
      ? steps.filter((s) => s.status === "completed").length +
        " of " +
        steps.length +
        " done"
      : "No agent checklist in this thread.",
  });
  return rows;
}
export function Checklist({
  projection,
  enabled,
}: {
  enabled: boolean;
  projection?: OrchestrationV2ThreadProjection | null;
}) {
  const scroll = useRef<ScrollBoxRenderable>(null);
  useKeyboard((key) => {
    if (!enabled || key.defaultPrevented || key.ctrl || key.meta) return;
    const delta = ["up", "k"].includes(key.name)
      ? -1
      : ["down", "j"].includes(key.name)
        ? 1
        : 0;
    if (delta) {
      key.preventDefault();
      scroll.current?.scrollBy(delta);
    }
  });
  return (
    <scrollbox ref={scroll} height="100%">
      {taskRows(projection).map((row, i) => (
        <text key={i} fg={i === 0 ? theme.accent : theme.plain}>
          {row.label}
        </text>
      ))}
    </scrollbox>
  );
}

export function ThreadTools({
  page,
  client,
  thread,
  projection,
  health,
  jump,
  close,
  height,
  signIns = [],
  signIn,
  repo,
  useRepo,
}: {
  /** The repository folder files, branches and pull requests are pointed at, if not the thread's. */
  repo?: string;
  useRepo?: (repo?: Repository) => void;
  page: ToolPage;
  client: Client;
  thread?: OrchestrationV2ThreadShell;
  projection?: OrchestrationV2ThreadProjection | null;
  health?: string;
  jump: (mark: Bookmark) => void;
  close: () => void;
  height: number;
  signIns?: readonly McpSignInTarget[];
  signIn?: (target: McpSignInTarget) => void;
}) {
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState<string>();
  const [configured, setConfigured] = useState<string[]>([]);
  const [servers, setServers] =
    useState<Awaited<ReturnType<Client["threadTools"]>>>();
  const [status, setStatus] = useState("");
  const [repositories, setRepositories] = useState<Repository[]>();
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const scroll = useRef<ScrollBoxRenderable>(null);
  const { width } = useTerminalDimensions();
  // The shell can lag a change just sent; the next one must not drop it.
  const sent = useRef<ThreadToolOverrides>(undefined);
  const known = JSON.stringify(thread?.toolOverrides ?? {});
  useEffect(() => {
    sent.current = undefined;
  }, [known]);
  const driverOf = () =>
    client.registry
      .get(client.providers)
      .find((p) => p.instanceId === thread?.providerInstanceId)?.driver ??
    thread?.providerInstanceId ??
    "";
  useEffect(() => {
    if ((page !== "mcp" && page !== "skills") || !thread) return;
    let active = true;
    if (!servers) setStatus("Reading thread configuration…");
    client.threadTools(thread.id).then(
      (result) => {
        if (active) {
          setServers(result);
          setStatus("");
        }
      },
      async () => {
        if (page === "skills") {
          if (active) setStatus("This server can't switch skills per thread.");
          return;
        }
        const snapshot = client.registry.get(client.snapshot);
        const cwd =
          thread.worktreePath ??
          snapshot?.projects.find((p) => p.id === thread.projectId)
            ?.workspaceRoot;
        const local = client.boundary.localHost
          ? await localMcpConfig(driverOf(), cwd)
          : [];
        if (active) {
          setConfigured(local);
          setStatus(
            "Server inventory unavailable · provider configuration and observed calls only",
          );
        }
      },
    );
    return () => {
      active = false;
    };
  }, [page, client, thread?.id, revision, known]);
  useEffect(() => {
    if (page !== "repos" || !thread) return;
    const project = client.registry
      .get(client.snapshot)
      ?.projects.find((p) => p.id === thread.projectId);
    if (!isMultiRepo(project)) {
      setStatus("This project has one folder, or the server is too old for several repositories.");
      return;
    }
    let active = true;
    if (!repositories) setStatus("Reading repositories…");
    readRepositories(client, thread.projectId, thread.worktreePath).then(
      (result) => {
        if (!active) return;
        setRepositories(result);
        setStatus("");
      },
      () => active && setStatus("Could not list this project's repositories."),
    );
    return () => {
      active = false;
    };
  }, [page, client, thread?.id, thread?.worktreePath, revision]);
  async function addRepository(target: Repository) {
    if (!thread || busy) return;
    setBusy(true);
    setStatus(`Adding ${target.name}…`);
    try {
      await client.repositories.add({ threadId: thread.id, repositoryPath: target.path });
      setStatus("");
      setRevision((n) => n + 1);
    } catch (cause) {
      setStatus(cause instanceof Error && cause.message ? cause.message : "Could not add it.");
    } finally {
      setBusy(false);
    }
  }
  /** Flips one server or skill for this thread; matching settings again drops the override. */
  async function toggle(kind: "mcpServers" | "skills", entry: Switch) {
    if (!thread || busy) return;
    const overrides = sent.current ?? thread.toolOverrides ?? {};
    // The server matches skill names ignoring case, server names exactly.
    const key = (name: string) => (kind === "skills" ? name.toLowerCase() : name);
    const switches = Object.fromEntries(
      Object.entries(overrides[kind] ?? {}).filter(([name]) => key(name) !== key(entry.name)),
    );
    if (entry.enabled === entry.settingsEnabled) switches[entry.name] = !entry.enabled;
    const toolOverrides = { ...overrides, [kind]: switches };
    setBusy(true);
    try {
      await client.dispatch({
        type: "thread.tool-overrides.set",
        commandId: CommandId.make(crypto.randomUUID()),
        threadId: thread.id,
        toolOverrides,
      });
      sent.current = toolOverrides;
      setStatus("");
      setRevision((n) => n + 1);
    } catch {
      setStatus("Change refused. Finish active work and check server permissions.");
    } finally {
      setBusy(false);
    }
  }
  const switchRow = (kind: "mcpServers" | "skills", entry: Switch): Row => ({
    label: entry.enabled ? "  Disable in this thread" : "  Enable in this thread",
    run: () => void toggle(kind, entry),
  });
  let rows: Row[] = [];
  if (page === "health")
    rows = [
      { label: health ?? "Host metrics unavailable for this connection." },
    ];
  if (page === "tasks") {
    rows = taskRows(projection);
  }
  if (page === "repos")
    for (const entry of repositories ?? []) {
      const kind = entry.state !== "git" ? entry.state
        : entry.ownWorktree ? "own worktree"
        : thread?.worktreePath ? "shared original" : "git";
      rows.push({ label: `${entry.name} · ${kind} · ${entry.cwd}` });
      if (entry.state !== "missing" && useRepo)
        rows.push(
          repo === entry.cwd
            ? { label: "  In use · go back to the thread folder", run: () => useRepo() }
            : {
                label:
                  entry.state === "git"
                    ? "  Use for files, branches and pull requests"
                    : "  Browse its files",
                run: () => useRepo(entry),
              },
        );
      if (entry.addable)
        rows.push({ label: "  Add to this thread's worktrees", run: () => void addRepository(entry) });
    }
  if (page === "bookmarks" && thread) {
    try {
      rows = (client.boundary.marks?.bookmarks(thread.projectId) ?? []).map(
        (mark) => ({
          label:
            (client.registry
              .get(client.snapshot)
              ?.threads.find((t) => t.id === mark.thread)?.title ??
              "Saved thread") +
            " · " +
            mark.label,
          run: () => jump(mark),
        }),
      );
    } catch {
      rows = [{ label: "Could not read bookmarks." }];
    }
    if (!rows.length)
      rows.push({ label: "Right-click a message and choose Add bookmark." });
  }
  if (page === "mcp") {
    const history = new Map<string, Map<string, boolean>>();
    const labels = new Map<string, string>();
    for (const entry of configured) labels.set(entry.split(" · ")[0]!, entry);
    if (!servers && status.startsWith("Server inventory unavailable"))
      labels.set("t3-code", "t3-code · T3 built-in integration");
    for (const { item } of projection?.visibleTurnItems ?? []) {
      if (item.type !== "dynamic_tool" || !item.toolName) continue;
      const match =
        /^mcp__(.+?)__(.+)$/.exec(item.toolName) ??
        /^([^.]+)\.(.+)$/.exec(item.toolName);
      if (!match) continue;
      const [, server, tool] = match;
      const calls = history.get(server!) ?? new Map<string, boolean>();
      calls.set(tool!, item.status === "failed");
      history.set(server!, calls);
      if (!labels.has(server!))
        labels.set(server!, server! + " · recorded namespace");
    }
    for (const server of servers?.mcpServers ?? [])
      labels.set(
        server.name,
        (server.enabled ? "✓ " : "□ ") +
          server.name +
          " · " +
          server.definedBy +
          " default " +
          (server.settingsEnabled ? "on" : "off"),
      );
    // Open sign-in warnings first, so a dismissed banner still has a way in.
    for (const target of signIns)
      rows.push({ label: "! Sign in to " + target.input.server, run: () => signIn?.(target) });
    for (const [name, label] of labels) {
      rows.push({
        label: (expanded === name ? "▾ " : "▸ ") + label,
        run: () => setExpanded(expanded === name ? undefined : name),
      });
      if (expanded !== name) continue;
      const s = servers?.mcpServers.find((server) => server.name === name);
      if (s) {
        rows.push(switchRow("mcpServers", s));
        if (s.summary) rows.push({ label: "  " + s.summary });
      }
      const calls = history.get(name);
      if (!calls?.size)
        rows.push({ label: "  No tools recorded in loaded history" });
      for (const [tool, failed] of calls ?? [])
        rows.push({
          label: "  " + tool + (failed ? " · last call failed" : ""),
        });
    }
    if (!rows.length && !busy)
      rows.push({ label: "No MCP servers or recorded calls to display." });
  }
  if (page === "skills") {
    if (servers && !skillDrivers.includes(driverOf()))
      rows.push({ label: "This agent can't hide skills; switches here don't reach it." });
    const skills = (servers?.skills ?? []).filter(
      (skill) => thread && skill.providers.includes(thread.providerInstanceId),
    );
    for (const skill of skills) {
      rows.push({
        label:
          (expanded === skill.name ? "▾ " : "▸ ") +
          (skill.enabled ? "✓ " : "□ ") +
          skill.name +
          " · default " +
          (skill.settingsEnabled ? "on" : "off"),
        run: () => setExpanded(expanded === skill.name ? undefined : skill.name),
      });
      if (expanded !== skill.name) continue;
      rows.push(switchRow("skills", skill));
      if (skill.description) rows.push({ label: "  " + skill.description });
    }
    if (servers && !skills.length)
      rows.push({ label: "No skills for this thread's agent." });
  }
  const selected = Math.max(0, Math.min(index, rows.length - 1));
  useEffect(() => scroll.current?.scrollChildIntoView(`tool-row-${selected}`), [selected, expanded]);
  // Long names and descriptions wrap, so size the box by lines rather than rows.
  const columns = Math.max(10, Math.floor(width * 0.9) - 5);
  const lines = rows.reduce((total, row) => total + Math.ceil((row.label.length + 2) / columns), 0);
  const move = (delta: number) =>
    setIndex(Math.max(0, Math.min(rows.length - 1, selected + delta)));
  useKeyboard((key) => {
    if (key.defaultPrevented) return;
    if (key.name === "up" || key.name === "k") move(-1);
    else if (key.name === "down" || key.name === "j") move(1);
    else if (key.name === "return") rows[selected]?.run?.();
    else return;
    key.preventDefault();
  });
  return (
    <box
      position="absolute"
      top="12%"
      left="5%"
      width="90%"
      height={Math.min(Math.max(5, lines + (status ? 6 : 4)), Math.max(5, Math.floor(height * .75)))}
      backgroundColor={theme.canvas}
      border
      title={toolTitles[page]}
      titleColor={theme.accent}
      flexDirection="column"
      onMouseScroll={(e) => move(e.scroll?.direction === "up" ? -1 : 1)}
    >

      {status && <text fg={theme.muted} flexShrink={0}>{status}</text>}
      <scrollbox ref={scroll} minHeight={1} flexGrow={1}>
        {rows.map((r, i) => (
          <text
            key={i}
            id={`tool-row-${i}`}
            flexShrink={0}
            fg={selected === i ? theme.accent : theme.plain}
            onMouseUp={(e) => {
              if (e.button === 0) {
                setIndex(i);
                r.run?.();
              }
            }}
          >
            {selected === i ? "› " : "  "}
            {r.label}
          </text>
        ))}
      </scrollbox>
      <text
        fg={theme.accent}
        flexShrink={0}
        onMouseUp={(e) => {
          if (e.button === 0) close();
        }}
      >
        [Esc Close]
      </text>
    </box>
  );
}
