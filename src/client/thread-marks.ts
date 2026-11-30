import { Database } from "bun:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";

export type Bookmark = {
  project: string;
  thread: string;
  message: string;
  label: string;
};

export function threadMarks(path: string) {
  let db: Database | undefined;
  function open() {
    if (db) return db;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const handle = new Database(path, { create: true });
    try {
      chmodSync(path, 0o600);
      handle.exec(
        "PRAGMA busy_timeout=2000; CREATE TABLE IF NOT EXISTS marks(project TEXT, thread TEXT, message TEXT, label TEXT, PRIMARY KEY(project,thread,message)); CREATE TABLE IF NOT EXISTS reviews(thread TEXT, scope TEXT, path TEXT, digest TEXT, PRIMARY KEY(thread,scope,path))",
      );
      db = handle;
      return db;
    } catch (error) {
      handle.close();
      throw error;
    }
  }
  return {
    close() {
      db?.close();
      db = undefined;
    },
    bookmarks(project: string) {
      return open()
        .query<Bookmark, [string]>(
          "SELECT * FROM marks WHERE project=? ORDER BY rowid DESC",
        )
        .all(project);
    },
    toggle(mark: Bookmark) {
      const store = open();
      return store
        .transaction(() => {
          if (
            store.run(
              "DELETE FROM marks WHERE project=? AND thread=? AND message=?",
              [mark.project, mark.thread, mark.message],
            ).changes
          )
            return false;
          store.run("INSERT INTO marks VALUES(?,?,?,?)", [
            mark.project,
            mark.thread,
            mark.message,
            mark.label,
          ]);
          return true;
        })
        .immediate();
    },
    reviewed(thread: string, scope: string) {
      return new Map(
        open()
          .query<{ path: string; digest: string }, [string, string]>(
            "SELECT path,digest FROM reviews WHERE thread=? AND scope=?",
          )
          .all(thread, scope)
          .map((row) => [row.path, row.digest]),
      );
    },
    review(thread: string, scope: string, path: string, digest?: string) {
      if (digest)
        open().run("INSERT OR REPLACE INTO reviews VALUES(?,?,?,?)", [
          thread,
          scope,
          path,
          digest,
        ]);
      else
        open().run(
          "DELETE FROM reviews WHERE thread=? AND scope=? AND path=?",
          [thread, scope, path],
        );
    },
  };
}

export const patchDigest = (lines: readonly string[]) =>
  createHash("sha256").update(lines.join("\n")).digest("hex");
