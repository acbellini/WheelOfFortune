# 🎡 Wheel of Fortune

A single-player Wheel of Fortune word game, delivered two ways from **one shared
game engine**:

1. **MCP app** — an [MCP Apps](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/)
   server whose interactive board renders **right inside an AI chatbot**
   (Claude, ChatGPT, Goose, VS Code…). Ask the chatbot to play, and a real,
   clickable wheel appears in the conversation.
2. **Web app** — a full-stack app on **AWS Blocks** (the open-source TypeScript
   backend framework), runnable locally with no AWS account and deployable to
   AWS unchanged.

The rules live in exactly one place — `game/engine.ts` — so both surfaces stay
in lockstep.

## Play it in a chatbot (the MCP app)

```bash
npm install
npm run mcp:build          # bundle the interactive board into one HTML file
npm run mcp:test           # drive the server over stdio end-to-end
```

Then register the server with your MCP client. **Claude Desktop** (Settings →
Developer → Edit Config) — see `mcp/claude_desktop_config.example.json`:

```json
{
  "mcpServers": {
    "wheel-of-fortune": {
      "command": "npx",
      "args": ["tsx", "mcp/server.ts"],
      "cwd": "/ABSOLUTE/PATH/to/WheelOfFortune"
    }
  }
}
```

Restart the client and say **“play wheel of fortune.”** The host calls the
`play_wheel_of_fortune` tool, renders the board in a sandboxed iframe, and every
spin / guess / vowel / solve runs as a tool call — no separate window.

This repo's own `.mcp.json` already registers the server for Claude Code.

### How the MCP app works

- **`play_wheel_of_fortune`** is the entry tool. Its `_meta.ui.resourceUri`
  points at the `ui://wheel-of-fortune/board.html` resource, so the host renders
  the board when it's called.
- The board (`mcp/ui/`, bundled to one self-contained HTML) uses the
  `@modelcontextprotocol/ext-apps` `App` class. It receives the initial game
  view via `ontoolresult`, then calls the action tools with `callServerTool`.
- **Action tools:** `wof_spin`, `wof_guess_consonant`, `wof_buy_vowel`,
  `wof_solve`, `wof_state` — each returns the updated game view in
  `structuredContent`, which the board re-renders. They're callable by the model
  too, so the assistant can play alongside you.

| Path | Purpose |
|------|---------|
| `game/engine.ts` | **Shared** pure game rules (no framework deps) |
| `mcp/server.ts` | MCP Apps stdio server — tools + the `ui://` board resource |
| `mcp/ui/` | The interactive board (bundled to `mcp/dist/index.html`) |
| `mcp/test/smoke.test.ts` | stdio client test: tools, resource, full playthrough |
| `mcp/claude_desktop_config.example.json` | Drop-in client config |

## Play it in the browser (the AWS Blocks web app)

```bash
npm run dev          # local dev server (mock storage, no AWS account needed)
```

Open http://localhost:3000, sign up, and play.

```bash
npm run test:e2e     # play a full game through the API
npm run typecheck    # TypeScript type checking
```

| Path | Purpose |
|------|---------|
| `aws-blocks/index.ts` | Persistence + auth layer over the shared engine (`DistributedTable`) |
| `src/index.ts` | Frontend board and controls (lit-html) |
| `test/e2e.test.ts` | End-to-end tests, including a full playthrough |

The web app stores state in a `DistributedTable` (in-memory locally, Amazon
DynamoDB when deployed), per player via `AuthBasic`, with optimistic locking. The
MCP server keeps state in memory keyed by `gameId` (fine for a per-session stdio
server).

## How to play

1. **Spin** the wheel. You land a cash value, `BANKRUPT` (wipes your round bank),
   or `LOSE A TURN`.
2. On a cash spin, **guess a consonant**. Each occurrence pays
   `spin value × count` into your bank.
3. **Buy a vowel** for $250 out of your bank at any time.
4. **Solve the puzzle** to win the round.

The unsolved phrase never leaves the server — clients only ever see the masked
board.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run mcp:build` | Bundle the MCP board into `mcp/dist/index.html` |
| `npm run mcp` | Build the board, then run the MCP server (stdio) |
| `npm run mcp:test` | stdio smoke test of the MCP server |
| `npm run dev` | AWS Blocks web app, local mock storage |
| `npm run test:e2e` | End-to-end game tests |
| `npm run typecheck` | TypeScript type checking |
| `npm run sandbox` / `deploy` | Deploy the web app backend to AWS (needs creds) |

## AWS Agent Toolkit ("agentic toolkit")

This repo is also wired for the [Agent Toolkit for AWS](https://aws.amazon.com/products/developer-tools/agent-toolkit-for-aws/):

- **`.mcp.json`** registers the managed AWS MCP server
  (`uvx mcp-proxy-for-aws@1.6.3 …`) alongside the game server. Docs/search work
  unauthenticated; executing AWS API calls needs AWS IAM credentials.
- **Plugins** (from the `aws/agent-toolkit-for-aws` marketplace) bundle the AWS
  MCP server plus skills — including a dedicated `aws-blocks` skill:

  ```bash
  claude plugin marketplace add aws/agent-toolkit-for-aws
  claude plugin install aws-core@agent-toolkit-for-aws
  claude plugin install aws-agents@agent-toolkit-for-aws
  ```

## Deploying the web app to AWS (optional)

AWS Blocks runs entirely locally without an AWS account. To deploy, add AWS
credentials and bootstrap CDK, then `npm run sandbox` (backend to AWS, frontend
local) or `npm run deploy` (full production). `npm run sandbox:destroy` tears it
down.

> This environment has no AWS credentials configured yet, so deploy steps will
> fail until they're added.
