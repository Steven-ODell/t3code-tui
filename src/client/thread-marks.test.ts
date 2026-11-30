import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { threadMarks, patchDigest } from "./thread-marks";

test("bookmarks and file review survive separate Tercet sessions", () => {
  const dir = mkdtempSync(join(tmpdir(), "tercet-marks-"));
  const path = join(dir, "marks.sqlite");
  const a = threadMarks(path),
    b = threadMarks(path);
  try {
    const mark = {
      project: "project",
      thread: "thread",
      message: "source/message",
      label: "Reply",
    };
    expect(a.toggle(mark)).toBe(true);
    expect(b.bookmarks("project")).toEqual([mark]);
    expect(b.bookmarks("elsewhere")).toEqual([]);
    expect(b.toggle(mark)).toBe(false);
    expect(a.bookmarks("project")).toEqual([]);
    a.review("thread", "all", "file", patchDigest(["+old"]));
    expect(b.reviewed("thread", "all").get("file")).not.toBe(
      patchDigest(["+new"]),
    );
    expect(b.reviewed("thread", "1").size).toBe(0);
    b.review("thread", "all", "file");
    expect(a.reviewed("thread", "all").size).toBe(0);
  } finally {
    a.close();
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
