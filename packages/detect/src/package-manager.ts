import fs from 'node:fs';
import path from 'node:path';
import type { Ecosystem, PackageManager } from './types.js';

export function detectPackageManager(
  projectDir: string,
  ecosystem: Ecosystem = 'node',
): PackageManager {
  const exists = (rel: string) => fs.existsSync(path.join(projectDir, rel));

  if (ecosystem === 'node' || exists('package.json')) {
    let dir = path.resolve(projectDir);
    while (true) {
      const has = (name: string) => fs.existsSync(path.join(dir, name));
      if (has('pnpm-lock.yaml')) return 'pnpm';
      if (has('bun.lockb') || has('bun.lock')) return 'bun';
      if (has('yarn.lock')) return 'yarn';
      if (has('package-lock.json')) return 'npm';
      if (has('package.json')) {
        try {
          const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
          const manager = pkg.packageManager?.split('@')[0];
          if (['pnpm', 'yarn', 'bun', 'npm'].includes(manager)) return manager;
        } catch {
          // A malformed manifest can still be in a workspace with a lockfile.
        }
      }
      if (has('pnpm-workspace.yaml')) return 'pnpm';
      const parent = path.dirname(dir);
      if (has('.git') || parent === dir) break;
      dir = parent;
    }
    if (exists('package.json')) return 'npm';
  }

  if (ecosystem === 'python' || exists('pyproject.toml') || exists('requirements.txt')) {
    if (exists('uv.lock')) return 'uv';
    if (exists('poetry.lock')) return 'poetry';
    return 'pip';
  }

  if (ecosystem === 'go' || exists('go.mod')) return 'go';
  if (ecosystem === 'rust' || exists('Cargo.toml')) return 'cargo';

  return 'unknown';
}

export function installCommandFor(pm: PackageManager, packages: string[]): string {
  const list = packages.join(' ');
  switch (pm) {
    case 'pnpm':
      return `pnpm add ${list}`;
    case 'yarn':
      return `yarn add ${list}`;
    case 'bun':
      return `bun add ${list}`;
    case 'npm':
      return `npm install ${list}`;
    case 'uv':
      return `uv add ${list}`;
    case 'poetry':
      return `poetry add ${list}`;
    case 'pip':
      return `pip install ${list}`;
    case 'go':
      return `go get ${list}`;
    case 'cargo':
      return `cargo add ${list}`;
    default:
      return `npm install ${list}`;
  }
}
