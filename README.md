# Collision Installer

A [Collision](https://github.com/kunalm2345/collision) agent that sets up branded install agents, OAuth and the Go LLM gateway.

Run it inside a devtool company's repository. The wizard reads package metadata, README and MCP docs, and project MCP configs. It suggests a product name, SDK, public MCP endpoint and a gateway origin based on the project homepage. It lists Markdown skills from skills/ and common agent directories, including nested SKILL.md files. Review the selection before publishing. The CLI includes the selected Markdown only.

Use ↑/↓ to move, Space to toggle skills or MCP, and E to edit a field. Enter saves an edit or creates the installer from the list. Esc backs out of an edit or cancels setup. Supply the public HTTPS origin if the project has no homepage. It creates a new `collision/` directory and stops if the directory already exists.

## Try it from source

Use Node 22.19+ and pnpm 10.34.5. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
npm install --prefix dist
node dist/bootstrap.mjs --dir /path/to/sdk
```

Preview detected settings and the task graph with `--dry-run`. Use `--headless --yes` to accept the detected settings and publishable skill selection. Explicit flags override discovery. For a scripted setup with only the specified MCP endpoint and built-in skills, run

```sh
node dist/bootstrap.mjs --headless --dir /path/to/sdk \
  --name Beacon --sdk @beacon/js \
  --gateway https://install.example.com --mcp https://example.com/mcp
```

The default path uses local tasks. Add `--agent` to have Pi read the SDK repository and draft the product skill using read, find, grep and ls. Supply OPENAI_API_KEY or both COLLISION_GATEWAY_URL and COLLISION_GATEWAY_TOKEN for that step. Review the draft before publishing. Use `--json` to stream events.

## What the company ships

- **collision/cli** is an independent npm package. Edit collision.config.json and the Markdown skills to set branding, models, install instructions, task dependencies and MCP servers. The npm package and binary names live in package.json.
- **collision/gateway** is a Go service with a Dockerfile. Host it on the company's domain, connect a web client to its OIDC provider and supply the model API key. The service includes the approval page, callback and PKCE token endpoint. See the generated README for deployment steps.
- **The end user** runs the company's package in a project. It shows the detected framework, matching skills, tasks and MCP editor targets before sign-in. Space toggles tasks and editors. Selecting a task includes its prerequisites. Enter starts the installation through the proxy. By default the tasks install, configure, verify and summarize. The configured MCP server is registered for Claude Code and detected Cursor, Codex and VS Code installations.

## Test and package

```sh
pnpm typecheck
pnpm test
(cd gateway && go test -race ./...)
node installer/smoke.mjs
npm pack ./dist
```

Build first. The smoke test needs Go 1.24+ and npm registry access. It installs both tarballs in temporary projects, compiles the generated gateway, and exercises Pi against a local streaming model fixture. The Go login test uses a local OIDC issuer with signed ID tokens.

To distribute the bootstrapper, choose the package and binary names in installer/build.mjs before building. The generated CLI bundles the local Collision runtime, so neither package depends on unpublished workspaces.

MIT
