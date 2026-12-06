/**
 * The Widget bundle Tilecast runs in its sandboxed frame. The frame reads the
 * definition from one global; it has no network and no host fonts, so the
 * bundle carries Tilecast's typeface.
 */
import latin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2";
import latinExt from "@fontsource-variable/geist/files/geist-latin-ext-wght-normal.woff2";
import { defineWidget } from "@tilecast/widget-sdk";
import { FleetBoardElement } from "./board.ts";
import { parseBoardConfig, resolveBoardData, type BoardConfig, type BoardData } from "./model.ts";

const faces = document.createElement("style");
faces.textContent = [
  [latinExt, "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF"],
  [latin, "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"],
]
  .map(
    ([source, range]) =>
      `@font-face{font-family:"Tilecast UI";font-weight:100 900;src:url(${source}) format("woff2-variations");unicode-range:${range}}`,
  )
  .join("");
document.head.append(faces);

export const definition = defineWidget<BoardConfig, BoardData>({
  type: "gbyo.fleet-monitor.board",
  version: 1,
  tagName: "fleet-monitor-board",
  parseConfig: parseBoardConfig,
  resolveData: resolveBoardData,
  element: FleetBoardElement,
});

(globalThis as Record<string, unknown>)["__tilecastWidgetDefinition"] = definition;
