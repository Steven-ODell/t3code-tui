import { toolTitles, type ToolPage } from "./thread-tools";
import { isMultiRepo } from "./repositories";
import { theme } from "./theme";
import { useEffect, useState } from "react";
import { useKeyboard } from "@opentui/react";
import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  type OrchestrationThreadSearchMatch,
  type ThreadId,
} from "@t3tools/contracts";
import {
  allThreads,
  fuzzyScore,
  threadActions,
  type createThreadActions,
  type ThreadAction,
} from "./thread-actions";
import type { Client } from "./runtime";
import { useClientAtom } from "./screen";
import { threadBadge, wrapName } from "./sidebar";
import { pendingCard, requestKey } from "./requests";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import * as DateTime from "effect/DateTime";
import { useLayout } from "./layout-context";
import {
  rowText,
  useWheelTop,
  windowWithHint,
  wrapWords,
} from "./model-picker";

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, 220);

export function attentionReason(thread: OrchestrationV2ThreadShell, visited: number | undefined, now: string) {
  if (thread.archivedAt || thread.deletedAt || thread.settledOverride === "settled" ||
      thread.lineage.relationshipToParent === "subagent") return;
  if (thread.snoozedUntil && effectiveSnoozed(presentThreadShell(EnvironmentId.make("t3t"), thread), { now })) return;
  const request = thread.pendingRuntimeRequest;
  if (request?.kind === "user_input") return { priority: 0, label: "Question" };
  if (request && request.kind !== "dynamic_tool_call" && request.kind !== "auth_refresh") {
    return { priority: 0, label: "Approval" };
  }
  const badge = threadBadge(thread, visited);
  if (badge === "? waiting" && !request) return { priority: 0, label: "Waiting" };
  if (badge === "× failed" || badge.startsWith("◷ limited")) {
    return { priority: 1, label: thread.lastError ? `Failed: ${oneLine(thread.lastError)}` : badge };
  }
  if (badge === "● unread") return { priority: 2, label: "Ready to review" };
}

export function ThreadPalette({
  client,
  mode,
  target,
  actions,
  close,
  newThread,
  attention,
  openTools,
  width,
  height,
}: {
  client: Client;
  mode: "palette" | "attention" | "search" | "menu";
  target?: OrchestrationV2ThreadShell;
  actions: ReturnType<typeof createThreadActions>;
  close: () => void;
  newThread?: () => void;
  openTools?: (page: ToolPage) => void;
  attention?: () => void;
  width: number;
  height: number;
}) {
  const compact = useLayout().compact;
  useClientAtom(client, client.snapshot);
  const environment = useClientAtom(client, client.environment);
  useClientAtom(client, client.archives);
  const visited = useClientAtom(client, client.visitedThreads);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [prompt, setPrompt] = useState<"rename" | "delete">();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<
    readonly OrchestrationThreadSearchMatch[]
  >([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (mode !== "search") return;
    let stale = false;
    const valid = query.trim().length >= 2;
    if (!valid) return;
    const timer = setTimeout(() => {
      void client
        .search(query.trim().slice(0, 200))
        .then((result) => {
          if (!stale) setMatches(result.matches);
        })
        .catch(() => {
          if (!stale) setError("Search failed. Change query to retry.");
        })
        .finally(() => {
          if (!stale) setLoading(false);
        });
    }, 180);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [client, mode, query]);
  const threads = allThreads(client);
  const attentionRows = mode === "attention" ? threads
    .flatMap((thread) => {
      const reason = attentionReason(thread, visited.get(thread.id), new Date(client.now()).toISOString());
      return reason ? [{ thread, ...reason }] : [];
    })
    .sort((a, b) => a.priority - b.priority ||
      DateTime.toEpochMillis(b.thread.updatedAt) - DateTime.toEpochMillis(a.thread.updatedAt)) : [];
  const [details, setDetails] = useState<Record<string, string>>({});
  // A new request ID gets a new lookup. Loading is read-only and stops when the view closes.
  const requests = JSON.stringify(attentionRows.flatMap(({ thread }) =>
    thread.pendingRuntimeRequest ? [[thread.id, thread.pendingRuntimeRequest.id]] : [],
  ));
  useEffect(() => {
    if (mode !== "attention") return;
    const abort = new AbortController();
    void (async () => {
      for (const [id, requestId] of JSON.parse(requests) as [ThreadId, string][]) {
        if (abort.signal.aborted) break;
        const loaded = pendingCard(client.getThread(id).projection);
        try {
          const card = loaded && requestKey(loaded) === requestId
            ? loaded
            : pendingCard(await client.fetchThreadProjection(id, abort.signal));
          if (!card || requestKey(card) !== requestId || abort.signal.aborted) continue;
          const detail = card.kind === "question" ? card.item.questions[0]?.question
            : card.kind === "approval" ? card.item.detail || card.item.reason : undefined;
          if (detail) setDetails((previous) => ({ ...previous, [requestId]: oneLine(detail) }));
        } catch {
          // The row still shows the request kind if the details are unavailable.
        }
      }
    })();
    return () => abort.abort();
  }, [client, mode, requests]);
  const title = mode === "attention" ? "Needs you"
    : mode === "search" ? "Cross-thread search"
      : mode === "menu" ? "Thread actions" : "Actions and thread search";
  const noResults = mode === "attention" && !query ? "You're caught up" : "No results";
  type Row = {
    key: string;
    label: string;
    action?: ThreadAction | "undo" | "attention";
    thread?: OrchestrationV2ThreadShell;
    toolPage?: ToolPage;
    id?: OrchestrationThreadSearchMatch["threadId"];
  };
  const candidates: Row[] =
    mode === "search"
      ? matches.map((match, index) => ({
          key: `${match.threadId}:${index}`,
          id: match.threadId,
          label: `${threads.find((t) => t.id === match.threadId)?.title ?? match.threadId} · ${match.source}: ${match.snippet}`,
        }))
      : mode === "attention" ? attentionRows.map(({ thread, label }) => {
          const request = thread.pendingRuntimeRequest;
          const detail = request && details[request.id];
          return { key: thread.id, thread, label: `${thread.title} · ${label}${detail ? `: ${detail}` : ""}` };
        })
      : [
          ...(openTools && mode === "palette" ? (["mcp", "skills", "repos", "bookmarks"] as const).filter((page) => page !== "repos" || isMultiRepo(
            client.registry.get(client.snapshot)?.projects.find((p) => p.id === target?.projectId),
          )).map(page => ({
            key: page, toolPage:page,label:toolTitles[page],
          })) : []),
          ...[...threadActions, "undo" as const].filter((action) =>
            (action !== "snooze" && action !== "unsnooze") || environment?.capabilities.threadSnooze,
          ).map((action) => ({
            key: action,
            action,
            label:
              action === "undo"
                ? "Undo last action"
                : action === "snooze" ? "Snooze indefinitely"
                : `${action === "delete" ? "Delete permanently…" : action[0]!.toUpperCase() + action.slice(1)}${action === "new" ? " thread" : ""}`,
          })),
          ...(mode === "palette" && attention
            ? [{ key: "attention", action: "attention" as const, label: "Needs you" }] : []),
          ...(mode === "palette"
            ? threads.map((thread) => ({
                key: thread.id,
                thread,
                label: `${thread.archivedAt ? "[archived] " : ""}${thread.title}`,
              }))
            : []),
        ];
  const rows =
    mode === "search"
      ? candidates
      : candidates
          .map((row) => ({ row, score: fuzzyScore(row.label, query) }))
          .filter((entry) => entry.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((entry) => entry.row);
  const index = Math.min(cursor, Math.max(0, rows.length - 1));
  async function execute(row?: Row) {
    if (busy || !row) return;
    setError("");
    if (row.toolPage) { openTools?.(row.toolPage); return; }
    if (row.action === "attention") {
      attention?.();
      return;
    }
    if (row.action === "new" && newThread) {
      newThread();
      return;
    }
    if (row.action === "rename" || row.action === "delete") {
      setPrompt(row.action);
      setQuery("");
      return;
    }
    setBusy(true);
    try {
      if (row.action === "undo") await actions.undo();
      else if (row.action) await actions.run(row.action, target);
      else if (row.thread || row.id)
        client.openThread(row.thread?.id ?? row.id!);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!prompt) return execute(rows[index]);
    if (busy) return;
    if (prompt === "delete" && query !== "DELETE") {
      setError("Type DELETE to confirm");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await actions.run(prompt, target, query, true);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }
  useKeyboard((key) => {
    if (key.defaultPrevented) return;
    if (key.name === "escape") {
      key.preventDefault();
      close();
    }
    if (key.name === "return") {
      key.preventDefault();
      void submit();
    }
    if (!prompt && (key.name === "up" || key.name === "down")) {
      key.preventDefault();
      setCursor(
        Math.max(
          0,
          Math.min(rows.length - 1, index + (key.name === "up" ? -1 : 1)),
        ),
      );
    }
  });
  const panelWidth = Math.min(70, width);
  const { top: wheelTop, onWheel } = useWheelTop(
    index,
    rows.length + (prompt ? 1000 : 0),
  );
  if (compact) {
    // Phone sizes: the panel takes the whole screen; rows are wrapped whole and counted so the
    // filter, at least three rows and the buttons always show.
    const inner = panelWidth - 2;
    const titleLines = wrapWords(prompt === "delete" ? "Permanent delete · cannot be undone"
      : prompt === "rename" ? "Rename thread" : title, inner);
    const targetLines = target ? wrapWords(target.title, inner) : [];
    const errorLines = error ? wrapWords(error, inner) : [];
    const note = prompt
      ? ""
      : loading && !rows.length
        ? "Searching…"
        : !rows.length
          ? mode === "search" && query.length < 2
            ? "Enter at least two characters"
            : noResults
          : "";
    const noteLines = note ? wrapWords(note, inner) : [];
    const hint = busy ? "Working…" : "↑/↓ choose · Enter select · Esc close";
    const hintLines = wrapWords(hint, inner);
    const fixed =
      titleLines.length + targetLines.length + 1 + errorLines.length + 1;
    const { win, hint: showHint } = prompt
      ? { win: { start: 0, rows: [] as string[][], last: 0 }, hint: true }
      : windowWithHint(
          rows.map((row) => row.label),
          index,
          inner - 2,
          Math.max(1, height - 2 - fixed - noteLines.length),
          hintLines.length,
          wheelTop,
        );
    return (
      <box position="absolute" left={0} top={0} width="100%" height="100%">
        <box
          position="absolute"
          left={Math.max(0, Math.floor((width - panelWidth) / 2))}
          top={0}
          width={panelWidth}
          height={height}
          border
          borderColor={theme.accent}
          backgroundColor={theme.canvas}
          flexDirection="column"
          onMouseScroll={onWheel(win.start, win.last)}
        >
          <text fg={theme.accent} height={titleLines.length} wrapMode="none">
            {titleLines.join("\n")}
          </text>
          {target && (
            <text fg={theme.muted} height={targetLines.length} wrapMode="none">
              {targetLines.join("\n")}
            </text>
          )}
          <input
            focused
            value={query}
            placeholderColor={theme.muted}
            placeholder={
              prompt === "delete"
                ? "Type DELETE"
                : prompt === "rename"
                  ? "New title"
                  : "Type to search…"
            }
            onInput={(text) => {
              setQuery(text);
              setCursor(0);
              setMatches([]);
              setError("");
              setLoading(mode === "search" && text.trim().length >= 2);
            }}
          />
          <box flexGrow={1} flexDirection="column">
            {win.rows.map((lines, offset) => {
              const row = rows[win.start + offset]!;
              const active = row === rows[index];
              return (
                <text
                  key={row.key}
                  height={lines.length}
                  wrapMode="none"
                  fg={active ? theme.strong : theme.text}
                  bg={active ? theme.highlight : undefined}
                  onMouseUp={(event) => {
                    if (event.button === 0) void execute(row);
                  }}
                >
                  {rowText(lines, active)}
                </text>
              );
            })}
            {noteLines.length > 0 && (
              <text fg={theme.plain} height={noteLines.length} wrapMode="none">
                {noteLines.join("\n")}
              </text>
            )}
          </box>
          {errorLines.length > 0 && (
            <text fg={theme.red} height={errorLines.length} wrapMode="none">
              {errorLines.join("\n")}
            </text>
          )}
          {showHint && (
            <text fg={theme.muted} height={hintLines.length} wrapMode="none">
              {hintLines.join("\n")}
            </text>
          )}
          <box flexDirection="row">
            <text
              fg={theme.plain}
              onMouseUp={(e) => {
                if (e.button === 0) void submit();
              }}
            >
              [ Enter select ]{" "}
            </text>
            <text
              fg={theme.plain}
              onMouseUp={(e) => {
                if (e.button === 0) close();
              }}
            >
              [ Esc Close ]
            </text>
          </box>
        </box>
      </box>
    );
  }
  const capacity = Math.max(1, height - 12);
  const visible: Row[] = [];
  let used = 0;
  const desktopStart = mode === "attention" && wheelTop !== undefined
    ? wheelTop : Math.max(0, index - 2);
  for (const row of rows.slice(desktopStart)) {
    const size = wrapName(row.label, panelWidth - 6).length;
    if (used + size > capacity && visible.length) break;
    visible.push(row);
    used += size;
  }
  return (
    <box position="absolute" left={0} top={0} width="100%" height="100%">
      <box
        position="absolute"
        left={Math.max(0, Math.floor((width - panelWidth) / 2))}
        top={2}
        width={panelWidth}
        height={Math.max(8, height - 6)}
        onMouseScroll={mode === "attention" ? onWheel(desktopStart, Math.max(0, rows.length - 1)) : undefined}
        border
        borderColor={theme.accent}
        backgroundColor={theme.canvas}
        flexDirection="column"
      >
        <text fg={theme.accent}>
          {prompt
            ? prompt === "delete"
              ? "Permanent delete · cannot be undone"
              : "Rename thread"
            : title}
        </text>
        {target && <text fg={theme.muted}>{target.title}</text>}
        <input
          focused
          value={query}
          placeholderColor={theme.muted}
          placeholder={
            prompt === "delete"
              ? "Type DELETE"
              : prompt === "rename"
                ? "New title"
                : "Type to search…"
          }
          onInput={(text) => {
            setQuery(text);
            setCursor(0);
            setMatches([]);
            setError("");
            setLoading(mode === "search" && text.trim().length >= 2);
          }}
        />
        <scrollbox flexGrow={1} scrollY={mode !== "attention"} scrollX={false}>
          {!prompt &&
            visible.map((row) => (
              <text
                key={row.key}
                fg={row === rows[index] ? theme.strong : theme.text}
                bg={row === rows[index] ? theme.highlight : undefined}
                onMouseUp={(event) => {
                  if (event.button === 0) void execute(row);
                }}
              >{`${row === rows[index] ? "› " : "  "}${row.label}`}</text>
            ))}
          {!prompt && !rows.length && (
            <text fg={theme.plain}>
              {loading
                ? "Searching…"
                : mode === "search" && query.length < 2
                  ? "Enter at least two characters"
                  : noResults}
            </text>
          )}
        </scrollbox>
        <text fg={theme.red}>{error}</text>
        <text fg={theme.muted}>
          {busy ? "Working…" : "↑/↓ choose · Enter select · Esc close"}
        </text>
        <box flexDirection="row">
          <text
            fg={theme.plain}
            onMouseUp={(e) => {
              if (e.button === 0) void submit();
            }}
          >
            [ Enter select ]{" "}
          </text>
          <text
            fg={theme.plain}
            onMouseUp={(e) => {
              if (e.button === 0) close();
            }}
          >
            [ Esc Close ]
          </text>
        </box>
      </box>
    </box>
  );
}
