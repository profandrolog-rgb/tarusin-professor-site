import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("vite-react-ssg render patch target", () => {
  it("still contains the hydrate check replaced by vite.config.ts", () => {
    const src = readFileSync("node_modules/vite-react-ssg/dist/index.mjs", "utf8");
    expect(src).toContain('if (!isSSR && process.env.NODE_ENV === "development") {');
  });
});
