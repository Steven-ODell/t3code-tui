import { expect, test } from "bun:test";
import type { ServerProvider } from "@t3tools/contracts";
import { selectable } from "./model-picker.tsx";

const provider = (extra: object) =>
  ({ enabled: true, status: "ready", ...extra }) as unknown as ServerProvider;

// supportsTextGeneration only covers background titles and commit messages, not chat.
test("a provider without background text generation can still be chatted with", () => {
  expect(selectable(provider({ supportsTextGeneration: false }))).toBe(true);
});

test("disabled and unavailable providers stay unselectable", () => {
  expect(selectable(provider({ enabled: false }))).toBe(false);
  expect(selectable(provider({ availability: "unavailable" }))).toBe(false);
});
