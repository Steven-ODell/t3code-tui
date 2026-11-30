import { useMemo, useState } from "react";
import { patchDigest, type threadMarks } from "./thread-marks";
import type { DiffFile } from "./diff";

/** Reviewing the old version of a patch never hides its replacement. */
export function useReviewedFiles(
  parsed: DiffFile[],
  store: ReturnType<typeof threadMarks> | undefined,
  thread: string | undefined,
  scope: string,
) {
  const [showReviewed, setShowReviewed] = useState(false);
  const [revision, setRevision] = useState(0);
  const allFiles = useMemo(
    () => parsed.map((file) => ({ ...file, digest: patchDigest(file.lines) })),
    [parsed],
  );
  const saved = useMemo(() => {
    if (!thread || !store || !allFiles.length) return;
    try {
      return store.reviewed(thread, scope);
    } catch {
      return;
    }
  }, [thread, store, scope, revision, allFiles]);
  const isReviewed = (file: (typeof allFiles)[number]) =>
    saved?.get(file.path) === file.digest;
  const remaining = allFiles.filter((file) => !isReviewed(file));
  const files = showReviewed ? allFiles : remaining;
  function toggle(file: (typeof allFiles)[number]) {
    if (!thread || !store) return;
    store.review(
      thread,
      scope,
      file.path,
      isReviewed(file) ? undefined : file.digest,
    );
    setRevision((n) => n + 1);
  }
  return {
    allFiles,
    remaining,
    files,
    showReviewed,
    setShowReviewed,
    isReviewed,
    toggle,
  };
}
