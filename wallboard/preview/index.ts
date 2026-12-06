import { mountForTest, createTestContext, fixtureResources } from "@tilecast/widget-sdk/testing";
import { definition } from "../index.ts";
import { cases, NOW } from "./fixtures.ts";

const opened = Date.now();
const clock = {
  now: () => NOW + Date.now() - opened,
  monotonicNow: () => performance.now(),
  after(delay: number, run: () => void) {
    const id = setTimeout(run, delay);
    return { cancel: () => clearTimeout(id) };
  },
};

const name = new URLSearchParams(location.search).get("case") ?? "library";
const records = (cases[name] ?? []).map((row, index) => ({
  id: String(index),
  values: Object.fromEntries(Object.entries(row).map(([key, text]) => [key, { kind: "text", text }])),
}));
mountForTest(definition as never, {
  config: { dataSourceId: "fleet" },
  container: document.getElementById("board")!,
  context: createTestContext({ clock, reducedMotion: false, mode: "playback" }),
  resources: fixtureResources({
    documents: { fleet: { schemaVersion: 1, datasets: [{ id: "records", kind: "records", fields: [], records }] } as never },
  }),
});
