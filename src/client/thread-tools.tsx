import { useEffect, useRef, useState } from "react";
import type { ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import {
  CommandId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import type { McpSignInTarget } from "./mcp-sign-in";
import type { Client } from "./runtime";
import { localMcpConfig } from "./mcp-config";
import { theme } from "./theme";
import type { Bookmark } from "./thread-marks";

export const toolTitles = {
  mcp: "MCP servers",
  tasks: "Agent checklist",
  health: "PC health",
  bookmarks: "Project bookmarks",
};
export type ToolPage = keyof typeof toolTitles;
type Row = { label: string; run?: () => void };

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
}: {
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
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (page !== "mcp" || !thread) return;
    let active = true;
    setServers(undefined);
    setStatus("Reading thread configuration…");
    client.threadTools(thread.id).then(
      (result) => {
        if (active) {
          setServers(result);
          setStatus("");
        }
      },
      async () => {
        const snapshot = client.registry.get(client.snapshot);
        const cwd =
          thread.worktreePath ??
          snapshot?.projects.find((p) => p.id === thread.projectId)
            ?.workspaceRoot;
        const providers = client.registry.get(client.providers);
        const driver =
          providers.find((p) => p.instanceId === thread.providerInstanceId)
            ?.driver ?? thread.providerInstanceId;
        const local = client.boundary.localHost
          ? await localMcpConfig(driver, cwd)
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
  }, [page, client, thread?.id, revision]);
  let rows: Row[] = [];
  if (page === "health")
    rows = [
      { label: health ?? "Host metrics unavailable for this connection." },
    ];
  if (page === "tasks") {
    rows = taskRows(projection);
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
      if (s)
        rows.push({
          label: s.enabled
            ? "  Disable in this thread"
            : "  Enable in this thread",
          run: async () => {
            if (!thread || busy) return;
            const overrides = thread.toolOverrides ?? {};
            const mcpServers = {
              ...overrides.mcpServers,
              [s.name]: !s.enabled,
            };
            if (s.enabled !== s.settingsEnabled) delete mcpServers[s.name];
            setBusy(true);
            try {
              await client.dispatch({
                type: "thread.tool-overrides.set",
                commandId: CommandId.make(crypto.randomUUID()),
                threadId: thread.id,
                toolOverrides: { ...overrides, mcpServers },
              });
              setRevision((n) => n + 1);
            } catch (error) {
              setStatus(
                "Change refused. Finish active work and check server permissions.",
              );
            } finally {
              setBusy(false);
            }
          },
        });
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
  const selected = Math.max(0, Math.min(index, rows.length - 1));
  const visible = Math.max(1, Math.floor(height * 0.65) - 5);
  const start = Math.max(0, selected - visible + 1);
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
      height={Math.min(Math.max(5, rows.length + (status ? 6 : 4)), Math.max(5, Math.floor(height * .75)))}
      backgroundColor={theme.canvas}
      border
      title={toolTitles[page]}
      titleColor={theme.accent}
      flexDirection="column"
      onMouseScroll={(e) => move(e.scroll?.direction === "up" ? -1 : 1)}
    >

      {status && <text fg={theme.muted} flexShrink={0}>{status}</text>}
      <scrollbox minHeight={1} flexGrow={1}>
        {rows.slice(start, start + visible).map((r, i) => (
          <text
            key={start + i}
            fg={selected === start + i ? theme.accent : theme.plain}
            onMouseUp={(e) => {
              if (e.button === 0) {
                setIndex(start + i);
                r.run?.();
              }
            }}
          >
            {selected === start + i ? "› " : "  "}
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
