import { test, expect } from "bun:test";
import { rename } from "node:fs/promises";
import { CommandId, ProviderInstanceId, ThreadId, ORCHESTRATION_V2_WS_METHODS as RPC } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { withSandbox, sandboxUrl, tokenPath } from "../sandbox";
import { createClient, waitForLive, type Client } from "./runtime";
import { platform } from "./platform";
import { connectionConfig } from "./config";
import { composerFor } from "./composer-state";
import { forkFrom, planRewind, rewind } from "./message-actions";

function until(client: Client, predicate: () => boolean) {
  if (predicate()) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Sandbox stream timeout")), 90_000);
    const check = () => {
      if (!predicate()) return;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const unsubscribe = client.registry.subscribe(client.transcripts, check);
  });
}

for (const kind of ["root", "worktree", "no git"] as const)
test.skipIf(process.env.T3T_SANDBOX_TEST !== "1")(
  kind === "no git"
    ? "sandbox: a folder without git still offers edit, for the conversation only"
    : kind === "worktree"
    ? "sandbox: revert files too undoes edits in the thread's worktree"
    : "sandbox: fork from a reply, then edit from the first message and keep changes",
  async () => {
    const files = kind === "worktree";
    // Checkpoints are then "missing". Only ever moves the throwaway sandbox project's .git.
    const dir = process.env.T3T_SANDBOX_DIR;
    const repo = kind === "no git" && dir ? `${dir}/work/demo-app` : undefined;
    if (repo) await rename(`${repo}/.git`, `${repo}/git-off`);
    const id = ThreadId.make(`t3t-actions-${crypto.randomUUID()}`);
    // eslint-disable-next-line t3code/no-manual-effect-runtime-in-tests
    await Effect.runPromise(
      withSandbox((session) =>
        Effect.gen(function* () {
          const snapshots = yield* session.client[RPC.subscribeShell]({}).pipe(
            Stream.filter((item) => item.kind === "snapshot"),
            Stream.take(1),
            Stream.runCollect,
          );
          const project = snapshots[0]?.snapshot.projects[0];
          if (!project) throw new Error("No sandbox project");
          yield* session.client[RPC.launchThread]({
            commandId: CommandId.make(crypto.randomUUID()),
            threadId: id,
            projectId: project.id,
            title: "t3t message actions",
            generateTitle: false,
            modelSelection: {
              instanceId: ProviderInstanceId.make("opencode"),
              model: "opencode/flint-40b-free",
              options: [{ id: "variant", value: "high" }],
            },
            runtimeMode: "approval-required",
            interactionMode: "default",
            workspaceStrategy: files
              ? { type: "worktree", baseRef: "main", branch: `t3t-actions-${crypto.randomUUID().slice(0, 8)}` }
              : { type: "root" },
            creationSource: "web",
          });
        }),
      ),
    );
    const config = await connectionConfig(
      ["--url", sandboxUrl, "--token-file", tokenPath],
      async () => undefined,
      "/unused",
    );
    const client = createClient(
      {
        ...platform(config),
        drafts: { read: async () => ({}), write: async () => {} },
        sendShortcut: async () => "enter",
      },
      false,
    );
    client.start();
    try {
      await waitForLive(client);
      client.openThread(id);
      await until(client, () => !!client.getThread(id).projection);
      const composer = composerFor(client);
      composer.setDraft(id, "Reply exactly message-actions-ok. Do not use tools or change files.");
      composer.attachFile(id, { name: "note.txt", mimeType: "text/plain", bytes: Buffer.from("keep me") });
      expect(await composer.send(id)).toBe(true);
      const rows = () => client.getThread(id).projection?.visibleTurnItems ?? [];
      const sent = () => rows().find((row) => row.item.type === "user_message");
      const reply = () => rows().find((row) => row.item.type === "assistant_message" && row.item.status === "completed");
      await until(client, () => {
        try {
          return !!reply() && !!planRewind(client, id, String(sent()!.sourceItemId));
        } catch {
          return false;
        }
      });
      const fork = await forkFrom(client, id, String(reply()!.sourceItemId));
      await until(client, () => !!client.getThread(fork).projection);
      expect(client.getThread(fork).projection!.thread.title).toBe("t3t message actions fork");
      client.openThread(id);
      composer.setDraft(id, "typed since");
      expect(planRewind(client, id, String(sent()!.sourceItemId)).restoreFiles).toBe(files);
      const worktree = client.getThread(id).projection!.thread.worktreePath;
      const edited = worktree ? Bun.file(`${worktree}/edited-after.txt`) : undefined;
      if (edited) await Bun.write(edited, "mine");
      if (files) {
        // The fork shares this worktree, so the server refuses and says why; nothing changes.
        await expect(rewind(client, id, String(sent()!.sourceItemId), true)).rejects.toThrow(/isolated worktree/);
        expect(client.registry.get(composer.drafts)[id]).toBe("typed since");
        await client.dispatch({ type: "thread.delete", commandId: CommandId.make(crypto.randomUUID()), threadId: fork });
      }
      if (repo)
        expect(client.getThread(id).projection!.checkpoints.map((c) => c.status)).not.toContain("ready");
      await rewind(client, id, String(sent()!.sourceItemId), files);
      if (edited) expect(await Bun.file(edited.name!).exists()).toBe(false);
      expect(client.registry.get(composer.drafts)[id]).toBe(
        "typed since\n\nReply exactly message-actions-ok. Do not use tools or change files.",
      );
      const restored = client.registry.get(composer.images)[id]!;
      expect(restored.map((a) => [a.upload?.name, Buffer.from(a.bytes).toString()])).toEqual([["note.txt", "keep me"]]);
      expect(sent()).toBeUndefined();
    } finally {
      await client.dispose();
      if (repo) await rename(`${repo}/git-off`, `${repo}/.git`);
    }
  },
  240_000,
);
