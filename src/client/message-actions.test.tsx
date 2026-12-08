import { test, expect } from "bun:test";
import { act } from "react";
import * as DateTime from "effect/DateTime";
import { testRender } from "@opentui/react/test-utils";
import { TranscriptViewport } from "./transcript-viewport";
import { MarkdownCache, measureMarkdown, setMessageStyle, type Message } from "./markdown";
import { copyText, promptLink, rewindTargets, typedPrompt } from "./message-actions";
import type { Actions } from "../actions";

const items: Message[] = [
  { id: "t/u", kind: "user", text: "fix the login", can: "edit" },
  { id: "t/a", kind: "assistant", text: "done, see the diff", can: "fork" },
];

async function open(restoreFiles = true) {
  const copied: string[] = [];
  const rewound: boolean[] = [];
  const forked: string[] = [];
  const effects = { copy: (text: string) => void copied.push(text) } as unknown as Actions;
  const view = await testRender(
    <TranscriptViewport
      items={items}
      width={70}
      height={24}
      enabled
      effects={{ ...effects, readback: async () => {} }}
      edit={{
        check: () => ({ restoreFiles }),
        run: async (_, files) => void rewound.push(files),
      }}
      fork={async (message) => void forked.push(String(message.id))}
    />,
    { width: 70, height: 24, kittyKeyboard: true },
  );
  await view.flush();
  const settle = async (task: () => unknown) => {
    await act(async () => {
      await task();
      await Bun.sleep(20);
    });
    await view.flush();
  };
  const click = async (label: string, nth = 0) => {
    const lines = view.captureCharFrame().split("\n");
    const found = lines.flatMap((line, y) => (line.includes(label) ? [[line.indexOf(label), y]] : []));
    const [x, y] = found[nth]!;
    await settle(() => view.mockMouse.click(x! + 1, y!));
  };
  const press = (key: string) =>
    settle(() => view.mockInput.pressKey(key.toLowerCase(), { shift: key !== key.toLowerCase() }));
  return { view, copied, rewound, forked, settle, click, press, frame: () => view.captureCharFrame() };
}

test("a sent message has edit, copy and link under its bubble; a reply has copy and fork", async () => {
  const ui = await open();
  expect(ui.frame()).toContain("[edit] [copy] [link]");
  expect(ui.frame()).toContain("[read] [copy] [fork]");
  await ui.click("[copy]", 0);
  await ui.click("[link]");
  await ui.click("[copy]", 1);
  await ui.click("[fork]");
  expect(ui.copied).toEqual([
    "fix the login",
    "https://app.t3.codes/new?prompt=fix+the+login",
    "done, see the diff",
  ]);
  expect(ui.forked).toEqual(["t/a"]);
  act(() => ui.view.renderer.destroy());
});

test("edit asks first, as web does, and each answer does only what it says", async () => {
  const ui = await open();
  await ui.click("[edit]");
  expect(ui.frame()).toContain("Edit from here?");
  await ui.settle(() => ui.view.mockInput.pressEscape());
  expect(ui.frame()).not.toContain("Edit from here?");
  expect(ui.rewound).toEqual([]);
  await ui.click("[edit]");
  await ui.click("[k Revert and keep changes]");
  await ui.press("E");
  await ui.press("f");
  expect(ui.rewound).toEqual([false, true]);
  act(() => ui.view.renderer.destroy());
});

test("revert files is not offered where the server would refuse it", async () => {
  const ui = await open(false);
  await ui.press("E");
  expect(ui.frame()).not.toContain("Revert files too]");
  await ui.press("f");
  expect(ui.rewound).toEqual([]);
  expect(ui.frame()).toContain("Edit from here?");
  act(() => ui.view.renderer.destroy());
});

test("keys M, U and B and the right-click menu reach the same actions", async () => {
  const ui = await open();
  await ui.press("U");
  await ui.press("M");
  await ui.press("B");
  expect(ui.copied).toEqual(["https://app.t3.codes/new?prompt=fix+the+login", "done, see the diff"]);
  expect(ui.forked).toEqual(["t/a"]);
  const row = ui.frame().split("\n").findIndex((line) => line.includes("fix the login"));
  const column = ui.frame().split("\n")[row]!.indexOf("fix");
  await ui.settle(() => ui.view.mockMouse.click(column, row, 2));
  for (const label of ["Edit from here", "Copy message", "Copy prompt link"])
    expect(ui.frame()).toContain(label);
  expect(ui.frame()).not.toContain("Fork from this response");
  act(() => ui.view.renderer.destroy());
});

test("no edit button without a checkpoint, and the labels layout gets no buttons", () => {
  const text = (item: Message) =>
    measureMarkdown(item, 70, 12, ["__message", "__readback"])
      .map((row) => row.spans.map((span) => span.text).join(""))
      .join("\n");
  expect(text({ id: "u", kind: "user", text: "hi" })).toContain("[copy] [link]");
  expect(text({ id: "u", kind: "user", text: "hi" })).not.toContain("[edit]");
  setMessageStyle("labels");
  try {
    expect(text(items[0]!)).not.toContain("[edit]");
    expect(text(items[1]!)).not.toContain("[fork]");
  } finally {
    setMessageStyle("bubbles");
  }
});

test("a checkpoint arriving later adds the edit button to an already measured message", () => {
  const cache = new MarkdownCache();
  const drawn = (list: Message[]) =>
    cache.rows(list, 70, 12, ["__message"]).flatMap((row) => row.spans.map((span) => span.text)).join("");
  const early: Message[] = [{ id: "u", kind: "user", text: "hi" }, { id: "a", kind: "assistant", text: "yo" }];
  expect(drawn(early)).not.toContain("[edit]");
  expect(drawn([{ ...early[0]!, can: "edit" }, early[1]!])).toContain("[edit]");
});

test("the prompt comes back as typed: no machine tag, no reply chip", () => {
  expect(typedPrompt("<from laptop> why?")).toBe("why?");
  expect(copyText("plain")).toBe("plain");
  const attached = 'see this\n![a (1).txt](t3t-file:%7B%22name%22%3A%22a%20(1).txt%22%7D)';
  expect(copyText(attached)).toBe("see this");
  expect(typedPrompt(attached)).toBe("see this");
  expect(promptLink("x".repeat(8_001))).toBeNull();
});

test("edit is offered without file snapshots, from the run before each message", () => {
  const run = (n: number, status = "completed") => ({ id: `r${n}`, ordinal: n, status, activeAttemptId: `a${n}` });
  const snapshot = (n: number | null, status = "missing") => ({
    id: `c${n}`, scopeId: "s", appRunOrdinal: n, runId: n === null ? null : `r${n}`,
    ordinalWithinScope: n ?? 0, status, files: [], capturedAt: DateTime.makeUnsafe(0),
  });
  const row = (n: number, visibility = "local") => ({
    visibility, sourceThreadId: "t", sourceItemId: `u${n}`,
    item: { type: "user_message", runId: `r${n}`, inputIntent: "turn_start" },
  });
  const projection = (patch: object = {}) =>
    ({
      thread: { id: "t", activeProviderThreadId: "p", modelSelection: { instanceId: "claude" } },
      providerThreads: [{ id: "p", providerSessionId: "session", providerInstanceId: "claude" }],
      providerTurns: [1, 2].map((n) => ({ runAttemptId: `a${n}`, providerThreadId: "p", ordinal: n })),
      attempts: [],
      messages: [],
      runs: [run(1), run(2)],
      checkpoints: [snapshot(null), snapshot(1), snapshot(2)],
      checkpointScopes: [],
      visibleTurnItems: [row(1), row(2)],
      ...patch,
    }) as unknown as Parameters<typeof rewindTargets>[0];
  const offered = (p = projection(), more = false) => [...rewindTargets(p, more)];
  expect(offered()).toEqual([["t/u1", 0], ["t/u2", 1]]);
  // Older history not loaded: the first run shown may not be the first of the thread.
  expect(offered(projection(), true)).toEqual([["t/u2", 1]]);
  expect(offered(projection({ runs: [run(1), run(2, "running")] }))).toEqual([["t/u1", 0]]);
  expect(offered(projection({ checkpoints: [snapshot(null), snapshot(1, "stale")] }))).toEqual([["t/u1", 0]]);
  expect(offered(projection({ visibleTurnItems: [row(1, "inherited"), row(2)] }))).toEqual([["t/u2", 0]]);
  expect(offered(projection({ providerThreads: [] }))).toEqual([]);
});

test("a steered message says so above its bubble, and still says so once it is read", () => {
  const cache = new MarkdownCache();
  const drawn = (steer?: Message["steer"]) =>
    cache
      .rows([{ id: "u", kind: "user", text: "also this", ...(steer && { steer }) }], 70, 12, ["__message"])
      .map((row) => row.spans.map((span) => span.text).join(""))
      .join("\n");
  expect(drawn()).not.toContain("Steer");
  expect(drawn("waiting")).toContain("↷ Steer · waiting to be read");
  const read = drawn("sent");
  expect(read.indexOf("↷ Steer")).toBeLessThan(read.indexOf("also this"));
  expect(read).not.toContain("waiting");
});
