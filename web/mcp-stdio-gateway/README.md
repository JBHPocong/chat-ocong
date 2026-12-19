# Chat Ocong — Self-Hosted Node.js MCP stdio Gateway

Cloudflare Workers and serverless runtimes cannot spawn persistent local `stdio` subprocesses.  
This optional, zero-dependency Node.js gateway bridges **pre-configured, allowlisted** local MCP `stdio` servers to an authenticated **Streamable HTTP** endpoint that Chat Ocong can connect to using transport **`stdio_gateway`**.

## 1. Security Model

- **No arbitrary command execution**: HTTP callers can never pass a command or arguments. They may only reference a named server ID declared in `servers.json` via the `X-MCP-Target` header.
- **Bearer token authentication**: `MCP_GATEWAY_TOKEN` (minimum 16 random characters) is required and verified using constant-time comparison.
- **Executable allowlist & `shell: false`**: Only `npx`, `node`, `uvx`, `uv`, `python`, `python3`, and `docker` are allowed.
- **Isolated environment**: Child processes receive only `PATH`, `HOME`, `LANG`, and the per-target `env` map in `servers.json` (never host secrets or `MCP_GATEWAY_TOKEN`).
- **HTTPS required remotely**: Put this gateway behind HTTPS (e.g., Caddy, Nginx, or Cloudflare Tunnel) before connecting from a remote Chat Ocong deployment. Binds to `127.0.0.1` by default.

## 2. Create `servers.json`

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/allowed/dir"],
      "env": {}
    }
  }
}
```

## 3. Run the Gateway

```bash
export MCP_GATEWAY_TOKEN="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
export MCP_GATEWAY_SERVERS_FILE="./servers.json"
node web/mcp-stdio-gateway/server.mjs
```

Optional environment variables:
- `HOST` (default `127.0.0.1`)
- `PORT` (default `8787`)

## 4. Connect from Chat Ocong

1. Open **MCP** -> **+ Tambah MCP Server**.
2. Choose Transport: **stdio Gateway (Streamable HTTP via Node.js Gateway)**.
3. **Endpoint URL**: `https://your-gateway.example.com/mcp` (or `http://127.0.0.1:8787/mcp` only when running Chat Ocong locally with `ALLOW_LOCAL_MCP_HTTP=true`).
4. **Target Server**: `filesystem` (the key from `servers.json`).
5. **Authentication**: `Bearer Token` -> paste your `MCP_GATEWAY_TOKEN`.
6. Save and click **Connect** / **Uji Koneksi**.
