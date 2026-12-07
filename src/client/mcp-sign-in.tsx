import { useEffect, useRef, useState } from "react";
import { useKeyboard } from "@opentui/react";
import type {
  OrchestrationV2ThreadProjection,
  ProviderMcpSignInStartInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { Actions } from "../actions";
import { rememberDismissed, useDismissed, type Notice } from "./notices";
import type { Client } from "./runtime";
import { useClientAtom } from "./screen";
import { theme } from "./theme";

export type McpSignInTarget = {
  /** One per notice, so a later warning about the same server offers the sign-in again. */
  key: string;
  message: string;
  input: ProviderMcpSignInStartInput;
};

/** The latest sign-in warning per MCP server. Servers without the feature never send `mcpSignIn`. */
export function mcpSignInTargets(
  projection: OrchestrationV2ThreadProjection | null | undefined,
): McpSignInTarget[] {
  const latest = new Map<string, McpSignInTarget>();
  for (const { item } of projection?.visibleTurnItems ?? []) {
    if (item.type !== "system_notice" || !item.mcpSignIn || item.providerThreadId === null) continue;
    const { server } = item.mcpSignIn;
    latest.delete(server);
    latest.set(server, {
      key: `mcp:${item.threadId}:${server}:${DateTime.toEpochMillis(item.updatedAt)}`,
      message: item.message,
      input: { threadId: item.threadId, providerThreadId: item.providerThreadId, server },
    });
  }
  return [...latest.values()].reverse();
}

/** The thread's sign-in warning as a banner, and the sign-ins still open (dismissed ones too). */
export function useMcpSignInNotice(
  client: Client,
  projection: OrchestrationV2ThreadProjection | null | undefined,
  open: (target: McpSignInTarget) => void,
): { notice: Notice | null; pending: McpSignInTarget[] } {
  const signedIn = useClientAtom(client, client.mcpSignedIn);
  const dismissed = useDismissed(client);
  const pending = mcpSignInTargets(projection).filter((t) => !signedIn.has(t.key));
  const target = pending.find((t) => !dismissed.keys.has(t.key));
  return {
    pending,
    notice: target
      ? {
          id: target.key,
          text: target.message,
          tone: "warning",
          buttons: [{ label: "Sign in", command: "mcpSignIn", run: () => open(target) }],
          dismiss: () => dismissed.add(target.key),
        }
      : null,
  };
}

type Phase =
  | { step: "starting" }
  | { step: "ready" | "finishing"; url: string; error?: string }
  | { step: "failed"; error: string }
  | { step: "done" };

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === "string" ? error : "request failed";

const chunks = (text: string, size: number) =>
  Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size));

/**
 * Web's paste-back sign-in: approve in any browser, then paste the address it lands on. Nothing
 * needs a browser on this machine, so it works over SSH: copy the link (OSC 52) or click it.
 */
export function McpSignInDialog({
  client,
  effects,
  target,
  close,
  width,
  height,
}: {
  client: Client;
  effects?: Actions;
  target: McpSignInTarget;
  close: () => void;
  width: number;
  height: number;
}) {
  const { server } = target.input;
  const [phase, setPhase] = useState<Phase>({ step: "starting" });
  const [callback, setCallback] = useState("");
  const [note, setNote] = useState("");
  const alive = useRef(true);
  const busy = useRef(false);
  const done = () => {
    client.registry.set(client.mcpSignedIn, new Set(client.registry.get(client.mcpSignedIn)).add(target.key));
    // Remembered across restarts, like a dismissal: the old warning stays in the transcript.
    rememberDismissed(client, target.key);
    if (alive.current) setPhase({ step: "done" });
  };
  const begin = () => {
    setPhase({ step: "starting" });
    client.mcpSignInStart(target.input).then(
      (result) => {
        if (result.authorizationUrl === null) done();
        else if (alive.current) setPhase({ step: "ready", url: result.authorizationUrl });
      },
      (error) => alive.current && setPhase({ step: "failed", error: errorText(error) }),
    );
  };
  useEffect(() => {
    alive.current = true;
    begin();
    return () => {
      alive.current = false;
    };
  }, []);
  const url = phase.step === "ready" || phase.step === "finishing" ? phase.url : null;
  const finish = () => {
    const callbackUrl = callback.trim();
    if (!url || !callbackUrl || busy.current) return;
    busy.current = true;
    setPhase({ step: "finishing", url });
    client
      .mcpSignInComplete({ ...target.input, callbackUrl })
      .then(done, (error) => {
        if (alive.current) setPhase({ step: "ready", url, error: errorText(error) });
      })
      .finally(() => {
        busy.current = false;
      });
  };
  const copy = () => {
    if (!url || !effects) return;
    void Promise.resolve()
      .then(() => effects.copy(url))
      .then(
        () => setNote("Link copied."),
        () => setNote("Copy failed; select the link above."),
      );
  };
  const openPage = () => {
    if (!url || !effects?.openUrl) return;
    void effects.openUrl(url).then(
      () => setNote("Opened in the browser."),
      () => setNote("Could not open a browser here; copy the link instead."),
    );
  };
  useKeyboard((key) => {
    if (key.defaultPrevented) return;
    if (key.name === "escape") close();
    else if (key.ctrl && key.name === "y") copy();
    else if (key.ctrl && key.name === "o") openPage();
    else if (key.name === "return") {
      if (phase.step === "failed") begin();
      else if (phase.step === "done") close();
      else finish();
    } else return;
    key.preventDefault();
  });
  const button = (label: string, run: () => void) => (
    <text
      key={label}
      fg={theme.accent}
      selectable={false}
      marginRight={1}
      onMouseUp={(event) => {
        if (event.button === 0) run();
      }}
    >
      {`[ ${label} ]`}
    </text>
  );
  const inner = Math.max(10, Math.floor(width * 0.9) - 4);
  return (
    <box
      position="absolute"
      top={1}
      left="5%"
      width="90%"
      maxHeight={Math.max(8, height - 2)}
      zIndex={20}
      backgroundColor={theme.canvas}
      border
      title={`Sign in to ${server}`}
      titleColor={theme.accent}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
    >
      {phase.step === "starting" && <text fg={theme.muted}>Starting the sign-in…</text>}
      {phase.step === "done" && <text fg={theme.green}>{`✓ Signed in to ${server}`}</text>}
      {phase.step === "failed" && <text fg={theme.red}>{phase.error}</text>}
      {url !== null && (
        <>
          <text fg={theme.plain} flexShrink={0}>
            Approve access in a browser on any machine. It then opens a page that may not load: copy
            that page's address and paste it below.
          </text>
          <scrollbox flexShrink={1} minHeight={2} maxHeight={Math.min(8, chunks(url, inner).length)}>
            {chunks(url, inner).map((part, i) => (
              <text key={i} fg={theme.muted}>
                <a href={url}>{part}</a>
              </text>
            ))}
          </scrollbox>
          <box height={1} flexDirection="row" flexShrink={0}>
            {button("Copy link (Ctrl+y)", copy)}
            {effects?.openUrl && button("Open here (Ctrl+o)", openPage)}
          </box>
          {note && <text fg={theme.muted} flexShrink={0}>{note}</text>}
          <text fg={theme.accent} flexShrink={0}>Address of the page your browser opened:</text>
          <input
            focused
            flexShrink={0}
            maxLength={16_384}
            value={callback}
            onInput={setCallback}
            placeholderColor={theme.muted}
            placeholder="http://localhost…"
          />
          {phase.step === "ready" && phase.error && (
            <text fg={theme.red} flexShrink={0}>{phase.error}</text>
          )}
          {phase.step === "finishing" && <text fg={theme.muted} flexShrink={0}>Finishing…</text>}
        </>
      )}
      <box height={1} flexDirection="row" flexShrink={0}>
        {url !== null && button("Enter Finish sign-in", finish)}
        {phase.step === "failed" && button("Enter Try again", begin)}
        {button("Esc Close", close)}
      </box>
    </box>
  );
}
