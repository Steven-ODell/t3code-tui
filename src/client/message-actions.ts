/** What web offers on a sent message and on a reply: edit from here, copy, prompt link, fork. */
import { rewindFileRestore, repositoryCheckpointScopeIds } from "@t3tools/client-runtime/state/thread-repositories";
import { deriveThreadCheckpointSummaries } from "@t3tools/client-runtime/state/thread-checkpoints";
import {
  CommandId,
  ThreadId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { replaceComposerContextReferences, ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { composerFor } from "./composer-state";
import type { Client } from "./runtime";

/** Web's limit: a longer prompt does not fit in a link. */
const LINK_LIMIT = 8_000;

/** The transcript lists attachments as lines under the text; they are not part of it. */
const withoutAttachments = (text: string) => text.replace(/^!\[[^\]\n]*\]\(t3t-[a-z]+:.*\)$/gm, "");

/** The prompt as typed: without the machine tag t3t adds and without context chips. */
export function typedPrompt(text: string) {
  const plain = replaceComposerContextReferences(withoutAttachments(text), (ref) =>
    ref.kind === "response" || ref.kind === "file" || ref.kind === "image" ? "" : ref.label,
  )
    .trim()
    .replace(/^<from [^>\n]*>\s*/, "");
  return plain === ATTACHMENT_ONLY_BOOTSTRAP_PROMPT ? "" : plain;
}

/** What "copy" puts on the clipboard: chips read as their labels. */
export const copyText = (text: string) =>
  replaceComposerContextReferences(withoutAttachments(text), (ref) => ref.label).trim();

/** Web's "Copy prompt link": opens a new thread on the hosted app with this prompt filled in. */
export function promptLink(text: string): string | null {
  const prompt = typedPrompt(text);
  if (!prompt || prompt.length > LINK_LIMIT) return null;
  const url = new URL("/new", DEFAULT_HOSTED_APP_URL);
  url.searchParams.set("prompt", prompt);
  return url.toString();
}

/** Turns the provider's current session can still return to (web: deriveAvailableRevertTurnCounts). */
function availableTurnCounts(projection: OrchestrationV2ThreadProjection) {
  const available = new Set<number>();
  const session = projection.providerThreads.find((t) => t.id === projection.thread.activeProviderThreadId);
  if (!session?.providerSessionId || session.providerInstanceId !== projection.thread.modelSelection.instanceId)
    return available;
  available.add(0);
  for (const run of projection.runs) {
    if (run.activeAttemptId === null) continue;
    const turns = projection.providerTurns.filter((t) => t.runAttemptId === run.activeAttemptId);
    const attempt = projection.attempts.find((a) => a.id === run.activeAttemptId);
    const turn =
      turns.toSorted((a, b) => b.ordinal - a.ordinal)[0] ??
      projection.providerTurns.find((t) => t.id === attempt?.providerTurnId);
    if (turn?.providerThreadId === session.id) available.add(run.ordinal);
  }
  return available;
}

const UNSETTLED = new Set<string>(["preparing", "queued", "starting", "running", "waiting"]);

/**
 * The messages web offers "Edit from here" on, and how far each rewinds: to the run before it.
 * A snapshot that is missing (no git, a side chat) still marks that place in the conversation.
 */
export function rewindTargets(projection: OrchestrationV2ThreadProjection, hasMoreHistory: boolean) {
  const targets = new Map<string, number>();
  // Nothing to rewind to, or no provider session to take back.
  if (!projection.checkpoints?.length || !projection.providerThreads?.length) return targets;
  const turnCounts = new Map(
    deriveThreadCheckpointSummaries(projection)
      .filter((c) => c.status !== "stale")
      .map((c) => [c.runId, c.checkpointTurnCount] as const),
  );
  const available = availableTurnCounts(projection);
  const fromStart = !hasMoreHistory && revertCheckpoint(projection, 0) !== undefined;
  const byRun = new Map<string, number | undefined>();
  let previous: Parameters<typeof turnCounts.get>[0] | null = null;
  for (const { item, visibility, sourceThreadId, sourceItemId } of projection.visibleTurnItems) {
    if (visibility === "inherited" || item.runId === null) continue;
    if (!byRun.has(item.runId)) {
      byRun.set(item.runId, previous === null ? (fromStart ? 0 : undefined) : turnCounts.get(previous));
      previous = item.runId;
    }
    if (item.type !== "user_message") continue;
    if (item.inputIntent !== "turn_start" && item.inputIntent !== "queued_turn") continue;
    if (projection.runs.some((r) => r.id === item.runId && UNSETTLED.has(r.status))) continue;
    const target = byRun.get(item.runId);
    if (target !== undefined && available.has(target)) targets.set(`${sourceThreadId}/${sourceItemId}`, target);
  }
  return targets;
}

export function canFork(row: OrchestrationV2ProjectedTurnItem) {
  const item = row.item;
  return item.type === "assistant_message" && item.runId !== null && item.status === "completed";
}

function revertCheckpoint(projection: OrchestrationV2ThreadProjection, turnCount: number) {
  const repositories = repositoryCheckpointScopeIds(projection.checkpointScopes);
  return projection.checkpoints.findLast(
    (c) =>
      !repositories.has(c.scopeId) &&
      c.status !== "stale" &&
      (turnCount === 0
        ? c.ordinalWithinScope === 0 && c.appRunOrdinal === null
        : c.appRunOrdinal === turnCount),
  );
}

/**
 * Checks that the message can be rewound to now. `restoreFiles` says whether web would offer
 * "Revert files too": the server refuses it outside an isolated worktree.
 */
export function planRewind(client: Client, threadId: ThreadId, itemId: string) {
  const { projection, history } = client.getThread(threadId);
  const row = projection?.visibleTurnItems.find((r) => String(r.sourceItemId) === itemId);
  const turnCount =
    projection && row
      ? rewindTargets(projection, history.hasMoreHistory).get(`${row.sourceThreadId}/${row.sourceItemId}`)
      : undefined;
  if (!projection || row?.item.type !== "user_message" || turnCount === undefined)
    throw new Error("This message cannot be edited from here");
  const provider = client.registry
    .get(client.providers)
    .find((p) => p.instanceId === projection.thread.modelSelection.instanceId);
  if (provider?.supportsConversationRollback === false)
    throw new Error("This provider does not support reverting conversation history. Start a new thread instead.");
  if (composerFor(client).active(threadId))
    throw new Error("Interrupt the current turn before reverting checkpoints.");
  const checkpoint = revertCheckpoint(projection, turnCount);
  if (!checkpoint) throw new Error("No checkpoint to rewind to");
  const restoreFiles =
    projection.thread.worktreePath !== null &&
    checkpoint.status === "ready" &&
    rewindFileRestore({ projection, checkpoint, taskFolder: undefined }) === "files";
  const pending = client.registry.get(composerFor(client).images)[threadId]?.length ?? 0;
  if (pending + (row.item.attachments?.length ?? 0) > 8)
    throw new Error("Make room for this message's attachments in the composer before rewinding.");
  return { item: row.item, turnCount, checkpoint, restoreFiles };
}

/** Rewinds to before the message, then puts its prompt and attachments back in the composer. */
export async function rewind(
  client: Client,
  threadId: ThreadId,
  itemId: string,
  restoreFiles: boolean,
  timeoutMs = 120_000,
) {
  const plan = planRewind(client, threadId, itemId);
  if (restoreFiles && !plan.restoreFiles) throw new Error("Files cannot be restored for this thread");
  const composer = composerFor(client);
  // Read the attachments first: the rewind may remove them from the server.
  const attachments = await Promise.all(
    (plan.item.attachments ?? []).map(async (a) => {
      if (a.type !== "image" && a.type !== "file")
        throw new Error("This message has an attachment that cannot be restored.");
      const response = await fetch(await client.pageUrl(a.id, a.mimeType), {
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`Could not restore attachment: ${a.name}`);
      return {
        type: a.type === "image" ? ("image" as const) : ("file" as const),
        name: a.name,
        mimeType: a.mimeType,
        bytes: new Uint8Array(await response.arrayBuffer()),
      };
    }),
  );
  const commandId = CommandId.make(crypto.randomUUID());
  let unsubscribe = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = new Promise<void>((resolve, reject) => {
    const inspect = () => {
      const now = client.getThread(threadId).projection;
      const failure = now?.thread.rollbackFailure;
      if (failure?.requestId === commandId) reject(new Error(failure.message));
      else if (now?.runs.some((run) => run.id === plan.item.runId && run.status === "rolled_back"))
        resolve();
    };
    unsubscribe = client.registry.subscribe(client.transcripts, inspect);
    timer = setTimeout(() => reject(new Error("The rewind was not confirmed; check the thread")), timeoutMs);
  });
  done.catch(() => {});
  try {
    await client.dispatch({
      type: "checkpoint.rollback",
      commandId,
      threadId,
      scopeId: plan.checkpoint.scopeId,
      checkpointId: plan.checkpoint.id,
      restoreFiles,
    });
    await done;
  } finally {
    clearTimeout(timer);
    unsubscribe();
  }
  const restored = typedPrompt(plan.item.text);
  const draft = client.registry.get(composer.drafts)[threadId] ?? "";
  if (restored) composer.setDraft(threadId, draft ? `${draft}\n\n${restored}` : restored);
  for (const attachment of attachments) composer.restoreAttachment(threadId, attachment);
}

/** Web's "Fork from this response": a new thread holding the history up to that run. */
export async function forkFrom(client: Client, threadId: ThreadId, itemId: string) {
  const projection = client.getThread(threadId).projection;
  const row = projection?.visibleTurnItems.find((r) => String(r.sourceItemId) === itemId);
  if (!projection || !row || !canFork(row) || row.item.runId === null)
    throw new Error("Fork needs a finished response");
  const target = ThreadId.make(crypto.randomUUID());
  await client.dispatch({
    type: "thread.fork",
    commandId: CommandId.make(crypto.randomUUID()),
    sourceThreadId: row.sourceThreadId,
    targetThreadId: target,
    sourcePoint: { type: "run", runId: row.item.runId },
    title: `${projection.thread.title} fork`,
    createdBy: "user",
    creationSource: "web",
  });
  client.openThread(target);
  return target;
}
