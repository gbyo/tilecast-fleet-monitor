// How the wallboard is bundled: for the package (widget.mjs) and for the
// browser preview (preview.mjs). Tilecast's Widget libraries come from the
// SDK checkout that scripts/sdk.sh pins.
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sdk = (path) => `${root}.tilecast-sdk/packages/${path}`;

export { root };
export const options = {
  absWorkingDir: root,
  bundle: true,
  charset: "utf8",
  format: "iife",
  legalComments: "eof",
  loader: { ".woff2": "dataurl" },
  minify: true,
  nodePaths: [`${root}node_modules`],
  target: ["es2021"],
  alias: {
    "@tilecast/widget-kit": sdk("widget-kit/src/index.ts"),
    "@tilecast/widget-sdk": sdk("widget-sdk/src/index.ts"),
  },
  plugins: [
    {
      // The Widget SDK's index also exports Studio's form helpers. The board
      // uses none of them, so their schema library stays out of the bundle.
      name: "without-studio-helpers",
      setup(build) {
        build.onLoad({ filter: /widget-sdk\/src\/authoring\.ts$/ }, () => ({
          contents:
            "export const AUTHORING_SECTIONS = [], authoringUiOf = null, groupAuthoringFields = null, visibleAuthoringFields = null;",
          loader: "js",
        }));
      },
    },
  ],
  tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
};
