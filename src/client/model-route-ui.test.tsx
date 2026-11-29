import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { createClient } from "./runtime";
import { ThreadSidebar } from "./sidebar";
import { flatFixture } from "./sidebar-fixture";

test.each([32, 48])("a routed thread's row carries both badges at width %i", async (width) => {
  const client = createClient(
    {
      readToken: () => Effect.succeed("fake"),
      issueToken: () => Effect.die("no issuance"),
      wake: () => Effect.void,
      pause: () => Effect.never,
      follow: () => Effect.never,
      modelRoutes: async (ids) =>
        new Map([[ids[0]!, { atis: "dee", rerouted: { picked: "a", got: "b" } }]]),
    },
    false,
  );
  client.registry.set(client.snapshot, flatFixture());
  const view = await testRender(
    <ThreadSidebar client={client} width={width} height={30} enabled keyboardEnabled />,
    { width, height: 30 },
  );
  try {
    await act(async () => void (await Bun.sleep(20)));
    await view.flush();
    const frame = view.captureCharFrame();
    expect(frame.match(/REROUTED ATIS dee/g)).toHaveLength(1);
  } finally {
    await act(async () => view.renderer.destroy());
    await client.dispose();
  }
});
