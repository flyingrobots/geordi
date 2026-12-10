// Scan every Rust source, including nested modules, for forbidden primitive spellings.
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRoot = fileURLToPath(new URL("../crates/geordi-raster/src/", import.meta.url));

const root = process.argv[2] === undefined ? defaultRoot : resolve(process.argv[2]);

async function check(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await check(path);
    } else if (entry.name.endsWith(".rs")) {
      const lines = (await readFile(path, "utf8")).split("\n");
      for (const [index, line] of lines.entries()) {
        if (/f(?:32|64)\b/u.test(line)) {
          process.stderr.write(`${relative(root, path)}:${index + 1}: float primitive in integer raster source\n`);
          process.exitCode = 1;
        }
      }
    }
  }
}

await check(root);
