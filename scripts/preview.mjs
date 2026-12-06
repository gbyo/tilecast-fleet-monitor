// Shows the wallboard in a browser with example fleets:
//   npm run preview, then open http://localhost:4180/?case=campus
import { context } from "esbuild";
import { options, root } from "./esbuild.mjs";

const preview = await context({
  ...options,
  alias: {
    "@tilecast/widget-sdk/testing": `${root}.tilecast-sdk/packages/widget-sdk/src/testing.ts`,
    ...options.alias,
  },
  entryPoints: { preview: "wallboard/preview/index.ts" },
  outdir: "wallboard/preview",
  write: false,
});
const { port } = await preview.serve({
  host: "localhost",
  port: Number(process.env.PORT ?? 4180),
  servedir: `${root}wallboard/preview`,
});
console.log(`http://localhost:${port}/`);
