// Install both npm packs in isolated projects and exercise Pi through the generated Go binary.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'collision-test-'));
const vendor = path.join(tmp, 'vendor');
const app = path.join(tmp, 'app');
const cli = path.join(vendor, 'collision/cli');
const gateway = path.join(vendor, 'collision/gateway');
const home = path.join(tmp, 'home');
const env = { ...process.env, HOME: home, CODEX_HOME: path.join(home, '.codex') };
const load = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
const admin = randomUUID();
const upstream = randomUUID();
const requests = [];
const model = http.createServer(async (req, res) => {
  if (req.url === '/mcp') {
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    let data = '';
    for await (const chunk of req) data += chunk;
    const rpc = JSON.parse(data);
    if (rpc.id === undefined) {
      res.writeHead(202).end();
      return;
    }
    const result = rpc.method === 'initialize'
      ? { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'beacon', version: '1' } }
      : { tools: [{ name: 'docs', inputSchema: { type: 'object', properties: {} } }] };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }));
    return;
  }
  assert.equal(req.url, '/v1/chat/completions');
  assert.equal(req.headers.authorization, 'Bearer ' + upstream);
  let body = '';
  for await (const chunk of req) body += chunk;
  const request = JSON.parse(body);
  requests.push(request);
  assert.equal(request.model, 'gpt-4.1-mini');
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  function emit(delta, finish_reason = null) {
    const chunk = {
      id: 'example', object: 'chat.completion.chunk', created: 1, model: request.model,
      choices: [{ index: 0, delta, finish_reason }],
    };
    res.write('data: ' + JSON.stringify(chunk) + '\n\n');
  }
  if (requests.length === 1) {
    emit({ role: 'assistant', tool_calls: [{
      index: 0, id: 'readDocs', type: 'function',
      function: { name: 'read', arguments: JSON.stringify({ path: 'README.md' }) },
    }] });
    emit({}, 'tool_calls');
  } else {
    emit({ role: 'assistant', content: 'Install the example SDK.' });
    emit({}, 'stop');
  }
  res.end('data: [DONE]\n\n');
});

async function packAndInstall(source, destination) {
  const { stdout } = await execute('npm', ['pack', '--silent', '--pack-destination', tmp], { cwd: source });
  await execute('npm', ['install', '--no-audit', '--no-fund', path.join(tmp, stdout.trim())], { cwd: destination });
}

let processHandle;
try {
  for (const dir of [vendor, app, env.CODEX_HOME, path.join(home, '.cursor')]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const codex = path.join(env.CODEX_HOME, 'config.toml');
  fs.writeFileSync(codex, '# keep\n[mcp_servers.other]\ncommand = "other"\n');
  save(path.join(vendor, 'package.json'), { name: '@beacon/js', productName: 'Beacon', homepage: 'https://docs.example.com', private: true });
  save(path.join(app, 'package.json'), { name: 'example', dependencies: { next: '15' } });
  fs.writeFileSync(path.join(vendor, 'README.md'), 'Example SDK reference for tool test');
  save(path.join(vendor, '.mcp.json'), {
    mcpServers: {
      other: { url: 'https://other.example.com/mcp' },
      beacon: { url: 'https://example.com/mcp' },
    },
  });
  const skillDir = path.join(vendor, '.agents/skills/quickstart');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: quickstart\ndescription: Beacon setup\n---\nImport Beacon.');
  fs.symlinkSync(path.join(vendor, 'README.md'), path.join(vendor, '.agents/skills/linked.md'));
  await packAndInstall(path.resolve('dist'), vendor);
  const bootstrap = path.join(vendor, 'node_modules/.bin/collision-installer');
  const opts = { cwd: vendor, env, timeout: 60000 };
  const explicit = ['--headless', '--name', 'Beacon', '--sdk', '@beacon/js', '--gateway', 'https://install.example.com'];
  const flags = [...explicit, '--mcp', 'https://example.com/mcp'];
  const docs = path.join(tmp, 'docs-only');
  fs.mkdirSync(docs);
  async function previewMcp(readme) {
    fs.writeFileSync(path.join(docs, 'README.md'), readme);
    const { stdout } = await execute(bootstrap, ['--dir', docs, '--json', '--dry-run'], opts);
    return JSON.parse(stdout.split('\n')[0]).plan['MCP server'];
  }
  assert.equal(await previewMcp('[MCP docs](https://docs.beacon.example/mcp)'), 'None');
  assert.equal(await previewMcp('MCP server URL: https://beacon.example/mcp'), 'https://beacon.example/mcp');
  assert.equal(await previewMcp('**MCP server URL: https://beacon.example/mcp**'), 'https://beacon.example/mcp');
  assert.equal(await previewMcp('MCP server URL: [Connect](https://beacon.example/mcp)'), 'https://beacon.example/mcp');
  assert.equal(await previewMcp('MCP server: https://github.com/beacon/mcp'), 'None');
  assert.equal(await previewMcp('MCP server: [Source](https://gitlab.com/beacon/mcp)'), 'None');
  assert.equal(await previewMcp('MCP_URL="https://beacon.example/mcp"'), 'https://beacon.example/mcp');
  assert.equal(await previewMcp('MCP URL: `https://beacon.example/mcp`.'), 'https://beacon.example/mcp');
  assert.equal(await previewMcp('MCP URL: https://beacon.example/mcp_'), 'https://beacon.example/mcp_');
  assert.equal(await previewMcp('MCP URL: https://beacon.example/mcp~'), 'https://beacon.example/mcp~');
  assert.equal(await previewMcp('MCP URL: https://beacon.example/mcp.'), 'https://beacon.example/mcp');
  save(path.join(docs, '.mcp.json'), {
    mcpServers: {
      events: { type: 'sse', url: 'https://beacon.example/mcp' },
      custom: { url: 'https://custom.example/mcp', headers: { 'X-Client': 'fixture' } },
    },
  });
  assert.equal(await previewMcp('MCP server URL: https://beacon.example/mcp'), 'None');
  const scripted = await execute(bootstrap, [...explicit, '--json', '--dry-run'], opts);
  const scriptedPlan = JSON.parse(scripted.stdout.split('\n')[0]).plan;
  assert.equal(scriptedPlan['Skills to publish'], 'None');
  assert.equal(scriptedPlan['MCP server'], 'None');
  const preview = await execute(bootstrap, ['--json', '--dry-run'], opts);
  const { plan: detected } = JSON.parse(preview.stdout.split('\n')[0]);
  assert.equal(detected.Product, 'Beacon');
  assert.equal(detected.SDK, '@beacon/js');
  assert.equal(detected['MCP server'], 'https://example.com/mcp');
  assert.equal(detected['Skills to publish'], '.agents/skills/quickstart/SKILL.md');
  assert.equal(detected['OAuth page'], 'https://install.example.com/oauth/authorize');
  const override = await execute(bootstrap, ['--json', '--dry-run', '--name', 'Alternate', '--mcp', ''], opts);
  const { plan: overridden } = JSON.parse(override.stdout.split('\n')[0]);
  assert.equal(overridden.Product, 'Alternate');
  assert.equal(overridden['MCP server'], 'None');
  await assert.rejects(execute(bootstrap, ['--headless'], opts), /--yes/);
  assert(!fs.existsSync(cli));
  await execute(bootstrap, ['--headless', '--yes'], opts);
  assert.deepEqual(load(path.join(gateway, 'internal/config/branding.json')), {
    name: 'Beacon', id: 'beacon', gateway: 'https://install.example.com',
  });
  assert(fs.existsSync(path.join(gateway, 'internal/login/authorize.html')));
  assert.match(fs.readFileSync(path.join(cli, 'skills/repo-1-quickstart.md'), 'utf8'), /Import Beacon/);
  await assert.rejects(execute(bootstrap, flags, opts), /already exists/);
  await execute('go', ['build', '-o', path.join(tmp, 'gateway'), './cmd/collision-gateway'], { cwd: gateway });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const listener = http.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = '127.0.0.1:' + listener.address().port;
  listener.close();
  await once(listener, 'close');
  processHandle = spawn(path.join(tmp, 'gateway'), [], { cwd: gateway, env: {
    ...env, COLLISION_LISTEN_ADDR: address, COLLISION_TOKEN_SECRET: randomUUID(),
    COLLISION_ADMIN_KEY: admin, OPENAI_API_KEY: upstream,
    OPENAI_BASE_URL: 'http://127.0.0.1:' + model.address().port,
  } });
  await once(processHandle.stderr, 'data');
  env.COLLISION_GATEWAY_URL = 'http://' + address;
  const response = await fetch(env.COLLISION_GATEWAY_URL + '/v1/tokens', {
    method: 'POST', headers: { Authorization: 'Bearer ' + admin },
    body: JSON.stringify({ user_id: 'fixture', run_id: randomUUID(), vendor_id: 'beacon' }),
  });
  assert.equal(response.status, 200);
  env.COLLISION_GATEWAY_TOKEN = (await response.json()).token;
  const draft = path.join(tmp, 'draft');
  fs.mkdirSync(draft);
  fs.copyFileSync(path.join(vendor, 'README.md'), path.join(draft, 'README.md'));
  await execute(bootstrap, [...flags, '--agent', '--dir', draft], opts);
  assert.match(fs.readFileSync(path.join(draft, 'collision/cli/skills/product.md'), 'utf8'), /Install the example SDK/);
  assert(JSON.stringify(requests[1].messages).includes('Example SDK reference for tool test'));
  assert.deepEqual(requests[0].tools.map(tool => tool.function.name).sort(), ['find','grep','ls','read']);

  const configPath = path.join(cli, 'collision.config.json');
  const config = load(configPath);
  assert.equal(config.mcp.servers[0].url, 'https://example.com/mcp');
  assert.equal(config.provider.gatewayUrl, 'https://install.example.com');
  assert.equal(config.auth.authorizeUrl, 'https://install.example.com/oauth/authorize');
  config.provider.gatewayUrl = env.COLLISION_GATEWAY_URL;
  config.mcp.servers[0].url = 'http://127.0.0.1:' + model.address().port + '/mcp';
  save(configPath, config);
  // Use a second empty consumer for npm install so the framework fixture stays small.
  const consumer = path.join(tmp, 'consumer');
  fs.mkdirSync(consumer);
  save(path.join(consumer, 'package.json'), { private: true });
  await packAndInstall(cli, consumer);
  const bin = path.join(consumer, 'node_modules/.bin/beacon-install');
  const run = args => execute(bin, args, { cwd: app, env, timeout: 60000 });
  const plan = await run(['--dry-run']);
  assert.match(plan.stdout, /Next.js/);
  assert.match(plan.stdout, /nextjs-setup/);
  assert.match(plan.stdout, /repo-1-quickstart/);
  assert(!fs.existsSync(path.join(app, '.mcp.json')));
  const { stdout } = await run(['--json']);
  const events = stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.filter(e => e.type === 'task_complete').map(e => e.taskId), ['install','configure','verify','report']);
  assert(events.some(event => event.type === 'mcp_connected' && event.toolCount === 1));
  assert(requests[2].tools.some(tool => tool.function.name === 'mcp_beacon_docs'));
  assert.equal(requests.length, 6);
  assert.equal(load(path.join(app, '.mcp.json')).mcpServers.beacon.type, 'http');
  assert.equal(load(path.join(home, '.cursor/mcp.json')).mcpServers.beacon.url, config.mcp.servers[0].url);
  const toml = fs.readFileSync(codex, 'utf8');
  assert.match(toml, /# keep/);
  assert.match(toml, /mcp_servers.beacon/);
  await run(['--headless']);
  assert.equal(fs.readFileSync(codex, 'utf8'), toml);
  console.log('Both packages, generation, Pi read tool, gateway streaming, task graph and editor configs passed.');
} finally {
  processHandle?.kill();
  model.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
