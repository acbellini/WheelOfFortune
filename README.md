# 🎡 Wheel of Fortune

A single-player Wheel of Fortune word game, built on **AWS Blocks** (the
open-source TypeScript backend framework, public preview). Spin the wheel, guess
consonants to bank cash, buy vowels for $250, and solve the puzzle. Game state
persists in a distributed table — in-memory locally, Amazon DynamoDB when
deployed — with zero code changes between the two.

## Getting started

```bash
npm install
npm run dev          # local dev server (mock storage, no AWS account needed)
```

Open http://localhost:3000, sign up, and play.

```bash
npm run test:e2e     # play a full game through the API
npm run typecheck    # TypeScript type checking
```

## How to play

1. **Spin** the wheel. You land a cash value, `BANKRUPT` (wipes your round bank),
   or `LOSE A TURN`.
2. On a cash spin, **guess a consonant**. Each occurrence pays
   `spin value × count` into your bank.
3. **Buy a vowel** for $250 out of your bank at any time.
4. **Solve the puzzle** to win the round and bank your winnings.

## Project structure

| Path | Purpose |
|------|---------|
| `aws-blocks/index.ts` | Backend: auth, game state (`DistributedTable`), and the game API |
| `src/index.ts` | Frontend: the game board and controls (lit-html) |
| `test/e2e.test.ts` | End-to-end tests, including a full playthrough |
| `index.html` | HTML shell + styles |
| `.mcp.json` | AWS MCP server (Agent Toolkit for AWS) for coding agents |

## The game API

The methods on `api` in `aws-blocks/index.ts` are the game's tools. They're
imported directly by the frontend (fully typed, no client codegen) and can be
exposed to an AWS Blocks `Agent` block or an MCP server so an AI agent can play:

| Method | Description |
|--------|-------------|
| `newGame()` | Start a new random puzzle |
| `spinWheel(gameId)` | Spin; returns the segment (cash / bankrupt / lose-a-turn) |
| `guessConsonant(gameId, letter)` | Spend a live cash spin on a consonant |
| `buyVowel(gameId, letter)` | Buy a vowel for $250 |
| `solvePuzzle(gameId, attempt)` | Attempt the full solution |
| `getState(gameId)` / `listGames()` | Read current game state |

The unsolved phrase never leaves the server — only the masked board is sent to
the client.

## Blocks used

- **AuthBasic** — sign up / sign in with JWT sessions, for per-player isolation
- **DistributedTable** — game state stored in DynamoDB (Zod schema), with
  optimistic locking (`version` + `ifFieldEquals`) so concurrent updates can't
  clobber each other

## AWS Agent Toolkit ("agentic toolkit")

This repo is wired for the [Agent Toolkit for AWS](https://aws.amazon.com/products/developer-tools/agent-toolkit-for-aws/),
which gives AI coding agents secure access to AWS, current docs, and curated
skills:

- **`.mcp.json`** registers the managed AWS MCP server
  (`uvx mcp-proxy-for-aws@1.6.3 …`) as a project-scoped MCP server named `aws`.
  Documentation/search tools work unauthenticated; executing AWS API calls
  requires AWS IAM credentials.
- **Plugins** (installed into Claude Code from the `aws/agent-toolkit-for-aws`
  marketplace) bundle the AWS MCP server plus skills — including a dedicated
  `aws-blocks` skill:

  ```bash
  claude plugin marketplace add aws/agent-toolkit-for-aws
  claude plugin install aws-core@agent-toolkit-for-aws
  claude plugin install aws-agents@agent-toolkit-for-aws
  ```

  Plugin users already get the AWS MCP server (registered as `aws-mcp`), so
  `.mcp.json` is redundant for them and can be removed to avoid a duplicate
  registration — it's kept here so the repo is self-contained for collaborators
  who haven't installed the plugin.

## Deploying to AWS (optional)

AWS Blocks runs entirely locally without an AWS account. To deploy, add AWS
credentials and bootstrap CDK, then:

| Command | Description |
|---------|-------------|
| `npm run sandbox` | Deploy backend to AWS, serve frontend locally |
| `npm run deploy` | Full production deploy |
| `npm run sandbox:destroy` | Tear down sandbox resources |

> This environment has no AWS credentials configured yet, so deploy steps will
> fail until they're added.

## For agents

- AWS Blocks guidance: `AGENTS.md` and `node_modules/@aws-blocks/blocks/README.md`.
- Use Building Blocks for all persistence — never local files or in-memory arrays.
- The JSON-RPC transport is auto-generated and intentionally invisible; call the
  typed API directly and test through `npm run test:e2e` rather than curling.
