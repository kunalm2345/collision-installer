import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import type { Ecosystem, PackageManager } from './types.js';

function nodeManager(dir: string, project: string): PackageManager | undefined {
  const has = (name: string) => fs.existsSync(path.join(dir, name));
  const manifest = (name: string) => {
    try {
      const source = fs.readFileSync(path.join(dir, name), 'utf8');
      return name.endsWith('.yaml') ? (parse(source) ?? {}) : JSON.parse(source);
    } catch {
      return undefined;
    }
  };
  const pkg = has('package.json') ? manifest('package.json') : undefined;
  const pnpm = has('pnpm-workspace.yaml');
  if (dir !== project) {
    let patterns = pkg?.workspaces?.packages ?? pkg?.workspaces;
    if (pnpm) {
      const workspace = manifest('pnpm-workspace.yaml');
      if (!workspace || typeof workspace !== 'object') return;
      // pnpm includes nested packages by default when only settings are specified.
      patterns = workspace.packages ?? ['**'];
    }
    if (!Array.isArray(patterns)) return;
    const relative = path.relative(dir, project).split(path.sep).join('/');
    let included = false;
    for (const pattern of patterns) {
      if (typeof pattern !== 'string') continue;
      const glob = pattern.replace(/^!/, '').replace(/^\.\//, '').replace(/\/$/, '');
      if (!path.matchesGlob(relative, glob)) continue;
      if (pattern.startsWith('!')) return;
      included = true;
    }
    if (!included) return;
  }
  if (has('pnpm-lock.yaml')) return 'pnpm';
  if (has('bun.lockb') || has('bun.lock')) return 'bun';
  if (has('yarn.lock')) return 'yarn';
  if (has('package-lock.json')) return 'npm';
  const manager = pkg?.packageManager?.split?.('@')[0];
  if (['pnpm', 'yarn', 'bun', 'npm'].includes(manager)) return manager;
  if (pnpm) return 'pnpm';
}

export function detectPackageManager(
  projectDir: string,
  ecosystem: Ecosystem = 'node',
): PackageManager {
  const exists = (rel: string) => fs.existsSync(path.join(projectDir, rel));

  if (ecosystem === 'node' || exists('package.json')) {
    const project = path.resolve(projectDir);
    let dir = project;
    while (true) {
      const manager = nodeManager(dir, project);
      if (manager) return manager;
      const parent = path.dirname(dir);
      if (fs.existsSync(path.join(dir, '.git')) || parent === dir) break;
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
