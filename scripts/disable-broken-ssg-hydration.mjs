import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const outputDirectory = path.resolve("dist");
const hydrationMarker = ' data-server-rendered="true"';
let changedFiles = 0;

async function visit(directory) {
  const entries = await readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    const filePath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      await visit(filePath);
      continue;
    }

    if (!entry.isFile() || path.extname(entry.name) !== ".html") continue;

    const html = await readFile(filePath, "utf8");
    if (!html.includes(hydrationMarker)) continue;

    await writeFile(filePath, html.replaceAll(hydrationMarker, ""));
    changedFiles += 1;
  }
}

await visit(outputDirectory);
console.log(`Disabled hydration for ${changedFiles} generated HTML files.`);
