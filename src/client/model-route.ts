// Per-thread routing badges for Claude threads, shown only with `extras.routeBadges`.
//
//   ATIS xxx   Claude Code's transcript carries an `atis` tag (first three characters shown). An
//              opaque server tag, possibly an experiment assignment; it does not prove a reroute.
//   REROUTED   in the newest run that has replies, one names a model other than the one picked,
//              or Claude Code recorded a fallback to another model.
//
// tercet runs on the T3 server host, so this reads T3's database and Claude Code's transcripts.
// Anything missing or unreadable means no badge.
import { Database } from "bun:sqlite";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { useEffect, useState } from "react";

export interface ModelRoute {
  atis?: string;
  rerouted?: { picked: string; got: string };
}

export const routeParts = (route: ModelRoute) => [
  ...(route.rerouted ? ["REROUTED"] : []),
  ...(route.atis ? [`ATIS ${route.atis}`] : []),
];
export const routeLabel = (route: ModelRoute) => routeParts(route).join(" ");
/** Splits a row's text around the badge words so each can take its own color. */
export const ROUTE_WORDS = /(REROUTED|ATIS \S{1,3})/;

/** One reply or recorded fallback in a transcript. */
export interface RouteEvent {
  at: number;
  model: string;
  /** Set for a recorded fallback: the model it left. */
  from?: string;
}
export interface TranscriptFacts {
  atis: string;
  events: RouteEvent[];
}

/** Adds one transcript line. Lines that cannot matter are skipped before parsing. */
export function readTranscriptLine(facts: TranscriptFacts, line: string) {
  if (!/"atis-latch"|"assistant"|fallback"/.test(line)) return;
  let entry: any;
  try {
    entry = JSON.parse(line);
  } catch {
    return;
  }
  if (entry?.type === "atis-latch") {
    if (typeof entry.atis === "string") facts.atis = entry.atis;
    return;
  }
  const at = Date.parse(entry?.timestamp);
  if (!Number.isFinite(at) || entry.isSidechain === true) return;
  if (entry.type === "assistant") {
    const model = entry.message?.model;
    // "<synthetic>" is Claude Code's own placeholder reply (errors, interrupts).
    if (typeof model === "string" && !model.startsWith("<")) facts.events.push({ at, model });
  } else if (
    entry.type === "system" &&
    /^model_(refusal_|consent_)?fallback$/.test(entry.subtype) &&
    typeof entry.fallbackModel === "string"
  ) {
    facts.events.push({ at, model: entry.fallbackModel, from: String(entry.originalModel) });
  }
}

/** `claude-x[1m]` and `claude-x-20260101` are the same model as `claude-x`. */
const baseModel = (model: string) => model.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");

export interface RunInfo {
  picked: string;
  startedAt: number;
}

/** `runs` newest first. The newest run with any reply or fallback decides. */
export function rerouteOf(runs: readonly RunInfo[], events: readonly RouteEvent[]) {
  let end = Number.POSITIVE_INFINITY;
  for (const run of runs) {
    const mine = events.filter((e) => e.at >= run.startedAt && e.at < end);
    end = run.startedAt;
    if (!mine.length) continue;
    const fallback = mine.find((e) => e.from !== undefined);
    if (fallback) return { picked: fallback.from!, got: fallback.model };
    const other = mine.find((e) => baseModel(e.model) !== baseModel(run.picked));
    return other ? { picked: run.picked, got: other.model } : undefined;
  }
  return undefined;
}

export function modelRouteOf(runs: readonly RunInfo[], facts: TranscriptFacts): ModelRoute | undefined {
  const atis = facts.atis.slice(0, 3);
  const rerouted = rerouteOf(runs, facts.events);
  if (!atis && !rerouted) return undefined;
  return { ...(atis ? { atis } : {}), ...(rerouted ? { rerouted } : {}) };
}

interface RunRow {
  threadId: string;
  driver: string | null;
  nativeId: string | null;
  picked: string | null;
  startedAt: string | null;
}
const RUNS_SQL = `
  SELECT r.thread_id AS threadId, p.driver AS driver,
         json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS nativeId,
         json_extract(r.payload_json, '$.modelSelection.model') AS picked,
         json_extract(r.payload_json, '$.startedAt') AS startedAt
  FROM orchestration_v2_projection_runs r
  JOIN orchestration_v2_projection_provider_threads p ON p.provider_thread_id = r.provider_thread_id
  WHERE r.thread_id = ?1 AND json_extract(r.payload_json, '$.startedAt') IS NOT NULL
  ORDER BY r.ordinal DESC LIMIT 5`;

interface Cached {
  path: string;
  offset: number;
  facts: TranscriptFacts;
}

export function createModelRouteReader(options: { baseDir: string; claudeDir?: string }) {
  const claudeDir =
    options.claudeDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  const projects = join(claudeDir, "projects");
  const cache = new Map<string, Cached>();

  const find = async (nativeId: string) => {
    for (const dir of await readdir(projects)) {
      const path = join(projects, dir, `${nativeId}.jsonl`);
      if (await stat(path).then(() => true, () => false)) return path;
    }
    return undefined;
  };

  /** Reads only what the transcript gained since last time, up to its last whole line. */
  const factsOf = async (nativeId: string) => {
    let cached = cache.get(nativeId);
    if (!cached) {
      const path = await find(nativeId);
      if (!path) return undefined;
      cached = { path, offset: 0, facts: { atis: "", events: [] } };
      cache.set(nativeId, cached);
    }
    const { size } = await stat(cached.path);
    if (size < cached.offset) {
      cached.offset = 0;
      cached.facts = { atis: "", events: [] };
    }
    if (size === cached.offset) return cached.facts;
    const file = await open(cached.path, "r");
    try {
      const buffer = Buffer.alloc(size - cached.offset);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, cached.offset);
      const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
      // A second call may have advanced the offset while this one was reading.
      const from = size - buffer.length;
      if (end && from === cached.offset) {
        for (const line of buffer.toString("utf8", 0, end).split("\n"))
          readTranscriptLine(cached.facts, line);
        cached.offset = from + end;
      }
    } finally {
      await file.close();
    }
    return cached.facts;
  };

  return async (threadIds: readonly string[]) => {
    const routes = new Map<string, ModelRoute>();
    let db: Database | undefined;
    const wanted: { id: string; nativeId: string; runs: RunInfo[] }[] = [];
    try {
      db = new Database(join(options.baseDir, "userdata/statev2.sqlite"), { readonly: true });
      const query = db.query<RunRow, [string]>(RUNS_SQL);
      for (const id of threadIds) {
        const rows = query.all(id);
        const latest = rows[0];
        // A thread whose newest run is not Claude's gets no badge.
        if (latest?.driver !== "claudeAgent" || !latest.nativeId) continue;
        const runs = rows
          .filter((row) => row.nativeId === latest.nativeId)
          .map((row) => ({ picked: row.picked ?? "", startedAt: Date.parse(row.startedAt!) }));
        wanted.push({ id, nativeId: latest.nativeId, runs });
      }
    } catch {
      return routes;
    } finally {
      db?.close();
    }
    for (const { id, nativeId, runs } of wanted) {
      const facts = await factsOf(nativeId).catch(() => undefined);
      const route = facts && modelRouteOf(runs, facts);
      if (route) routes.set(id, route);
    }
    return routes;
  };
}

export type ModelRouteReader = ReturnType<typeof createModelRouteReader>;

const ROUTE_POLL_MS = 5_000;
const NO_ROUTES: ReadonlyMap<string, ModelRoute> = new Map();

/** Routes for the threads on screen, re-read every few seconds. */
export function useModelRoutes(
  read: ModelRouteReader | undefined,
  threadIds: readonly string[],
): ReadonlyMap<string, ModelRoute> {
  const [routes, setRoutes] = useState(NO_ROUTES);
  const key = threadIds.join("\n");
  useEffect(() => {
    if (!read || !key) return undefined;
    let live = true;
    const refresh = () =>
      void read(key.split("\n")).then((next) => {
        if (!live) return;
        const signature = (m: ReadonlyMap<string, ModelRoute>) => JSON.stringify([...m]);
        setRoutes((last) => (signature(last) === signature(next) ? last : next));
      });
    refresh();
    const timer = setInterval(refresh, ROUTE_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [read, key]);
  return routes;
}
