# Ship your install agent

## Try the CLI

From cli/ run `npm install`, then `node install.mjs --dir /path/to/example --dry-run`. This shows detection, matching skills and task order offline. Review skills/product.md, especially any Pi draft. Edit collision.config.json to set your docs URL, model, MCP servers, tasks and skills. Give package.json a unique npm name and bin.

## Connect your app

1. Register a confidential web client with your app's OpenID Connect provider. Enable authorization code flow, S256 and the openid and email scopes. Require a verified email. Limit access to the users who should be able to use your installer in your identity provider.
2. Register the exact redirect URL `<COLLISION_PUBLIC_URL>/oauth/callback`. The CLI opens your branded approval page at /oauth/authorize. It uses your existing login and returns a short-lived run token through PKCE. Customize gateway/internal/login/authorize.html to match your app.
3. Set the variables listed in gateway/.env.example in your deployment's secret manager. Use the provider's issuer URL and web client credentials. Generate a random signing secret of at least 32 bytes. Keep the upstream API key server-side. Keep the public origin and vendor ID in sync with cli/collision.config.json. The CLI client ID is the vendor ID plus `-cli`.
4. From gateway/ run `docker build -t installer-gateway .`. Deploy one replica behind HTTPS on port 8787. Route /oauth/* and /v1/* to it on your configured origin, preserving query strings and cookies. Set COLLISION_TRUSTED_PROXY_CIDR to the immediate reverse proxy address range (for example 10.0.0.5/32). Configure that proxy to overwrite X-Real-IP with the client IP so sign-in and model quotas apply per client. Disable response buffering for streaming. Check /healthz. Login state, single-use codes and turn budgets live in memory.
5. The default model uses OPENAI_API_KEY. For Anthropic or OpenRouter use ANTHROPIC_API_KEY or OPENROUTER_API_KEY and the matching `anthropic/` or `openrouter/` model prefix. Set COLLISION_ALLOWED_MODELS to the model IDs without the first provider prefix.

## Test and publish

Run `node install.mjs --dir /path/to/example` in a terminal and sign in. For CI supply a short-lived COLLISION_GATEWAY_TOKEN and use --headless or --json. To mint tokens from your own backend, set COLLISION_ADMIN_KEY on the gateway and POST JSON with run_id, user_id, email and vendor_id to /v1/tokens using the admin bearer key.

An optional public MCP endpoint connects during installs. After success the CLI registers it for Claude Code in the target project and for Cursor, Codex and VS Code when their config directories exist. Pass --no-mcp-install to skip registration. Use each editor's own sign-in for private MCP servers.

Run `npm pack --dry-run` in cli/ to review the files and `npm publish --access public` when ready. Users can then run `npx <your-package>` from their project.
