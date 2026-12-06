// Builds the wallboard into widgets/board/runtime/index.js, the fixed path
// Tilecast loads a package Widget from.
import { build } from "esbuild";
import { options } from "./esbuild.mjs";

await build({
  ...options,
  banner: { js: "/*! Includes Geist, Copyright The Geist Project Authors, SIL Open Font License 1.1, and Lit. See THIRD_PARTY_NOTICES.md. */" },
  entryPoints: ["wallboard/index.ts"],
  outfile: "widgets/board/runtime/index.js",
});
