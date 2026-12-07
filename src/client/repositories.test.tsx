import { expect, test } from "bun:test";
import { act } from "react";
import { testRender } from "@opentui/react/test-utils";
import * as Effect from "effect/Effect";
import { createClient } from "./runtime";
import { threadDiffFiles } from "./diff";
import { isMultiRepo, readRepositories } from "./repositories";
import { WorkspacePicker } from "./workspace";

const change = (name: string) =>
  `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+new\n`;
const folder = (name: string, extra = {}) => ({
  name,
  path: `/shop/${name}`,
  state: "git" as const,
  ...extra,
});
const folders = [folder("api"), folder("web"), folder("empty", { hasCommits: false })];

function client() {
  const made = createClient(
    {
      readToken: () => Effect.succeed("fake"),
      issueToken: () => Effect.die("unused"),
      wake: () => Effect.void,
      follow: () => Effect.never,
      pause: () => Effect.never,
    },
    false,
  );
  made.repositories.folders = async () => ({ folders });
  made.repositories.taskFolder = async () =>
    ({
      taskFolder: {
        repositories: [{ repositoryPath: "/shop/api", worktreePath: "/wt/api", name: "api" }],
      },
    }) as never;
  return made;
}

test("only a project with tracked folders counts as multi-repository", () => {
  expect(isMultiRepo({})).toBe(false);
  expect(isMultiRepo({ trackedFolders: [] })).toBe(false);
  expect(isMultiRepo({ trackedFolders: [folder("api")] })).toBe(true);
});

test("a thread diff lists the thread folder's files, then each repository's", () => {
  const files = threadDiffFiles({
    diff: change("NOTES.md"),
    repositories: [
      { name: "api", repositoryPath: "/shop/api", relativePath: "api", diff: change("a.ts") },
      { name: "lib", repositoryPath: "/lib", relativePath: "../lib", diff: change("a.ts") },
    ],
  });
  expect(files.map((file) => file.path)).toEqual(["NOTES.md", "api/a.ts", "lib/a.ts"]);
  expect(threadDiffFiles({ diff: change("a.ts") }).map((file) => file.path)).toEqual(["a.ts"]);
});

test("a worktree thread reaches its own checkouts and can add the rest", async () => {
  const made = client();
  const rows = await readRepositories(made, "p" as never, "/wt");
  expect(rows.map((row) => [row.name, row.cwd, row.addable])).toEqual([
    ["api", "/wt/api", false],
    ["web", "/shop/web", true],
    ["empty", "/shop/empty", false],
  ]);
});

test("new thread in a multi-repository project can pick which repositories get worktrees", async () => {
  const made = client();
  made.registry.set(made.snapshot, {
    projects: [{ id: "p", title: "shop", workspaceRoot: "/shop", trackedFolders: folders }],
    threads: [],
  } as never);
  made.workspaceRefs = async () => [];
  let chosen: unknown;
  const actions = {
    run: async (...args: unknown[]) => {
      chosen = args[4];
    },
  } as never;
  const view = await testRender(
    <WorkspacePicker client={made} actions={actions} close={() => {}} projectId={"p" as never} chooseSoleRow />,
    { width: 80, height: 24 },
  );
  const press = async (key: string) => {
    await act(async () => {
      if (key === "enter") view.mockInput.pressEnter();
      else await view.mockInput.typeText(key);
      await Bun.sleep(20);
    });
    await view.flush();
  };
  try {
    await press("");
    expect(view.captureCharFrame()).toContain("New worktree…");
    await press("j");
    await press("enter");
    expect(view.captureCharFrame()).toContain("Create thread (2 of 2 repositories)");
    await press("j");
    await press(" ");
    await press("k");
    await press("enter");
    expect(chosen).toMatchObject({
      newWorktree: { baseRef: "HEAD", repositories: [{ path: "/shop/web" }] },
    });
  } finally {
    await act(async () => view.renderer.destroy());
  }
});
