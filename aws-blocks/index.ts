/**
 * Backend — aws-blocks/index.ts
 *
 * Wheel of Fortune — AWS Blocks web app.
 *
 * The game rules live in the framework-agnostic engine (`../game/engine.ts`),
 * shared with the MCP Apps server. This file is the persistence + auth layer:
 * game state is stored in a DistributedTable (in-memory locally, DynamoDB on
 * deploy), keyed per player (userId) + game (gameId), with optimistic locking.
 *
 * See node_modules/@aws-blocks/blocks/README.md for the full block catalog.
 */
import { ApiNamespace, Scope, AuthBasic, DistributedTable } from '@aws-blocks/blocks';
import { z } from 'zod';
import {
  newGameState,
  toView,
  spin,
  guessConsonant,
  buyVowel,
  solve,
  type GameState,
} from '../game/engine.js';

const scope = new Scope('wheel-of-fortune');

// ─── Auth ────────────────────────────────────────────────────────────────────
const auth = new AuthBasic(scope, 'auth', {
  passwordPolicy: { minLength: 8 },
  crossDomain: process.env.BLOCKS_SANDBOX === 'true',
});
export const authApi = auth.createApi();

// ─── Data ────────────────────────────────────────────────────────────────────
// The persisted row = engine GameState + the persistence keys it doesn't manage.
const gameSchema = z.object({
  userId: z.string(),      // partition key — per-player isolation
  gameId: z.string(),      // sort key — unique within a player
  category: z.string(),
  phrase: z.string(),
  guessed: z.string(),
  bank: z.number(),
  pendingSpin: z.number(),
  spinsBankrupted: z.number(),
  status: z.enum(['playing', 'won']),
  version: z.number(),     // optimistic locking
  createdAt: z.number(),
  updatedAt: z.number(),
});
type GameRow = z.infer<typeof gameSchema>;

const games = new DistributedTable(scope, 'games', {
  schema: gameSchema,
  key: { partitionKey: 'userId', sortKey: 'gameId' },
});

/** Project the engine fields out of a stored row. */
const stateOf = (row: GameRow): GameState => ({
  category: row.category,
  phrase: row.phrase,
  guessed: row.guessed,
  bank: row.bank,
  pendingSpin: row.pendingSpin,
  spinsBankrupted: row.spinsBankrupted,
  status: row.status,
});

const gameView = (row: GameRow) => ({ gameId: row.gameId, ...toView(stateOf(row)) });

// ─── API (the game's tools) ──────────────────────────────────────────────────
export const api = new ApiNamespace(scope, 'api', (context) => ({

  async newGame() {
    const user = await auth.requireAuth(context);
    const now = Date.now();
    const row: GameRow = {
      userId: user.username,
      gameId: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      ...newGameState(),
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await games.put(row);
    return gameView(row);
  },

  async listGames() {
    const user = await auth.requireAuth(context);
    const all = await Array.fromAsync(
      games.query({ where: { userId: { equals: user.username } } }),
    );
    return all.sort((a, b) => b.createdAt - a.createdAt).map(gameView);
  },

  async getState(gameId: string) {
    const row = await load(context, gameId);
    return gameView(row);
  },

  async spinWheel(gameId: string) {
    const row = await load(context, gameId);
    const { segment, state } = spin(stateOf(row));
    const saved = await save(row, state);
    return { segment, game: gameView(saved) };
  },

  async guessConsonant(gameId: string, letter: string) {
    const row = await load(context, gameId);
    const { letter: c, occurrences, earned, state } = guessConsonant(stateOf(row), letter);
    const saved = await save(row, state);
    return { letter: c, occurrences, earned, game: gameView(saved) };
  },

  async buyVowel(gameId: string, letter: string) {
    const row = await load(context, gameId);
    const { letter: v, occurrences, cost, state } = buyVowel(stateOf(row), letter);
    const saved = await save(row, state);
    return { letter: v, occurrences, cost, game: gameView(saved) };
  },

  async solvePuzzle(gameId: string, attempt: string) {
    const row = await load(context, gameId);
    const { correct, solution, state } = solve(stateOf(row), attempt);
    const saved = await save(row, state);
    return { correct, solution, game: gameView(saved) };
  },
}));

// ─── Persistence helpers ──────────────────────────────────────────────────────
type Ctx = Parameters<typeof auth.requireAuth>[0];

async function load(context: Ctx, gameId: string): Promise<GameRow> {
  const user = await auth.requireAuth(context);
  const row = await games.get({ userId: user.username, gameId });
  if (!row) throw new Error('Game not found');
  return row;
}

/** Write the new engine state back onto the row, bumping the version. */
async function save(row: GameRow, state: GameState): Promise<GameRow> {
  const next: GameRow = { ...row, ...state, version: row.version + 1, updatedAt: Date.now() };
  await games.put(next, { ifFieldEquals: { version: row.version } });
  return next;
}
