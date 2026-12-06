import { OrchestrationV2ShellSnapshot } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const codec = Schema.toCodecJson(OrchestrationV2ShellSnapshot);

/**
 * The last thread list, kept on disk so the next launch draws it before the server answers.
 * Best effort both ways: a missing, corrupt or outdated file just means no early list.
 */
export function shellCache(path: string, readOnly = false) {
  return {
    read(): OrchestrationV2ShellSnapshot | null {
      try {
        return Schema.decodeUnknownSync(codec)(JSON.parse(readFileSync(path, "utf8")));
      } catch {
        return null;
      }
    },
    write(snapshot: OrchestrationV2ShellSnapshot) {
      if (readOnly) return;
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${process.pid}.tmp`;
        writeFileSync(temporary, JSON.stringify(Schema.encodeSync(codec)(snapshot)), { mode: 0o600 });
        renameSync(temporary, path);
      } catch {}
    },
  };
}
