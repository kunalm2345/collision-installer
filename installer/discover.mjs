import fs from 'node:fs';
import path from 'node:path';
import { Lexer } from 'marked';
import { parse } from 'smol-toml';
import { parse as parseJson } from 'jsonc-parser';

// Only inspect bounded, regular files at known locations inside the selected repo.
function entry(root, relative) {
  let file = root;
  for (const part of relative.split('/')) {
    if (!part || part === '.' || part === '..' || /[\x00-\x1f\x7f\\]/.test(part)) return;
    file = path.join(file, part);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return;
    if (!stat.isDirectory() && file !== path.join(root, relative)) return;
  }
  return file;
}

function read(root, relative) {
  const file = entry(root, relative);
  if (!file) return '';
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 512 * 1024 || stat.nlink !== 1) return '';
  return fs.readFileSync(file, 'utf8');
}

function files(root, relative) {
  const dir = entry(root, relative);
  if (!dir || !fs.statSync(dir).isDirectory()) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
}

function manifest(root, file) {
  const source = read(root, file);
  if (!source) return {};
  try {
    const data = file.endsWith('.toml') ? parse(source) : parseJson(source, [], { allowTrailingComma: true });
    return data ?? {};
  } catch {
    return {};
  }
}

function https(value) {
  if (typeof value !== 'string' || /[\s\x00-\x1f\x7f{}$]/.test(value) || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url;
}

function supportsPublicHttp(server) {
  for (const transport of [server.type, server.transport]) {
    if (transport === undefined) continue;
    if (typeof transport !== 'string' || !/^(?:http|streamable[-_]?http)$/i.test(transport)) return false;
  }
  if (server.command || server.enabled === false || server.disabled === true) return false;
  if (server.auth && server.auth !== 'none') return false;
  if (server.oauth || server.bearer_token_env_var || server.bearerTokenEnvVar) return false;
  const headers = [server.headers, server.http_headers, server.env_http_headers, server.httpHeaders];
  return headers.every(value => !value || Object.keys(value).length === 0);
}

function declarationText(tokens) {
  return tokens.map(token => {
    if (token.type === 'link') return '<' + token.href + '>';
    // A code span ends before any following prose or punctuation.
    if (token.type === 'codespan' && https(token.text)) return '<' + token.text + '>';
    if (token.type === 'strong' || token.type === 'em') return declarationText(token.tokens);
    return token.text ?? token.raw;
  }).join('');
}

function isRepositoryPage(url) {
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'gitlab.com' && url.pathname.startsWith('/api/')) return false;
  return ['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'npmjs.com', 'pypi.org'].includes(host)
    || url.pathname.endsWith('.git');
}

function declaredEndpoint(line) {
  if (line.length > 4096 || !/mcp/i.test(line)) return;
  // GFM shortens bare autolinks ending in valid path characters such as _ or ~.
  const text = declarationText(Lexer.lexInline(line.trim(), { gfm: false }));
  const label = /^(?:[-*+]\s+)?mcp[ _-]+(?:server(?:[ _-]+(?:url|endpoint))?|url|endpoint)\s*[:=]\s*/i;
  const match = text.match(label);
  if (!match) return;
  const value = text.slice(match[0].length);
  const wrapped = value.match(/^<([^>]+)>/) ?? value.match(/^"([^"]+)"/) ?? value.match(/^'([^']+)'/);
  if (wrapped) return https(wrapped[1]);
  const bare = value.split(/\s/, 1)[0].replace(/[.,;:!]+$/, '');
  return https(bare);
}

function discoverMcp(root, docs, product) {
  const candidates = new Map();
  const unsupported = new Set();
  for (const file of ['.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json', '.codex/config.toml', 'mcp.json']) {
    const config = manifest(root, file);
    const servers = config.mcpServers ?? config.servers ?? config.mcp_servers ?? {};
    for (const [key, server] of Object.entries(servers)) {
      const url = https(server?.url);
      if (!url) continue;
      if (supportsPublicHttp(server)) candidates.set(url.href, key);
      else unsupported.add(url.href);
    }
  }
  // Only accept explicit endpoint declarations. A link ending in /mcp can be a guide.
  for (const line of docs.split(/\r?\n/)) {
    const url = declaredEndpoint(line);
    if (!url || isRepositoryPage(url) || /^(?:docs?|developer|help)\./i.test(url.hostname)) continue;
    if (/\/(?:docs?|guides?|reference|sse)(?:\/|$)/i.test(url.pathname)) continue;
    if (!candidates.has(url.href)) candidates.set(url.href, url.hostname);
  }
  // A documented URL alone cannot restore transport or authentication settings.
  for (const url of unsupported) candidates.delete(url);
  const slug = product.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (candidates.size === 1) return candidates.keys().next().value;
  const matches = [...candidates].filter(([url, key]) =>
    slug && (key.toLowerCase().replace(/[^a-z0-9]/g, '') === slug || new URL(url).hostname.split('.').includes(slug))
  );
  return matches.length === 1 ? matches[0][0] : '';
}

function discoverSkills(root) {
  const skills = [];
  for (const dir of ['skills', '.collision/skills', '.github/skills', '.agents/skills', '.claude/skills', '.cursor/skills', '.codex/skills', '.pi/skills']) {
    for (const file of files(root, dir)) {
      const relative = dir + '/' + file.name;
      const source = file.isDirectory() ? relative + '/SKILL.md' : relative;
      if (!source.endsWith('.md')) continue;
      const text = read(root, source);
      if (!text.trim()) continue;
      const stem = file.name.replace(/\.md$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      const id = 'repo-' + (skills.length + 1) + '-' + stem.slice(0, 70);
      // Keep the source snapshot shown during review. Only the Markdown itself is published.
      const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
      const header = text.slice(0, text.length - body.length);
      const description = header.match(/^description:\s*(.+)$/m)?.[1] ?? stem;
      const match = header.match(/^(?:framework|variant|ecosystem):[ \t]*.+$/gm) ?? [];
      const content = ['---', 'id: ' + id, 'description: ' + description, ...match, '---', body].join('\n');
      skills.push({ source, id, content });
    }
  }
  return skills;
}

export function discover(root) {
  const pkg = manifest(root, 'package.json');
  const python = manifest(root, 'pyproject.toml');
  const py = python.project ?? python.tool?.poetry;
  const rust = manifest(root, 'Cargo.toml').package;
  const docs = read(root, 'README.md') || read(root, 'readme.md');
  const heading = docs.match(/^#\s+([^\r\n]+)/m)?.[1].trim().replace(/\s+(?:(?:javascript|python|node\.?js|typescript|js)\s+)?sdk$/i, '');
  const sdk = [pkg.name, py?.name, rust?.name].find(name => typeof name === 'string' && /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/i.test(name));
  const moduleName = read(root, 'go.mod').match(/^module\s+([^\s]+)/m)?.[1].replace(/\/v\d+$/, '').split('/').pop();
  const packageName = sdk?.replace(/^@([^/]+)\/(?:sdk|js|node|client|sdk-js)$/i, '$1').split('/').pop();
  const name = [pkg.productName, pkg.displayName, heading, packageName, moduleName, path.basename(root)]
    .find(value => typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,79}$/u.test(value)) || '';
  const site = https(pkg.homepage ?? py?.urls?.Homepage ?? rust?.homepage);
  const host = site?.hostname.replace(/^(?:www|docs)\./, '');
  const gateway = host && !['github.com', 'gitlab.com', 'npmjs.com', 'pypi.org'].includes(host)
    ? 'https://install.' + host : '';
  const mcpDocs = [docs, read(root, 'docs/mcp.md'), read(root, 'docs/mcp.mdx')].join('\n');
  return {
    name, sdk: sdk || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    gateway, mcp: discoverMcp(root, mcpDocs, name), skills: discoverSkills(root),
  };
}
