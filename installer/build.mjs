import { build } from 'esbuild';
import fs from 'node:fs';

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const { engines } = read('package.json');
const { version } = read('packages/cli/package.json');
const dependencies = {};
for (const name of ['detect', 'core', 'tui', 'cli']) {
  const manifest = read('packages/' + name + '/package.json');
  for (const [dep, range] of Object.entries(manifest.dependencies ?? {})) {
    if (!range.startsWith('workspace:')) dependencies[dep] = range;
  }
}

// Inline the private workspace packages. Pi and Ink rely on their npm package layout.
fs.rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['packages/cli/dist/index.js'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: Object.keys(dependencies),
  outfile: 'dist/runtime.mjs',
});
const manifest = {
  name: 'collision-installer', version, type: 'module', engines,
  license: 'MIT', bin: { 'collision-installer': 'bootstrap.mjs' }, dependencies,
};
fs.writeFileSync('dist/package.json', JSON.stringify(manifest, null, 2) + '\n');
for (const file of ['bootstrap.mjs', 'discover.mjs', 'install.mjs', 'SETUP.md']) {
  fs.copyFileSync('installer/' + file, 'dist/' + file);
}
for (const file of ['LICENSE', 'README.md', 'template/skills']) {
  fs.cpSync(file, 'dist/' + file, { recursive: true });
}
for (const file of ['go.mod', 'go.sum', 'Dockerfile', 'cmd', 'internal']) {
  fs.cpSync('gateway/' + file, 'dist/gateway/' + file, {
    recursive: true,
    filter: file => fs.statSync(file).isDirectory() || /(?:\.go|\.html|branding\.json|go\.mod|go\.sum|Dockerfile)$/.test(file),
  });
}
fs.chmodSync('dist/bootstrap.mjs', 0o755);
