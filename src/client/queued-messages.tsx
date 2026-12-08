/** Messages waiting their turn: bubbles above the composer, as web shows them. */
import type { ThreadId } from "@t3tools/contracts";
import { composerFor } from "./composer-state";
import { copyText } from "./message-actions";
import type { Client } from "./runtime";
import { theme } from "./theme";
import { useClientAtom } from "./screen";

const TEXT_ROWS = 3;

/**
 * The bubbles to draw and the rows they take. Two at most (one on a short screen), starting at the
 * one the keys act on, so a long queue never pushes the transcript away.
 */
export function queuedLayout(client: Client, id: ThreadId, width: number, height: number) {
  const composer = composerFor(client);
  const queued = composer.queued(id);
  const { index, edit } = client.registry.get(composer.queue);
  const selected = queued.length ? index % queued.length : 0;
  const shown = height < 30 ? 1 : 2;
  const first = Math.max(0, Math.min(selected, queued.length - shown));
  const inner = Math.max(1, Math.min(Math.floor(width * 0.75), width - 2) - 4);
  const bubbles = queued.slice(first, first + shown).map((run, offset) => {
    const wrapped = Bun.wrapAnsi(copyText(composer.queuedText(id, run)), inner, { hard: true }).split("\n");
    const lines = wrapped.slice(0, TEXT_ROWS);
    if (wrapped.length > TEXT_ROWS) lines[TEXT_ROWS - 1] = `${lines[TEXT_ROWS - 1]!.slice(0, inner - 1)}…`;
    return {
      run,
      lines,
      width: Math.max(1, ...lines.map((line) => Bun.stringWidth(line))) + 4,
      selected: first + offset === selected,
      editing: run.id === edit,
    };
  });
  const hidden = queued.length - bubbles.length;
  const rows = bubbles.reduce((sum, bubble) => sum + bubble.lines.length + 3, hidden ? 1 : 0);
  return { bubbles, hidden, rows };
}

export function QueuedMessages({
  client,
  id,
  width,
  height,
  enabled,
  onEdit,
}: {
  client: Client;
  id: ThreadId;
  width: number;
  /** Rows of the whole screen. */
  height: number;
  enabled: boolean;
  /** The message went into the composer. */
  onEdit?: () => void;
}) {
  const composer = composerFor(client);
  useClientAtom(client, client.transcripts);
  useClientAtom(client, composer.queue);
  const { bubbles, hidden, rows } = queuedLayout(client, id, width, height);
  if (!rows) return null;
  const tap = (action: () => void) => (event: { button: number }) => {
    if (enabled && event.button === 0) action();
  };
  const button = (label: string, action: () => void) => (
    <text selectable={false} flexShrink={0} fg={theme.accent} onMouseUp={tap(action)}>
      {label}
    </text>
  );
  return (
    <box flexDirection="column" alignItems="flex-end" height={rows} flexShrink={0} paddingRight={1}>
      {bubbles.map(({ run, lines, width, selected, editing }) => (
        <box key={run.id} flexDirection="column" alignItems="flex-end" flexShrink={0}>
          <box
            border
            borderStyle="rounded"
            borderColor={selected ? theme.accent : theme.border}
            width={width}
            height={lines.length + 2}
            paddingX={1}
          >
            <text height={lines.length} wrapMode="none" fg={theme.plain}>
              {lines.join("\n")}
            </text>
          </box>
          <box flexDirection="row" columnGap={1} height={1}>
            <text selectable={false} fg={theme.muted}>
              {editing ? "Editing in the composer" : "Queued"}
            </text>
            {editing ? (
              button("[cancel]", () => composer.leaveQueuedEdit())
            ) : (
              <>
                {button("[send now]", () => void composer.promote(id, run.id))}
                {button("[edit]", () => {
                  composer.editQueued(id, run);
                  onEdit?.();
                })}
                {button("[remove]", () => composer.removeQueued(id, run.id))}
              </>
            )}
          </box>
        </box>
      ))}
      {hidden > 0 && <text fg={theme.muted}>{`+${hidden} more queued · Ctrl+j next`}</text>}
    </box>
  );
}
