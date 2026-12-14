# Collision Installer · internal testing only

Use this repo to test the standalone CLI, Pi, Go gateway and browser sign-in with disposable projects. For a customer integration, use the [Collision authoring skill](https://github.com/kunalm2345/collision) in the product repository.

## Install from source

Use Node.js 22.19 or newer, pnpm 10.34.5 and npm. The gateway and full smoke test also need Go 1.24 or newer. Start in the checkout containing `installer/bootstrap.mjs`. While [PR #1](https://github.com/kunalm2345/collision-installer/pull/1) is open, get it with `gh pr checkout 1` in the cloned repo.

```sh
pnpm install --frozen-lockfile
pnpm build
npm install --prefix dist --no-audit --no-fund
```

Each build recreates `dist/`. Repeat the npm install after rebuilding. Run the built entry point so it can find the bundled runtime and dependencies.

## Exercise the wizard locally

Use two throwaway directories. The first represents the product repo. The second represents a customer app. This example uses a placeholder domain and needs no provider account.

```sh
fixture=$(mktemp -d)
mkdir -p "$fixture/sdk/skills" "$fixture/app"
echo '{"name":"@beacon/js","productName":"Beacon","homepage":"https://beacon.example"}' > "$fixture/sdk/package.json"
echo '# Example SDK setup' > "$fixture/sdk/skills/setup.md"
echo '{"name":"example-app","private":true}' > "$fixture/app/package.json"
node dist/bootstrap.mjs --dir "$fixture/sdk" --dry-run
node dist/bootstrap.mjs --dir "$fixture/sdk"
```

Check the SDK package, gateway origin and included files. Use ↑/↓ to move, E to edit, Space to toggle MCP or skills, Enter to save or generate, and Esc to go back or cancel. The wizard refuses to overwrite an existing `collision/` directory. Use a fresh fixture to repeat it.

For a scripted run, replace the second command with the following. Supply `--mcp https://your-host.example/mcp` only for a public HTTP server you intend to test.

```sh
node dist/bootstrap.mjs --headless --dir "$fixture/sdk" \
  --name Beacon --sdk @beacon/js --gateway https://install.beacon.example
```

Explicit headless settings omit discovered extras by default. `--yes` accepts discovered values including repository skills and MCP. Review them with `--dry-run --json` first. The optional `--agent` step drafts instructions from the SDK repo using Pi. It requires `OPENAI_API_KEY` or both `COLLISION_GATEWAY_URL` and `COLLISION_GATEWAY_TOKEN`.

## Configure and preview the generated CLI

```sh
output="$fixture/sdk/collision"
npm install --prefix "$output/cli" --no-audit --no-fund
node "$output/cli/install.mjs" --dir "$fixture/app" --dry-run
```

Inspect `cli/skills/product.md` and the copied skills. In `cli/collision.config.json`, check the SDK instructions, provider model, gateway URL, OAuth URLs and MCP servers. The configured gateway URL takes precedence over the environment fallback. A dry run shows the detected framework, matching skills and task order. The placeholder SDK and domain are for previews only.

## Test with local providers

Run these from the installer checkout after building. The smoke test uses temporary project and editor directories, installs both packages from local archives, and runs Pi through a compiled Go gateway with simulated model and MCP responses. It needs npm registry access. The Go tests use a local OIDC issuer for browser login logic.

```sh
pnpm typecheck
pnpm test
(cd gateway && go test -race ./...)
node installer/smoke.mjs
```

## Optional staging sign-in

1. Generate a fresh fixture using a real test SDK and the staging gateway’s HTTPS origin. Register a confidential web app with your OIDC provider. Enable authorization code flow with S256, the `openid` and `email` scopes, and verified email. Register `<origin>/oauth/callback`.
2. Configure the generated gateway process using `gateway/.env.example` as a reference. Supply `COLLISION_OIDC_ISSUER`, `COLLISION_OIDC_CLIENT_ID`, `COLLISION_OIDC_CLIENT_SECRET`, a random `COLLISION_TOKEN_SECRET` of at least 32 bytes and `OPENAI_API_KEY` through the staging secret manager. Match the public origin, vendor ID and allowed model to the CLI. The CLI client ID is the vendor ID plus `-cli`.
3. Run one gateway replica on port 8787 behind HTTPS. Forward `/oauth/*` and `/v1/*`, preserve cookies and query strings, and disable streaming response buffering. Follow the generated gateway instructions in `collision/README.md` for proxy settings. Check `/healthz`.
4. Run `node "$output/cli/install.mjs" --dir "$fixture/app" --no-mcp-install` with the new fixture paths. Review the selected tasks and sign in with a staging account. Use a disposable user profile for editor registration tests because Cursor and Codex can write user-level settings.

Keep generated artifacts and npm tarballs local. The separate [Collision repo](https://github.com/kunalm2345/collision) is the starting point for authoring customer skills.
