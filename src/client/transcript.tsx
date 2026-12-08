import { canFork, forkFrom, planRewind, rewind, rewindTargets } from "./message-actions";
import { theme } from "./theme";
import { useMemo, useState } from "react";
import { useKeyboard, useRenderer } from "@opentui/react";
import { hintFor } from "./keymap";
import {
  turnItemNeedsDetailFetch,
  turnItemDetailRevision,
} from "@t3tools/client-runtime/work-log/item-detail";
import { EnvironmentId } from "@t3tools/contracts";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { workMessages } from "./work-log";
import { currentActivity } from "./activity";
import { ActivityRow } from "./activity-row";
import { setReply } from "./reply";
import { MarkdownCache } from "./markdown";
import { useClientAtom } from "./screen";
import type { Client } from "./runtime";
import { TranscriptViewport } from "./transcript-viewport";
export { TranscriptViewport } from "./transcript-viewport";
const SINGLE_ENVIRONMENT = EnvironmentId.make("t3t");
export function ThreadTranscript({
  client,
  width,
  height,
  enabled,
  keyboardEnabled = true,
  effects,
  openFile,
  openDiff,
  openAgent,
  threadId, bookmarkJump, jumpDone, onReply,
}: {
  /** Shows this thread instead of the selected one: the agent view's child. */
  bookmarkJump?: import("./thread-marks").Bookmark;
  jumpDone?: () => void;
  /** Enables "Reply to this response"; called once one is picked. */
  onReply?: () => void;
  threadId?: import("@t3tools/contracts").ThreadId;
  /** A subagent item with a child thread opens that thread instead of expanding. */
  openAgent?: (threadId: import("@t3tools/contracts").ThreadId) => void;
  effects?: import("../actions").Actions;
  openFile?: (path: string) => void;
  openDiff?: (target: import("./diff").DiffTarget) => void;
  client: Client;
  width: number;
  height: number;
  enabled: boolean;
  keyboardEnabled?: boolean;
}) {
  const renderer = useRenderer();
  useKeyboard((key) => {
    if (renderer.currentFocusedRenderable?.id === "transcript-search") return;
    if (enabled && keyboardEnabled && key.name === "r") void client.retry();
  });
  const selectedId = useClientAtom(client, client.selectedThreadId);
  const id = threadId ?? selectedId;
  const states = useClientAtom(client, client.transcripts);
  const shell = useClientAtom(client, client.snapshot);
  const status = useClientAtom(client, client.status);
  const [caches] = useState(() => new Map<string, MarkdownCache>());
  const [anchors, setAnchors] = useState(new Map<string, string | null>());
  const state = id ? states.get(id) : undefined;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [details, setDetails] = useState(
    new Map<
      string,
      {
        revision: string;
        item?: import("@t3tools/contracts").OrchestrationV2TurnItem;
        message?: string;
      }
    >(),
  );
  const visibleRows = useMemo(() => state?.projection?.visibleTurnItems ?? [], [state?.projection]);
  const items = useMemo(() => {
    const rows = visibleRows.map((row) => {
      const detail = details.get(`${row.sourceThreadId}/${row.sourceItemId}`);
      return detail?.item && detail.revision === turnItemDetailRevision(row.item)
        ? { ...row, item: detail.item }
        : row;
    });
    const projection = state?.projection;
    const can = new Map<string, "edit" | "fork">();
    if (projection) {
      const editable = rewindTargets(projection, state.history.hasMoreHistory);
      for (const row of rows) {
        const key = `${row.sourceThreadId}/${row.sourceItemId}`;
        if (editable.has(key)) can.set(key, "edit");
        else if (canFork(row)) can.set(key, "fork");
      }
    }
    const steers = new Map<string, "sent" | "waiting">(
      rows.flatMap(({ item, sourceThreadId, sourceItemId }) =>
        item.type === "user_message" &&
        (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer")
          ? [[`${sourceThreadId}/${sourceItemId}`, item.status === "pending" ? "waiting" : "sent"] as const]
          : [],
      ),
    );
    return workMessages(rows, expanded).map((raw, index, all) => {
      const mark = can.get(String(raw.id));
      // As web: back-to-back steers share one marker.
      const steer = steers.has(String(all[index - 1]?.id)) ? undefined : steers.get(String(raw.id));
      const message = mark || steer ? { ...raw, ...(mark && { can: mark }), ...(steer && { steer }) } : raw;
      const detail = details.get(String(message.id));
      return expanded.has(String(message.id)) && detail?.message
        ? { ...message, text: `${message.text}\n${detail.message}` }
        : message;
    });
  }, [visibleRows, expanded, details, state?.projection, state?.history.hasMoreHistory]);
  const activate = (key: string) => {
    const changed = visibleRows.find((row) => `${row.sourceThreadId}/${row.sourceItemId}` === key);
    if (changed?.item.type === "subagent" && changed.item.childThreadId && openAgent) {
      openAgent(changed.item.childThreadId);
      return;
    }
    if (changed?.item.type === "file_change" && openDiff && state?.projection) {
      const checkpoint = state.projection.checkpoints.find((c) => c.runId === changed.item.runId);
      if (checkpoint?.appRunOrdinal != null) {
        openDiff({
          threadId: changed.sourceThreadId,
          turn: checkpoint.appRunOrdinal,
          path: changed.item.fileName,
        });
        return;
      }
    }
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    const row = visibleRows.find((row) => `${row.sourceThreadId}/${row.sourceItemId}` === key);
    if (!row || expanded.has(key) || !turnItemNeedsDetailFetch(row.item)) return;
    const revision = turnItemDetailRevision(row.item);
    const existing = details.get(key);
    if (
      existing?.revision === revision &&
      (existing.item || existing.message === "Loading detail…")
    )
      return;
    setDetails((old) => new Map(old).set(key, { revision, message: "Loading detail…" }));
    void client
      .fetchItem({ threadId: row.sourceThreadId, itemId: row.sourceItemId, revision })
      .then(
        (result) => {
          setDetails((old) =>
            new Map(old).set(
              key,
              result.item
                ? { revision, item: result.item }
                : { revision, message: "Detail unavailable. Collapse and expand to retry." },
            ),
          );
        },
        () =>
          setDetails((old) =>
            new Map(old).set(key, {
              revision,
              message: "Detail unavailable. Collapse and expand to retry.",
            }),
          ),
      );
  };
  const itemOf = (message: { id: string | number }) =>
    String(visibleRows.find(row => `${row.sourceThreadId}/${row.sourceItemId}` === String(message.id))?.sourceItemId ?? "");
  if (!id) return <text fg={theme.plain}>Select a thread</text>;
  if (!state?.projection)
    return (
      <box flexDirection="column">
        <text fg={theme.plain}>{shell?.threads.find((t) => t.id === id)?.title}</text>
        <text fg={theme.plain}>
          {state?.error ?? (status === "live" ? "Loading transcript…" : "Transcript disconnected")}
        </text>
      </box>
    );
  const notice =
    state.error ??
    (state.unsupported
      ? `Unsupported server item · open this thread in Web (${hintFor("web")}).`
      : null) ??
    (status !== "live" ? "Transcript disconnected. Retry (r)." : null);
  if (!caches.has(id)) caches.set(id, new MarkdownCache());
  const rawThread = shell?.threads.find((t) => t.id === id);
  const activity = currentActivity(
    rawThread && presentThreadShell(SINGLE_ENVIRONMENT, rawThread),
    visibleRows,
  );
  return (
    <box flexDirection="column">
      {notice && (
        <box
          height={1}
          onMouseUp={(event) => {
            if (enabled && event.button === 0) void client.retry();
          }}
        >
          <text fg={theme.plain}>{notice}</text>
        </box>
      )}
      <TranscriptViewport
        effects={effects}
        openFile={openFile}
        cwd={
          shell?.threads.find((t) => t.id === id)?.worktreePath ??
          shell?.projects.find((p) => p.id === shell.threads.find((t) => t.id === id)?.projectId)
            ?.workspaceRoot
        }
        activate={activate}
        jumpMessage={bookmarkJump?.thread === id ? bookmarkJump.message : undefined}
        jumpDone={jumpDone}
        reply={onReply ? message => {
          const item = visibleRows.find(row => `${row.sourceThreadId}/${row.sourceItemId}` === String(message.id));
          if (item?.item.type !== "assistant_message" || item.item.streaming || !item.item.text.trim()) return false;
          setReply(client, id, {messageId:item.item.messageId, itemId:item.sourceItemId, text:item.item.text});
          onReply();
          return true;
        } : undefined}
        edit={onReply ? {
          check: message => planRewind(client, id, itemOf(message)),
          run: async (message, restoreFiles) => {
            await rewind(client, id, itemOf(message), restoreFiles);
            onReply();
          },
        } : undefined}
        fork={onReply ? message => forkFrom(client, id, itemOf(message)) : undefined}
        bookmarked={message => client.boundary.marks?.bookmarks(state.projection!.thread.projectId).some(mark => mark.thread === id && mark.message === String(message.id)) ?? false}
        bookmark={client.boundary.marks ? message => {
          const saved = client.boundary.marks!.toggle({project:state.projection!.thread.projectId, thread:id, message:String(message.id), label:message.text.replace(/\s+/g," ").trim().slice(0,160) || message.kind});
          return saved ? "★ Bookmark saved" : "Bookmark removed";
        } : undefined}
        measuredCache={caches.get(id)}
        key={id}
        items={items}
        width={width}
        height={height - (notice ? 1 : 0) - 1}
        enabled={enabled}
        keyboardEnabled={keyboardEnabled}
        history={state.history}
        loadEarlier={() => client.loadEarlier(id)}
        anchorState={{
          value: anchors.get(id) ?? null,
          set: (value) => setAnchors((old) => new Map(old).set(id, value)),
        }}
      />
      <ActivityRow activity={activity} width={width} />
    </box>
  );
}
