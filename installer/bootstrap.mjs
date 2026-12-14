#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { discover } from './discover.mjs';
import { parseArgs } from 'node:util';
import { createInstaller, isHeadless, loadConfigFile } from './runtime.mjs';

const assets = import.meta.dirname;
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

function endpoint(value) {
  if (/[\s\x00-\x1f\x7f]/.test(value)) throw new Error('Enter an HTTPS URL without spaces.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
    throw new Error('Use an HTTPS URL without credentials, query or fragment.');
  }
  return url;
}

function review(settings) {
  const { name, sdk, mcp, gateway, skills } = settings;
  return [
    ['Product', name || 'Required'],
    ['SDK', sdk || 'Required'],
    ['MCP server', mcp || 'None'],
    ['Skills to publish', skills.length ? skills.map(skill => skill.source).join('\n') : 'None'],
    ['LLM gateway', gateway || 'Enter an HTTPS origin'],
    ['OAuth page', gateway.replace(/\/$/, '') + '/oauth/authorize'],
  ];
}

function validate(settings) {
  const { name, sdk, gateway, mcp } = settings;
  if (!name || /[\x00-\x1f\x7f]/.test(name)) throw new Error('Enter a product name.');
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!id || id.length > 100) throw new Error('Use a short name with letters or numbers.');
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(sdk)) {
    throw new Error('Enter a valid SDK package name.');
  }
  if (!gateway || endpoint(gateway).pathname !== '/') throw new Error('Set the gateway to an HTTPS origin.');
  if (mcp) endpoint(mcp);
  return { ...settings, id, gateway: endpoint(gateway).origin };
}

function withOverrides(detected, flags) {
  const settings = { ...detected };
  for (const key of ['name', 'sdk', 'gateway', 'mcp']) {
    if (flags[key] !== undefined) settings[key] = flags[key].trim();
  }
  // A complete scripted invocation opts into discovered extras only with --yes.
  if (isHeadless(flags) && !flags.yes && flags.name && flags.sdk && flags.gateway) {
    settings.skills = [];
    if (flags.mcp === undefined) settings.mcp = '';
  }
  return settings;
}

async function chooseSkills(ask, available, current) {
  const review = available.map((skill, index) => [String(index + 1), skill.source]);
  const defaultValue = current.map(skill => available.indexOf(skill) + 1).join(',') || 'none';
  let question = 'Skills to publish (numbers, all or none)';
  while (true) {
    const answer = (await ask({ question, review, defaultValue })).trim().toLowerCase();
    if (answer === 'all') return available;
    if (answer === 'none') return [];
    const numbers = answer.split(',').map(Number);
    if (numbers.every(n => Number.isInteger(n) && n >= 1 && n <= available.length)) {
      return available.filter((_, index) => numbers.includes(index + 1));
    }
    question = 'Use the listed numbers separated by commas, all or none';
  }
}

async function getSettings(flags, initial, ask) {
  const settings = { ...initial };
  if (!ask || flags.yes) {
    if (!flags.yes && (!flags.name || !flags.sdk || !flags.gateway)) {
      throw new Error('Review with --dry-run and pass --yes, or provide --name, --sdk and --gateway.');
    }
    return validate(settings);
  }

  let warning = '';
  while (true) {
    const action = await ask({
      question: warning || (settings.gateway ? 'Create the CLI, gateway and OAuth page?' : 'Choose a public gateway origin to continue'),
      review: review(settings),
      defaultValue: 'yes',
      hint: (settings.gateway ? 'Enter to create' : 'Enter to set origin') + ' · E to edit · N to cancel',
    });
    if (/^(n|no|cancel)$/i.test(action)) throw new Error('Setup cancelled before writing files.');
    if (/^(e|edit)$/i.test(action)) {
      settings.name = await ask({ question: 'Product name', defaultValue: settings.name });
      settings.sdk = await ask({ question: 'SDK package', defaultValue: settings.sdk });
      const mcp = await ask({ question: 'MCP URL (type - to skip)', defaultValue: settings.mcp });
      settings.mcp = mcp === '-' ? '' : mcp;
      if (initial.skills.length) settings.skills = await chooseSkills(ask, initial.skills, settings.skills);
      settings.gateway = await ask({ question: 'Public gateway origin (HTTPS)', defaultValue: settings.gateway });
      warning = '';
      continue;
    }
    if (!/^(y|yes)$/i.test(action)) continue;
    if (!settings.gateway) {
      settings.gateway = await ask({ question: 'Public gateway origin (e.g. https://install.example.com)' });
      continue;
    }
    try {
      return validate(settings);
    } catch (error) {
      warning = error.message + ' Choose E to edit.';
    }
  }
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
    for (const skill of settings.skills) {
      fs.writeFileSync(path.join(cli, 'skills', skill.id + '.md'), skill.content);
    }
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
      prompts: { system: 'Use the ' + sdk + ' SDK. Load the product skill and relevant repository and framework skills before making changes.' },
      skills: { sources: [{ type: 'local', dir: './skills' }] },
      mcp: { servers: mcp ? [{ id, name, url: mcp, transport: 'http' }] : [] },
    });
    await loadConfigFile(path.join(cli, 'collision.config.json'));
    fs.cpSync(path.join(assets, 'gateway'), path.join(stage, 'gateway'), { recursive: true });
    writeJson(path.join(stage, 'gateway/internal/config/branding.json'), { id, name, gateway });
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
    'Gateway           collision/gateway · ' + gateway,
    'OAuth endpoint    ' + gateway + '/oauth/authorize',
    'Preview           cd collision/cli && npm install && node install.mjs --dry-run',
    'Callback          ' + gateway + '/oauth/callback',
    'Deploy            See collision/README.md',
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
    yes: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    headless: { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('collision-installer [--dir path] [--name product] [--sdk package] [--gateway https://host] [--mcp https://host/mcp] [--agent] [--yes] [--dry-run] [--headless] [--json]');
    return;
  }
  const projectDir = fs.realpathSync(values.dir || '.');
  if (!fs.statSync(projectDir).isDirectory()) throw new Error('Choose a project directory.');
  const detected = withOverrides(discover(projectDir), values);
  if (values['dry-run']) {
    const plan = Object.fromEntries(review(detected));
    if (values.json) console.log(JSON.stringify({ type: 'discovery', plan }));
    else for (const [label, value] of Object.entries(plan)) console.log(label.padEnd(20) + value);
  }
  const tasks = [{ id: 'settings', label: 'Review detected settings', prompt: '' }];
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
      async settings({ askUser }) {
        if (fs.lstatSync(path.join(projectDir, 'collision'), { throwIfNoEntry: false })) {
          throw new Error('collision/ already exists. Choose a new directory or edit the existing configuration.');
        }
        settings = await getSettings(values, detected, askUser);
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
