import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModelRouteReader, modelRouteOf, readTranscriptLine, routeLabel } from "./model-route";

const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const reply = (second: number, model: string, extra = {}) =>
  JSON.stringify({ type: "assistant", timestamp: at(second), message: { model }, ...extra });
const latch = (atis: string) => JSON.stringify({ type: "atis-latch", atis });
const fallback = (second: number, subtype: string) =>
  JSON.stringify({
    type: "system",
    subtype,
    timestamp: at(second),
    originalModel: "claude-a",
    fallbackModel: "claude-b",
  });
const run = (second: number, picked = "claude-a") => ({ picked, startedAt: Date.parse(at(second)) });
const route = (lines: string[], runs = [run(0)]) => {
  const facts = { atis: "", events: [] };
  for (const line of lines) readTranscriptLine(facts, line);
  return modelRouteOf(runs, facts);
};

test("no tag and the picked model: no badge", () => {
  expect(route([latch(""), reply(1, "claude-a")])).toBeUndefined();
  expect(route([reply(1, "claude-a-20260101")], [run(0, "claude-a[1m]")])).toBeUndefined();
  expect(route([reply(1, "<synthetic>"), reply(2, "claude-b", { isSidechain: true })])).toBeUndefined();
  expect(route([fallback(1, "model_refusal_no_fallback")])).toBeUndefined();
});

test("a tag shows its first three characters", () => {
  expect(routeLabel(route([latch("deee4b3f"), reply(1, "claude-a")])!)).toBe("ATIS dee");
});

test("another model or a recorded fallback is a reroute", () => {
  expect(route([reply(1, "claude-b")])?.rerouted).toEqual({ picked: "claude-a", got: "claude-b" });
  expect(route([fallback(1, "model_fallback")])?.rerouted?.got).toBe("claude-b");
  expect(routeLabel(route([latch("abcdef"), fallback(1, "model_refusal_fallback")])!)).toBe(
    "REROUTED ATIS abc",
  );
});

test("only the newest run with replies counts", () => {
  const lines = [reply(1, "claude-b"), reply(11, "claude-a")];
  expect(route(lines, [run(10), run(0)])).toBeUndefined();
  // The newest run has no reply yet, so the one before still decides.
  expect(route(lines.slice(0, 1), [run(10), run(0)])?.rerouted?.got).toBe("claude-b");
  // A deliberate model switch between runs is not a reroute.
  expect(route(lines, [run(10), run(0, "claude-b")])).toBeUndefined();
});

test("reads the database and follows a growing transcript", async () => {
  const root = mkdtempSync(join(tmpdir(), "tercet-route."));
  try {
    mkdirSync(join(root, "userdata"));
    mkdirSync(join(root, "claude/projects/p"), { recursive: true });
    const db = new Database(join(root, "userdata/statev2.sqlite"));
    db.run("CREATE TABLE orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider_thread_id, payload_json)");
    db.run("CREATE TABLE orchestration_v2_projection_provider_threads (provider_thread_id, driver, payload_json)");
    for (const [thread, driver] of [["t1", "claudeAgent"], ["t2", "codex"]]) {
      db.run("INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, ?)", [
        thread,
        driver,
        JSON.stringify({ nativeThreadRef: { nativeId: "native" } }),
      ]);
      db.run("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, 1, ?, ?)", [
        thread,
        thread,
        thread,
        JSON.stringify({ modelSelection: { model: "claude-a" }, startedAt: at(0) }),
      ]);
    }
    db.close();
    const transcript = join(root, "claude/projects/p/native.jsonl");
    appendFileSync(transcript, `${latch("deee")}\n${reply(1, "claude-a")}\n{"type":"assist`);
    const read = createModelRouteReader({ baseDir: root, claudeDir: join(root, "claude") });
    expect([...(await read(["t1", "t2", "missing"]))]).toEqual([["t1", { atis: "dee" }]]);
    appendFileSync(
      transcript,
      `ant","timestamp":"${at(2)}","message":{"model":"claude-b"}}\n`,
    );
    expect((await read(["t1"])).get("t1")?.rerouted?.got).toBe("claude-b");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
