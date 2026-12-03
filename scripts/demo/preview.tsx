// The README preview: the real frame on made-up threads, in a real terminal so images draw.
// No server, provider, token or real workspace; nothing here is real data. scripts/demo/preview-rig
// runs it in an off-screen Ghostty and types into it through TERCET_PREVIEW_SOCKET.
//   bun scripts/demo/preview.tsx
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2Command,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type ServerProvider,
} from "@t3tools/contracts";
import type { Actions } from "../../src/actions";
import { AppFrame } from "../../src/client/frame";
import { loadPreviewImage } from "../../src/client/image-preview-source";
import { decideMedia, queryTerminal, setMedia } from "../../src/client/media";
import { createClient, waitForLive } from "../../src/client/runtime";
import { baseThread } from "../../src/client/sidebar-fixture";
import { threadMarks } from "../../src/client/thread-marks";
import { theme } from "../../src/client/theme";
import { emptyTranscript } from "../../src/client/transcript-state";
import { terminalLifecycle } from "../../src/terminal-lifecycle";

const base = Date.parse("2026-11-12T17:30:00.000Z");
const started = Date.now();
// Ages stay the same on every take, while a running turn's clock still counts.
const now = () => base + (Date.now() - started);
const iso = () => new Date(now()).toISOString();
const at = DateTime.makeUnsafe(base);
const image = resolve(import.meta.dir, "night-sky.png");

// The integrated terminal is a real shell, in a throwaway repository made for this run.
const temp = mkdtempSync(join(tmpdir(), "tercet-preview-"));
const repo = join(temp, "trailhead");
const files: Record<string, string> = {
  "src/forecast.ts": [
    "export type Forecast = { city: string; high: number; low: number };",
    "",
    "export const format = (f: Forecast, json = false) =>",
    "  json ? JSON.stringify(f) : `${f.city}: ${f.low} to ${f.high}`;",
    "",
  ].join("\n"),
  "test/forecast.test.ts": [
    'import { expect, test } from "bun:test";',
    'import { format } from "../src/forecast";',
    "",
    'const f = { city: "Flagstaff", high: 51, low: 28 };',
    'test("prints a line", () => expect(format(f)).toBe("Flagstaff: 28 to 51"));',
    'test("prints JSON", () => expect(JSON.parse(format(f, true))).toEqual(f));',
    "",
  ].join("\n"),
};
for (const [path, text] of Object.entries(files)) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
}
const shellEnv = {
  PATH: `${dirname(process.execPath)}:/usr/bin`,
  HOME: temp,
  LANG: "C.UTF-8",
  TERM: "xterm-256color",
  PS1: "trailhead $ ",
  HISTFILE: "/dev/null",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
for (const args of [
  ["init", "-q", "-b", "feat/json-output"],
  ["add", "."],
  ["-c", "user.name=Demo", "-c", "user.email=demo@example.com", "commit", "-qm", "Add forecast"],
])
  Bun.spawnSync(["git", ...args], { cwd: repo, env: shellEnv });

const project = (id: string) => ({
  id: ProjectId.make(id),
  title: id,
  workspaceRoot: `/home/demo/${id}`,
  projectIcon: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: iso(),
  updatedAt: iso(),
});

const opus = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-5",
  options: [{ id: "reasoningEffort", value: "high" }],
};

// Titles stay short enough that the sidebar never cuts them off.
const thread = (
  id: string,
  projectId: string,
  minutesAgo: number,
  title: string,
  branch: string,
  extra: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => ({
  ...baseThread,
  providerInstanceId: opus.instanceId,
  modelSelection: opus,
  id: ThreadId.make(id),
  projectId: ProjectId.make(projectId),
  title,
  branch,
  activeProviderThreadId: `${id}-provider` as OrchestrationV2ThreadShell["activeProviderThreadId"],
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
  createdAt: DateTime.subtract(at, { minutes: minutesAgo }),
  updatedAt: DateTime.subtract(at, { minutes: minutesAgo }),
  ...extra,
});

const running = {
  status: "running" as const,
  activeRunId: "retry-run" as OrchestrationV2ThreadShell["activeRunId"],
  latestRunId: "retry-run" as OrchestrationV2ThreadShell["latestRunId"],
};

let snapshot: OrchestrationV2ShellSnapshot = {
  schemaVersion: 1,
  snapshotSequence: 1,
  archivedThreads: [],
  projects: [project("trailhead"), project("pixel-garden")],
  threads: [
    thread("json", "trailhead", 2, "Add --json output", "feat/json-output"),
    thread("retry", "trailhead", 4, "Fix flaky retry", "fix/retry-test", running),
    thread("sky", "pixel-garden", 9, "Night sky too dark", "art/night-palette"),
    thread("units", "trailhead", 26, "Rename units flag", "chore/units"),
    thread("notes", "pixel-garden", 48, "Draft 0.3 notes", "docs/0.3", {
      pinnedAt: at,
      pinOrderKey: "a",
    }),
    thread("lint", "pixel-garden", 300, "Set up linting", "chore/lint", {
      settledOverride: "settled",
      settledAt: DateTime.subtract(at, { hours: 5 }),
    }),
  ],
};

type Item = Record<string, unknown> & { id: string };
let n = 0;
const item = (type: string, values: object, run: string): Item => ({
  id: `item-${n++}`,
  type,
  status: "completed",
  runId: run,
  updatedAt: at,
  ...values,
});
const history = (id: string, items: [type: string, values: object][]) =>
  items.map(([type, values]) => item(type, values, `${id}-run`));

const conversations: Record<string, Item[]> = {
  json: history("json", [
    ["user_message", { text: "Where does `trailhead forecast` format its output?" }],
    ["command_execution", { input: "rg -n 'format' src" }],
    [
      "assistant_message",
      { text: "In `src/forecast.ts`. `format()` builds one line per city, used by the CLI only." },
    ],
  ]),
  retry: history("retry", [
    ["user_message", { text: "The retry test fails about one run in ten. Fix it?" }],
    ["command_execution", { input: "bun test", status: "running" }],
  ]),
  sky: history("sky", [
    [
      "user_message",
      {
        text: "The night scene after the palette change. Why is it so dark?",
        attachments: [
          {
            type: "image",
            id: "night-sky",
            name: "night-sky.png",
            mimeType: "image/png",
            sizeBytes: 9_118,
          },
        ],
      },
    ],
    [
      "assistant_message",
      {
        text: "Ambient light was tuned for the old, brighter palette. I raised it to `0.85` and lifted the horizon color.",
      },
    ],
  ]),
  units: history("units", [
    ["user_message", { text: "Rename the Celsius toggle to Units." }],
    ["assistant_message", { text: "Done. `--celsius` still works and prints a notice." }],
  ]),
  notes: history("notes", [["user_message", { text: "Draft the 0.3 release notes." }]]),
  lint: history("lint", [["user_message", { text: "Set up the lint config." }]]),
};

const diffs: Record<string, string[]> = {
  sky: [
    "diff --git a/src/lighting.ts b/src/lighting.ts",
    "--- a/src/lighting.ts",
    "+++ b/src/lighting.ts",
    "@@ -1,4 +1,4 @@",
    " export const ambient = {",
    "-  night: 0.6,",
    "+  night: 0.85,",
    "   day: 1,",
    " };",
    "diff --git a/src/palette.ts b/src/palette.ts",
    "--- a/src/palette.ts",
    "+++ b/src/palette.ts",
    "@@ -3,5 +3,5 @@ export const night = {",
    "   zenith: '#0b1026',",
    "-  horizon: '#241a45',",
    "+  horizon: '#3b2a6b',",
    "   moon: '#f4f0ff',",
    " };",
  ],
  json: [
    "diff --git a/src/cli.ts b/src/cli.ts",
    "--- a/src/cli.ts",
    "+++ b/src/cli.ts",
    "@@ -8,4 +8,5 @@ export function main(argv: string[]) {",
    "   const city = argv[0] ?? 'here';",
    "-  console.log(format(fetchForecast(city)));",
    "+  const json = argv.includes('--json');",
    "+  console.log(format(fetchForecast(city), json));",
    " }",
    "diff --git a/src/forecast.ts b/src/forecast.ts",
    "--- a/src/forecast.ts",
    "+++ b/src/forecast.ts",
    "@@ -3,2 +3,2 @@",
    "-export const format = (f: Forecast) =>",
    "+export const format = (f: Forecast, json = false) =>",
  ],
};
const checkpoint = (run: string) => ({
  runId: run,
  appRunOrdinal: 1,
  status: "ready",
  files: [],
  capturedAt: at,
});
const checkpoints: Record<string, ReturnType<typeof checkpoint>[]> = {
  sky: [checkpoint("sky-run")],
};
const used: Record<string, number> = {
  json: 38_400,
  retry: 91_200,
  sky: 52_700,
  units: 24_100,
  notes: 12_800,
  lint: 18_500,
};

const projection = (id: string) =>
  ({
    thread: snapshot.threads.find((t) => t.id === id),
    ...Object.fromEntries(
      [
        "runs",
        "attempts",
        "nodes",
        "subagents",
        "providerSessions",
        "providerTurns",
        "runtimeRequests",
        "plans",
        "turnItems",
        "checkpointScopes",
        "contextHandoffs",
        "contextTransfers",
      ].map((key) => [key, []]),
    ),
    providerThreads: [
      {
        id: `${id}-provider`,
        contextUsage: { usedTokens: used[id]!, maxTokens: 200_000, updatedAt: iso() },
      },
    ],
    updatedAt: at,
    messages: [{ id: `${id}-m`, role: "assistant", runId: `${id}-run` }],
    checkpoints: checkpoints[id] ?? [],
    visibleTurnItems: (conversations[id] ?? []).map((value) => ({
      sourceThreadId: id,
      sourceItemId: value.id,
      item: value,
    })),
  }) as unknown as OrchestrationV2ThreadProjection;

const client = createClient(
  {
    readToken: () => Effect.succeed("demo"),
    issueToken: () => Effect.die("no issuance"),
    wake: () => Effect.void,
    pause: () => Effect.never,
    follow: (_, receive) =>
      Effect.sync(() => receive({ kind: "snapshot", snapshot })).pipe(Effect.andThen(Effect.never)),
    // Hint rows off: the transcript needs the height for the image.
    showHints: async () => false,
    marks: threadMarks(join(temp, "marks.sqlite")),
    dispatch: (_, command) => Effect.sync(() => dispatch(command)),
    terminal: (_, input, receive, bind) =>
      Effect.callback(() => {
        const decoder = new TextDecoder();
        const child = Bun.spawn(["bash", "--noprofile", "--norc", "-i"], {
          cwd: repo,
          env: shellEnv,
          terminal: {
            cols: input.cols,
            rows: input.rows,
            data: (_, bytes) =>
              receive({
                type: "output",
                threadId: input.threadId,
                terminalId: input.terminalId,
                data: decoder.decode(bytes, { stream: true }),
              }),
          },
        });
        receive({
          type: "snapshot",
          snapshot: {
            threadId: input.threadId,
            terminalId: input.terminalId,
            cwd: "/home/demo/trailhead",
            worktreePath: null,
            status: "running",
            pid: child.pid,
            history: "",
            label: "bash",
            exitCode: null,
            exitSignal: null,
            updatedAt: iso(),
          },
        });
        bind((op) => {
          if (op.kind === "write") child.terminal?.write(op.data);
          else if (op.kind === "resize") child.terminal?.resize(op.cols, op.rows);
        });
        return Effect.sync(() => {
          child.kill();
          child.terminal?.close();
        });
      }),
  },
  false,
  now,
);

const publish = (id: string) =>
  client.registry.set(
    client.transcripts,
    new Map(client.registry.get(client.transcripts)).set(id, {
      ...emptyTranscript,
      projection: projection(id),
    }),
  );
const update = (id: string, values: Partial<OrchestrationV2ThreadShell>) => {
  snapshot = {
    ...snapshot,
    snapshotSequence: snapshot.snapshotSequence + 1,
    threads: snapshot.threads.map((t) => (t.id === id ? { ...t, ...values } : t)),
  };
  client.registry.set(client.snapshot, snapshot);
  publish(id);
};

/** A sent message gets a scripted turn: tool calls appear one by one, then the reply streams. */
async function turn(id: string, text: string) {
  const run = `${id}-turn-${n}`;
  const items = (conversations[id] ??= []);
  items.push(item("user_message", { text }, run));
  update(id, {
    status: "running",
    activeRunId: run as OrchestrationV2ThreadShell["activeRunId"],
    latestRunId: run as OrchestrationV2ThreadShell["latestRunId"],
    updatedAt: DateTime.makeUnsafe(now()),
  });
  const replace = (value: Item) => {
    const index = items.findIndex((old) => old.id === value.id);
    if (index < 0) items.push(value);
    else items[index] = value;
    publish(id);
  };
  const tool = async (type: string, values: object, ms: number) => {
    const value = item(type, { ...values, status: "running", startedAt: DateTime.makeUnsafe(now()) }, run);
    replace(value);
    await Bun.sleep(ms);
    replace({ ...value, status: "completed", completedAt: DateTime.makeUnsafe(now()) });
  };
  await Bun.sleep(700);
  await tool("command_execution", { input: "rg -n 'format|parseArgs' src" }, 900);
  await tool("command_execution", { input: "bun test" }, 1200);
  await tool("file_change", { fileName: "src/cli.ts", additions: 2, deletions: 1 }, 600);
  await tool("file_change", { fileName: "src/forecast.ts", additions: 1, deletions: 1 }, 500);
  const reply = [
    "Done. `trailhead forecast --json` now prints one JSON object:",
    "",
    "```json",
    '{ "city": "Flagstaff", "high": 51, "low": 28 }',
    "```",
    "",
    "- plain output is unchanged",
    "- both tests pass",
  ].join("\n");
  const answer = item("assistant_message", { text: "", status: "running" }, run);
  const words = reply.split(/(?<=\s)/);
  for (let end = 2; end < words.length + 2; end += 2) {
    replace({ ...answer, text: words.slice(0, end).join("") });
    await Bun.sleep(110);
  }
  replace({ ...answer, text: reply, status: "completed" });
  checkpoints[id] = [checkpoint(run)];
  update(id, { status: "idle", activeRunId: null });
}

function dispatch(command: OrchestrationV2Command) {
  if (command.type === "message.dispatch") void turn(command.threadId, command.text);
  else if ("modelSelection" in command && command.modelSelection && "threadId" in command)
    update(command.threadId as string, { modelSelection: command.modelSelection });
}

client.diffs.full = async (input) => ({
  ...input,
  fromTurnCount: 0,
  diff: `${(diffs[input.threadId] ?? []).join("\n")}\n`,
});
client.diffs.turn = async (input) => ({
  ...input,
  diff: `${(diffs[input.threadId] ?? []).join("\n")}\n`,
});

const effort = {
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Effort",
      type: "select" as const,
      options: [
        { id: "low", label: "Low" },
        { id: "high", label: "High", isDefault: true },
        { id: "max", label: "Max" },
      ],
    },
  ],
};
const provider = (driver: string, models: [slug: string, name: string][]): ServerProvider => ({
  instanceId: ProviderInstanceId.make(driver),
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: iso(),
  models: models.map(([slug, name]) => ({ slug, name, isCustom: false, capabilities: effort })),
  slashCommands: [],
  skills: [],
});
client.registry.set(client.providers, [
  provider("claudeAgent", [
    ["claude-opus-5-5", "Claude Opus 5.5"],
    ["claude-sonnet-5-5", "Claude Sonnet 5.5"],
    ["claude-haiku-5-5", "Claude Haiku 5.5"],
  ]),
  provider("codex", [
    ["gpt-6.1-sol", "GPT-6.1 Sol"],
    ["gpt-6-luna", "GPT-6 Luna"],
  ]),
]);
for (const t of snapshot.threads) publish(t.id);
client.start();
await waitForLive(client);

// Original transcript actions stay harmless; images come from the file beside this one.
const effects: Actions = {
  copy() {},
  run: async () => {},
  openUrl: async () => {},
  openImage: async () => {},
  loadImage: (source, cwd) => loadPreviewImage(source, cwd, async () => image),
};

// Ask the terminal itself, as the app does, so a real Ghostty gets real images.
setMedia(
  decideMedia({
    setting: "auto",
    env: process.env,
    replies: await queryTerminal(process.stdin, process.stdout),
    tmux: { inside: false, passthrough: null, client: null },
  }),
);
const renderer = await createCliRenderer({
  remote: false,
  exitOnCtrlC: false,
  useMouse: true,
  kittyImageTransport: "zlib",
});
renderer.setBackgroundColor(theme.canvas);

// An off-screen window never has focus, so the recorder types through a private socket.
const socket = process.env.TERCET_PREVIEW_SOCKET;
const keys = socket
  ? Bun.listen({
      unix: socket,
      socket: { data: (_, bytes) => void process.stdin.emit("data", Buffer.from(bytes)) },
    })
  : undefined;

terminalLifecycle(
  renderer,
  async () => {
    keys?.stop(true);
    await client.dispose();
    rmSync(temp, { recursive: true, force: true });
  },
  "\x1b_Ga=d,d=A\x1b\\",
);
createRoot(renderer).render(<AppFrame client={client} effects={effects} />);
