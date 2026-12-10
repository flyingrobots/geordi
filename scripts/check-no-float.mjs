// Check all Rust modules, including nested directories, with Rust's token syntax.
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../crates/geordi-raster/src/', import.meta.url));
const workspace = fileURLToPath(new URL('../', import.meta.url));
const root = process.argv[2] === undefined ? defaultRoot : resolve(process.argv[2]);

async function rustSources(directory) {
  const paths = [];
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      paths.push(...await rustSources(path));
    } else if (entry.isFile() && path.endsWith('.rs')) {
      paths.push(path);
    }
  }
  return paths;
}

const sources = await rustSources('.');
const result = spawnSync('cargo', ['run', '--quiet', '--locked', '-p', 'raster-token-check', '--', root, ...sources], {
  cwd: workspace, stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
