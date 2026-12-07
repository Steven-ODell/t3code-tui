import {
  type EnvironmentId,
  type ExecutionEnvironmentDescriptor,
  type MessageId,
  type OrchestrationMessageContext,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts";
import {
  formatComposerContextReference,
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { Atom } from "effect/reactivity";
import type { Client } from "./runtime";

/** The assistant response the next message of a thread replies to. */
export interface Reply {
  messageId: MessageId;
  itemId: TurnItemId;
  text: string;
}

const pending = new WeakMap<Client, ReturnType<typeof make>>();
const make = () => Atom.make<Record<string, Reply | undefined>>({}).pipe(Atom.keepAlive);

/** Shared by the transcript (picks a response) and the composer (sends the reply). */
export function repliesAtom(client: Client) {
  let atom = pending.get(client);
  if (!atom) pending.set(client, (atom = make()));
  return atom;
}
export function setReply(client: Client, threadId: string, reply: Reply | undefined) {
  const atom = repliesAtom(client);
  client.registry.set(atom, { ...client.registry.get(atom), [threadId]: reply });
}

/** Cut at `max` without splitting a surrogate pair. */
function opening(text: string, max: number) {
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}
export const replyLabel = (text: string) =>
  sanitizeComposerContextLabel(opening(text.replace(/\s+/g, " ").trim(), 64), "response");

/**
 * Releases that understand a `response` context record. Older ones, and forks reporting another
 * version, silently drop it, so they get a quote in the message text instead.
 */
export function supportsResponseContext(version: string | undefined) {
  try {
    return !!version && Bun.semver.satisfies(version, ">=0.1.14 <0.2.0");
  } catch {
    return false;
  }
}

/** The message as sent: web's reference chip and record, or a plain quote. */
export function replyMessage(
  environment: ExecutionEnvironmentDescriptor | null,
  threadId: ThreadId,
  reply: Reply,
  body: string,
): { text: string; context?: OrchestrationMessageContext } {
  if (!environment || !supportsResponseContext(environment.serverVersion)) {
    const full = reply.text.replace(/\s+/g, " ").trim();
    const quote = opening(full, 300);
    return {
      text: `> Replying to your earlier response: ${quote}${quote === full ? "" : "…"}\n\n${body}`,
    };
  }
  const start = reply.text.length - reply.text.trimStart().length;
  const quoted = opening(reply.text.trim(), 300).trimEnd();
  const end = start + quoted.length;
  const contextId = toKindScopedComposerContextId("response", reply.messageId);
  const label = replyLabel(reply.text);
  return {
    text: `${formatComposerContextReference({ kind: "response", contextId, label })}\n\n${body}`,
    context: {
      version: 1,
      records: [
        {
          version: 1,
          kind: "response",
          contextId,
          label,
          itemId: reply.itemId,
          citation: {
            version: 1,
            environmentId: environment.environmentId as EnvironmentId,
            threadId,
            messageId: reply.messageId,
            text: quoted,
            start,
            end,
            prefix: reply.text.slice(Math.max(0, start - 32), start),
            suffix: reply.text.slice(end, end + 32),
          },
        },
      ],
    },
  };
}
