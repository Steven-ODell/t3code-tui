import { act } from "react";
import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import * as Effect from "effect/Effect";
import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts";
import { createClient, waitForLive } from "./runtime";
import { AppFrame } from "./frame";
import { flatFixture } from "./sidebar-fixture";

// The open thread's name in the header. The panes are stubbed so only the header can show it.
async function header(title: string, width: number, height: number, tapInfo = false) {
  const base = flatFixture();
  const thread = { ...base.threads.find((t) => t.id === "active-a-new")!, title };
  const snapshot = { ...base, threads: [thread] } as OrchestrationV2ShellSnapshot;
  const client = createClient(
    {
      readToken: () => Effect.succeed("fake"),
      issueToken: () => Effect.die("no issuance"),
      wake: () => Effect.void,
      pause: () => Effect.never,
      follow: (_, receive) =>
        Effect.sync(() => receive({ kind: "snapshot", snapshot })).pipe(
          Effect.andThen(Effect.never),
        ),
    },
    false,
  );
  client.start();
  await waitForLive(client);
  client.openThread(thread.id);
  const view = await testRender(
    <AppFrame client={client} content={{ sidebar: <text>side</text>, transcript: <text>chat</text> }} />,
    { width, height, kittyKeyboard: true, exitOnCtrlC: false },
  );
  await view.flush();
  if (tapInfo) {
    const x = view.captureCharFrame().split("\n")[0]!.indexOf("[Info]");
    await act(async () => {
      await view.mockMouse.click(x + 1, 0);
    });
    await view.flush();
  }
  const lines = view.captureCharFrame().split("\n");
  await act(async () => {
    await view.dispose();
  });
  await client.dispose();
  return lines.slice(0, lines.findIndex((line) => line.includes("╭"))).map((l) => l.trimEnd());
}

const long =
  "Make the phone terminal layout usable in portrait and landscape: wrap every thread name and never cut a label, anywhere";

test("a name that fits sits on the top row of a wide screen", async () => {
  const rows = await header("Fix the login page", 120, 36);
  expect(rows[0]).toContain("t3t · ● live");
  expect(rows[0]).toContain("  Fix the login page");
});

test("a long name wraps onto its own rows and is never cut", async () => {
  const rows = await header(long, 100, 36);
  expect(rows[0]).not.toContain("Make the phone");
  expect(rows.slice(1).join(" ")).toContain(long);
});

test("a tall phone shows the name under the tab strip", async () => {
  const rows = await header("Fix the login page", 50, 40);
  expect(rows[0]).toContain("[Threads] [Chat]");
  expect(rows[1]).toBe("Fix the login page");
});

test("a short phone shows the name behind [Info]", async () => {
  expect((await header("Fix the login page", 50, 20)).join("\n")).not.toContain("Fix the login");
  expect((await header("Fix the login page", 50, 20, true)).join("\n")).toContain("Fix the login page");
});
