import { expect, test } from "bun:test";
import { act } from "react";
import { testRender } from "@opentui/react/test-utils";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { ProviderThreadId, ThreadId } from "@t3tools/contracts";
import { AppFrame } from "./frame";
import { mcpSignInTargets, McpSignInDialog } from "./mcp-sign-in";
import { createClient } from "./runtime";
import { baseThread } from "./sidebar-fixture";

const notice = (server: string, at: string, extra: Record<string, unknown> = {}) => ({
  item: {
    type: "system_notice",
    message: `${server} needs a sign-in`,
    threadId: ThreadId.make("one"),
    providerThreadId: ProviderThreadId.make("pt"),
    updatedAt: DateTime.makeUnsafe(at),
    mcpSignIn: { server },
    ...extra,
  },
});
const projection = (...rows: unknown[]) => ({ visibleTurnItems: rows }) as never;

test("only the latest sign-in warning per server counts, and only where the server sends one", () => {
  const targets = mcpSignInTargets(
    projection(
      notice("linear", "2026-12-06T10:00:00Z"),
      notice("sentry", "2026-12-06T10:01:00Z"),
      notice("linear", "2026-12-06T10:02:00Z"),
      notice("old", "2026-12-06T10:03:00Z", { mcpSignIn: undefined }),
      notice("lost", "2026-12-06T10:04:00Z", { providerThreadId: null }),
    ),
  );
  expect(targets.map((t) => t.input.server)).toEqual(["linear", "sentry"]);
  expect(targets[0]!.key).toContain(String(Date.parse("2026-12-06T10:02:00Z")));
});

const url = `https://auth.example/authorize?state=${"s".repeat(300)}`;
const callback = `http://localhost:1234/callback?code=${"c".repeat(1500)}`;

function setup(options: { signedIn?: boolean; failures?: number } = {}) {
  const calls: unknown[] = [];
  const stored: string[] = [];
  let failures = options.failures ?? 0;
  const client = createClient(
    {
      readToken: () => Effect.succeed("fake"),
      issueToken: () => Effect.die("no issuance"),
      wake: () => Effect.void,
      pause: () => Effect.never,
      follow: (_token, receive) =>
        Effect.sync(() =>
          receive({
            kind: "snapshot",
            snapshot: {
              schemaVersion: 1,
              snapshotSequence: 1,
              archivedThreads: [],
              projects: [],
              threads: [{ ...baseThread, id: ThreadId.make("one") }],
            },
          } as never),
        ).pipe(Effect.andThen(Effect.never)),
      mcpSignIn: {
        start: () =>
          Effect.succeed(
            options.signedIn
              ? { authorizationUrl: null, signedInAt: "2026-12-06T11:00:00Z" }
              : { authorizationUrl: url, signedInAt: null },
          ),
        complete: (_token, input) =>
          Effect.suspend(() => {
            calls.push(input);
            return failures-- > 0
              ? Effect.fail(new Error("That address has no code"))
              : Effect.succeed({ signedInAt: "2026-12-06T11:00:00Z" });
          }),
      },
      noticeDismissals: {
        read: async () => [...stored],
        write: async (keys) => void stored.splice(0, stored.length, ...keys),
      },
    },
    false,
  );
  client.start();
  return { client, calls, stored };
}

const settle = async (view: Awaited<ReturnType<typeof testRender>>) => {
  for (let i = 0; i < 5; i++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    await view.flush();
  }
};

const target = mcpSignInTargets(projection(notice("linear", "2026-12-06T10:00:00Z")))[0]!;

async function dialog(options: Parameters<typeof setup>[0] = {}) {
  const state = setup(options);
  const copied: string[] = [];
  let closed = 0;
  const view = await testRender(
    <McpSignInDialog
      client={state.client}
      effects={{ copy: (text: string) => void copied.push(text) } as never}
      target={target}
      close={() => closed++}
      width={100}
      height={30}
    />,
    { width: 100, height: 30, kittyKeyboard: true },
  );
  await settle(view);
  return { ...state, view, copied, closed: () => closed };
}

test("the dialog copies the link and finishes with a long pasted address, retrying after an error", async () => {
  const { view, calls, copied, stored, client } = await dialog({ failures: 1 });
  try {
    let frame = view.captureCharFrame();
    expect(frame).toContain("Sign in to linear");
    expect(frame).toContain("https://auth.example/authorize?state=");
    await act(async () => view.mockInput.pressKey("y", { ctrl: true }));
    await settle(view);
    expect(copied).toEqual([url]);
    expect(view.captureCharFrame()).toContain("Link copied.");
    await act(async () => view.mockInput.pasteBracketedText(callback));
    await settle(view);
    await act(async () => view.mockInput.pressEnter());
    await settle(view);
    expect(view.captureCharFrame()).toContain("That address has no code");
    await act(async () => view.mockInput.pressEnter());
    await settle(view);
    frame = view.captureCharFrame();
    expect(frame).toContain("Signed in to linear");
    expect(calls).toEqual([
      { ...target.input, callbackUrl: callback },
      { ...target.input, callbackUrl: callback },
    ]);
    expect(client.registry.get(client.mcpSignedIn).has(target.key)).toBe(true);
    expect(stored).toEqual([target.key]);
  } finally {
    await act(async () => view.dispose());
  }
});

test("a server that needs no sign-in any more says so, and Enter closes", async () => {
  const { view, closed } = await dialog({ signedIn: true });
  try {
    expect(view.captureCharFrame()).toContain("Signed in to linear");
    await act(async () => view.mockInput.pressEnter());
    expect(closed()).toBe(1);
  } finally {
    await act(async () => view.dispose());
  }
});

test("the thread warning offers the sign-in, and Esc leaves the banner", async () => {
  const { client } = setup();
  client.registry.set(client.selectedThreadId, ThreadId.make("one"));
  const getThread = client.getThread;
  const loaded = {
    ...getThread("one"),
    projection: {
      thread: { ...baseThread, id: ThreadId.make("one") },
      runs: [],
      plans: [],
      runtimeRequests: [],
      visibleTurnItems: [notice("linear", "2026-12-06T10:00:00Z")],
    },
  };
  client.getThread = () => loaded as never;
  const view = await testRender(
    <AppFrame client={client} content={{ transcript: <text>transcript</text>, composer: <text>composer</text> }} />,
    { width: 140, height: 30, kittyKeyboard: true },
  );
  try {
    await settle(view);
    let frame = view.captureCharFrame();
    expect(frame).toContain("linear needs a sign-in");
    expect(frame).toContain("[ Sign in (Alt+k) ]");
    await act(async () => view.mockInput.pressKey("k", { meta: true }));
    await settle(view);
    expect(view.captureCharFrame()).toContain("Address of the page your browser opened");
    await act(async () => view.mockInput.pressEscape());
    await settle(view);
    frame = view.captureCharFrame();
    expect(frame).not.toContain("Address of the page");
    expect(frame).toContain("[ Sign in (Alt+k) ]");
  } finally {
    await act(async () => view.dispose());
  }
});
