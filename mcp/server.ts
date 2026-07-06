/**
 * Wheel of Fortune — MCP Apps server (stdio).
 *
 * Exposes the game as MCP tools and ships an interactive HTML board that
 * renders *inside* an AI chatbot (MCP Apps / SEP-1865). The host renders the
 * `ui://` resource in a sandboxed iframe when `play_wheel_of_fortune` is
 * called; the board then drives the game by calling the `wof_*` tools back
 * through the host via `callServerTool`.
 *
 * Game rules come from the shared engine (`../game/engine.ts`) — the same code
 * the AWS Blocks web app uses. State is kept in memory, keyed by gameId, which
 * is fine for a per-session stdio server.
 *
 * Run:  npm run mcp        (builds the UI, then launches this over stdio)
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  newGameState,
  toView,
  spin,
  guessConsonant,
  buyVowel,
  solve,
  type GameState,
  type Segment,
} from '../game/engine.js';

const UI_URI = 'ui://wheel-of-fortune/board.html';
const BUNDLE = join(dirname(fileURLToPath(import.meta.url)), 'dist', 'index.html');
let HTML: string;
try {
  HTML = readFileSync(BUNDLE, 'utf-8');
} catch {
  throw new Error(
    `MCP Apps board bundle not found at ${BUNDLE}. Build it first with: npm run mcp:build`,
  );
}

// ─── In-memory game store ──────────────────────────────────────────────────────
const games = new Map<string, GameState>();
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function requireGame(gameId: string): GameState {
  const g = games.get(gameId);
  if (!g) throw new Error('Game not found — start one with play_wheel_of_fortune.');
  return g;
}

/** Store the new state and build a uniform tool result (text for the model,
 *  structuredContent for the UI to render). */
function respond(gameId: string, state: GameState, message: string, extra: Record<string, unknown> = {}) {
  games.set(gameId, state);
  const view = { gameId, ...toView(state), message, ...extra };
  const text =
    `Category: ${view.category}\n` +
    `Board:    ${view.board}\n` +
    `Bank:     $${view.bank}` +
    (view.pendingSpin ? `   (spin worth $${view.pendingSpin} — needs a consonant)` : '') +
    (message ? `\n${message}` : '') +
    (view.solved ? `\n🎉 Solved!` : '');
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: view,
  };
}

const spinMessage = (seg: Segment) =>
  seg.type === 'bankrupt'
    ? '💥 BANKRUPT! Your round bank is wiped.'
    : seg.type === 'lose_turn'
      ? '😬 Lose a turn. Spin again.'
      : `You spun ${seg.label}. Now guess a consonant.`;

// ─── Server ────────────────────────────────────────────────────────────────────
const server = new McpServer({ name: 'wheel-of-fortune', version: '1.0.0' });

// The interactive board, served as the app's UI resource.
registerAppResource(
  server,
  'Wheel of Fortune Board',
  UI_URI,
  {},
  async () => ({ contents: [{ uri: UI_URI, mimeType: RESOURCE_MIME_TYPE, text: HTML }] }),
);

// Entry tool — renders the interactive board.
registerAppTool(
  server,
  'play_wheel_of_fortune',
  {
    title: 'Play Wheel of Fortune',
    description:
      'Start a new Wheel of Fortune puzzle and open the interactive game board in the chat. ' +
      'The player spins, guesses consonants, buys vowels, and solves — all from the board.',
    inputSchema: {},
    _meta: { ui: { resourceUri: UI_URI } },
  },
  async () => {
    const gameId = newId();
    const state = newGameState();
    return respond(gameId, state, `New puzzle! Category: ${state.category}. Spin the wheel to begin.`);
  },
);

// Action tools — called by the board (or the model) to advance a game.
server.registerTool(
  'wof_spin',
  {
    title: 'Spin the wheel',
    description: 'Spin the wheel for the given game. Returns the segment (cash / bankrupt / lose-a-turn).',
    inputSchema: { gameId: z.string() },
  },
  async ({ gameId }) => {
    const { segment, state } = spin(requireGame(gameId));
    return respond(gameId, state, spinMessage(segment), { segment });
  },
);

server.registerTool(
  'wof_guess_consonant',
  {
    title: 'Guess a consonant',
    description: 'Guess a consonant after a cash spin. Pays spin-value × occurrences into the bank.',
    inputSchema: { gameId: z.string(), letter: z.string() },
  },
  async ({ gameId, letter }) => {
    const res = guessConsonant(requireGame(gameId), letter);
    const msg = res.occurrences
      ? `✅ ${res.occurrences} × "${res.letter}" — you earned $${res.earned}.`
      : `❌ No "${res.letter}". Spin again.`;
    return respond(gameId, res.state, msg, { earned: res.earned, occurrences: res.occurrences });
  },
);

server.registerTool(
  'wof_buy_vowel',
  {
    title: 'Buy a vowel',
    description: 'Buy a vowel (A, E, I, O, U) for $250 from the bank.',
    inputSchema: { gameId: z.string(), letter: z.string() },
  },
  async ({ gameId, letter }) => {
    const res = buyVowel(requireGame(gameId), letter);
    const msg = res.occurrences
      ? `Bought "${res.letter}" (${res.occurrences} on the board) for $${res.cost}.`
      : `No "${res.letter}". That cost you $${res.cost}.`;
    return respond(gameId, res.state, msg, { cost: res.cost, occurrences: res.occurrences });
  },
);

server.registerTool(
  'wof_solve',
  {
    title: 'Solve the puzzle',
    description: 'Attempt the full solution. A correct guess reveals the phrase and wins the round.',
    inputSchema: { gameId: z.string(), attempt: z.string() },
  },
  async ({ gameId, attempt }) => {
    const res = solve(requireGame(gameId), attempt);
    const msg = res.correct
      ? `🎉 Correct! "${res.solution}"`
      : '❌ Not quite. Keep guessing.';
    return respond(gameId, res.state, msg, { correct: res.correct, solution: res.solution });
  },
);

server.registerTool(
  'wof_state',
  {
    title: 'Get game state',
    description: 'Return the current board and bank for a game.',
    inputSchema: { gameId: z.string() },
  },
  async ({ gameId }) => respond(gameId, requireGame(gameId), ''),
);

await server.connect(new StdioServerTransport());
