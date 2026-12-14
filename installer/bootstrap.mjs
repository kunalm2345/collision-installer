#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createInstaller, loadConfigFile } from './runtime.mjs';

const assets = import.meta.dirname;
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

function endpoint(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
    throw new Error('Use an HTTPS URL without credentials, query or fragment.');
  }
  return url;
}

async function getSettings(flags, profile, ask) {
  const field = async (key, question, defaultValue) => {
    if (flags[key] !== undefined) return flags[key].trim();
    if (ask) return (await ask({ question, defaultValue })).trim();
    return defaultValue ?? '';
  };
  const name = await field('name', 'Product name', path.basename(profile.projectDir));
  if (!name || /[\x00-\x1f\x7f]/.test(name)) throw new Error('Enter a product name.');
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!id || id.length > 100) throw new Error('Use a short name with letters or numbers.');
  const sdk = await field('sdk', 'SDK package', id);
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(sdk)) {
    throw new Error('Enter a valid SDK package name.');
  }
  const origin = await field('gateway', 'Public gateway origin (https://…)');
  if (!origin || endpoint(origin).pathname !== '/') throw new Error('Set --gateway to an HTTPS origin.');
  const gateway = endpoint(origin).origin;
  const mcp = await field('mcp', 'MCP URL (optional)');
  if (mcp) endpoint(mcp);
  return { id, name, sdk, gateway, mcp };
}

async function generate(project, settings, guide) {
  const { id, name, sdk, gateway, mcp } = settings;
  const target = path.join(project, 'collision');
  const stage = fs.mkdtempSync(path.join(project, '.collision-'));
  try {
    const cli = path.join(stage, 'cli');
    fs.mkdirSync(cli);
    for (const file of ['LICENSE', 'runtime.mjs', 'install.mjs']) {
      fs.copyFileSync(path.join(assets, file), path.join(cli, file));
    }
    fs.chmodSync(path.join(cli, 'install.mjs'), 0o755);
    const manifest = readJson(path.join(assets, 'package.json'));
    const bin = id + '-install';
    writeJson(path.join(cli, 'package.json'), {
      ...manifest, name: bin, bin: { [bin]: 'install.mjs' },
      files: ['install.mjs', 'runtime.mjs', 'collision.config.json', 'skills'],
    });
    fs.cpSync(path.join(assets, 'template/skills'), path.join(cli, 'skills'), { recursive: true });
    const next = path.join(cli, 'skills/nextjs.md');
    fs.writeFileSync(next, fs.readFileSync(next, 'utf8').replaceAll('Your Product', () => name));
    const instructions = guide || 'Install ' + sdk + ' using the detected package manager. Check the SDK documentation before initializing it.';
    fs.writeFileSync(path.join(cli, 'skills/product.md'),
      '---\nid: product\ndescription: SDK installation instructions\n---\n' + instructions + '\n');
    writeJson(path.join(cli, 'collision.config.json'), {
      vendor: { id, name, tagline: 'Set up ' + sdk + ' in your project' },
      auth: {
        type: 'oauth-pkce', clientId: id + '-cli',
        authorizeUrl: gateway + '/oauth/authorize', tokenUrl: gateway + '/oauth/token',
      },
      provider: { kind: 'gateway', gatewayUrl: gateway, model: 'openai/gpt-4.1-mini' },
      prompts: { system: 'Use the ' + sdk + ' SDK. Load the product skill and any matching framework skill before making changes.' },
      skills: { sources: [{ type: 'local', dir: './skills' }] },
      mcp: { servers: mcp ? [{ id, name, url: mcp, transport: 'http' }] : [] },
    });
    await loadConfigFile(path.join(cli, 'collision.config.json'));
    fs.cpSync(path.join(assets, 'gateway'), path.join(stage, 'gateway'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'gateway/.env.example'), [
      'COLLISION_PUBLIC_URL=' + gateway,
      'COLLISION_VENDOR_ID=' + id,
      'COLLISION_VENDOR_NAME=' + name,
      'COLLISION_OIDC_ISSUER=',
      'COLLISION_OIDC_CLIENT_ID=',
      'COLLISION_OIDC_CLIENT_SECRET=',
      'COLLISION_TOKEN_SECRET=',
      'COLLISION_ALLOWED_MODELS=gpt-4.1-mini',
      'OPENAI_API_KEY=',
      '',
    ].join('\n'));
    fs.copyFileSync(path.join(assets, 'SETUP.md'), path.join(stage, 'README.md'));
    fs.writeFileSync(path.join(stage, '.gitignore'), 'node_modules/\n.env*\n!.env.example\n*.tgz\n');
    if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error('collision/ already exists.');
    fs.renameSync(stage, target);
  } finally {
    fs.rmSync(stage, { force: true, recursive: true });
  }
  return [
    'Created collision/ for ' + name,
    'Preview    cd collision/cli && npm install && node install.mjs --dry-run',
    'Callback   ' + gateway + '/oauth/callback',
    'Deploy     See collision/README.md',
  ].join('\n');
}

async function main() {
  const { values } = parseArgs({ options: {
    dir: { type: 'string' },
    name: { type: 'string' },
    sdk: { type: 'string' },
    gateway: { type: 'string' },
    mcp: { type: 'string' },
    agent: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    headless: { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('collision-installer [--dir path] [--name product] [--sdk package] [--gateway https://host] [--mcp https://host/mcp] [--agent] [--dry-run] [--headless] [--json]');
    return;
  }
  const projectDir = fs.realpathSync(values.dir || '.');
  if (!fs.statSync(projectDir).isDirectory()) throw new Error('Choose a project directory.');
  const tasks = [{ id: 'settings', label: 'Configure the installer', prompt: '' }];
  if (values.agent) tasks.push({
    id: 'guide', label: 'Draft the SDK guide with Pi', dependsOn: ['settings'],
    allowedTools: ['read', 'ls', 'find', 'grep'],
    prompt: 'Inspect the public SDK documentation in this repository. Return only Markdown installation instructions for developers integrating this SDK in their own projects. Omit private details and absolute paths. Flag missing information for review.',
  });
  tasks.push({
    id: 'generate', label: 'Create the CLI, OAuth screen and gateway',
    dependsOn: [values.agent ? 'guide' : 'settings'], prompt: '',
  });
  const installer = createInstaller({
    vendor: { id: 'collision', name: 'Collision', tagline: 'Build an install agent for your SDK' },
    provider: process.env.COLLISION_GATEWAY_URL
      ? { kind: 'gateway', model: 'openai/gpt-4.1-mini' }
      : { kind: 'openai', model: 'gpt-4.1-mini' },
    security: { allowBash: false },
    prompts: { tasks, system: 'You are authoring a product skill for a new Collision agent. Use read-only tools.' },
  });
  let settings;
  const result = await installer.run({
    projectDir, headless: values.headless, json: values.json, dryRun: values['dry-run'],
    localTasks: {
      async settings({ profile, askUser }) {
        if (fs.lstatSync(path.join(projectDir, 'collision'), { throwIfNoEntry: false })) {
          throw new Error('collision/ already exists. Choose a new directory or edit the existing configuration.');
        }
        if (!askUser && (!values.name || !values.sdk || !values.gateway)) {
          throw new Error('Headless setup requires --name, --sdk and --gateway.');
        }
        settings = await getSettings(values, profile, askUser);
        return settings.name + ' SDK: ' + settings.sdk;
      },
      async generate({ priorHandoffs }) {
        const guide = priorHandoffs.find(step => step.taskId === 'guide')?.summary;
        return generate(projectDir, settings, guide);
      },
    },
  });
  process.exitCode = result.ok ? 0 : 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
