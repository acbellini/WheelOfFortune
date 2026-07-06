/**
 * Backend — aws-blocks/index.ts
 *
 * Wheel of Fortune — a single-player word puzzle game.
 *
 * State lives in a DistributedTable (DynamoDB on AWS, in-memory locally) so it
 * survives reloads and deploys with zero config. Each player (AuthBasic user)
 * owns their games, keyed by userId (partition) + gameId (sort).
 *
 * The API methods below double as the game's "tools" — newGame / spinWheel /
 * guessConsonant / buyVowel / solvePuzzle / getState. The frontend imports this
 * typed API directly; the same surface can later be exposed to an AWS Blocks
 * `Agent` block or an MCP server so an AI agent can play.
 *
 * See node_modules/@aws-blocks/blocks/README.md for the full block catalog.
 */
import { ApiNamespace, Scope, AuthBasic, DistributedTable } from '@aws-blocks/blocks';
import { z } from 'zod';

const scope = new Scope('wheel-of-fortune');

// ─── Auth ────────────────────────────────────────────────────────────────────
const auth = new AuthBasic(scope, 'auth', {
  passwordPolicy: { minLength: 8 },
  crossDomain: process.env.BLOCKS_SANDBOX === 'true',
});
export const authApi = auth.createApi();

// ─── Game rules ──────────────────────────────────────────────────────────────
const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);
const VOWEL_COST = 250;

type Segment =
  | { type: 'cash'; value: number; label: string }
  | { type: 'bankrupt'; value: 0; label: string }
  | { type: 'lose_turn'; value: 0; label: string };

// A classic-flavored wheel: mostly cash, two Bankrupts, one Lose-a-Turn.
const WHEEL: Segment[] = [
  { type: 'cash', value: 500, label: '$500' },
  { type: 'cash', value: 600, label: '$600' },
  { type: 'cash', value: 700, label: '$700' },
  { type: 'bankrupt', value: 0, label: 'BANKRUPT' },
  { type: 'cash', value: 800, label: '$800' },
  { type: 'cash', value: 500, label: '$500' },
  { type: 'cash', value: 900, label: '$900' },
  { type: 'lose_turn', value: 0, label: 'LOSE A TURN' },
  { type: 'cash', value: 650, label: '$650' },
  { type: 'cash', value: 700, label: '$700' },
  { type: 'cash', value: 550, label: '$550' },
  { type: 'bankrupt', value: 0, label: 'BANKRUPT' },
  { type: 'cash', value: 600, label: '$600' },
  { type: 'cash', value: 850, label: '$850' },
  { type: 'cash', value: 700, label: '$700' },
  { type: 'cash', value: 500, label: '$500' },
];

const PUZZLES: { category: string; phrase: string }[] = [
  { category: 'Phrase', phrase: 'BETTER LATE THAN NEVER' },
  { category: 'Thing', phrase: 'A BOLT FROM THE BLUE' },
  { category: 'Place', phrase: 'THE GRAND CANYON' },
  { category: 'Person', phrase: 'THE WRIGHT BROTHERS' },
  { category: 'Food & Drink', phrase: 'FRESHLY SQUEEZED ORANGE JUICE' },
  { category: 'Movie Title', phrase: 'RAIDERS OF THE LOST ARK' },
  { category: 'Around the House', phrase: 'KITCHEN SINK' },
  { category: 'Fun & Games', phrase: 'SPINNING THE WHEEL' },
  { category: 'Living Thing', phrase: 'A BALD EAGLE' },
  { category: 'On the Map', phrase: 'SAN FRANCISCO CALIFORNIA' },
];

// ─── Data ────────────────────────────────────────────────────────────────────
const gameSchema = z.object({
  userId: z.string(),      // partition key — per-player isolation
  gameId: z.string(),      // sort key — unique within a player
  category: z.string(),
  phrase: z.string(),      // the answer (server-side only; never sent unmasked while playing)
  guessed: z.string(),     // letters revealed so far, e.g. "AENT"
  bank: z.number(),        // current round winnings
  pendingSpin: z.number(), // cash value awaiting a consonant guess (0 = none)
  spinsBankrupted: z.number(),
  status: z.enum(['playing', 'won']),
  version: z.number(),     // optimistic locking
  createdAt: z.number(),
  updatedAt: z.number(),
});
type Game = z.infer<typeof gameSchema>;

const games = new DistributedTable(scope, 'games', {
  schema: gameSchema,
  key: { partitionKey: 'userId', sortKey: 'gameId' },
});

// ─── Helpers ─────────────────────────────────────────────────────────────────
const isLetter = (c: string) => c >= 'A' && c <= 'Z';

/** Mask the phrase: revealed letters show, unguessed letters become "_". */
function board(g: Game): string {
  const revealed = new Set(g.guessed.split(''));
  const solved = g.status === 'won';
  return g.phrase
    .split('')
    .map((c) => (isLetter(c) ? (solved || revealed.has(c) ? c : '_') : c))
    .join('');
}

/** True once every alphabetic character in the phrase has been revealed. */
function fullyRevealed(g: Game): boolean {
  const revealed = new Set(g.guessed.split(''));
  return g.phrase.split('').every((c) => !isLetter(c) || revealed.has(c));
}

/** The player-facing view — never leaks the unsolved phrase. */
function view(g: Game) {
  return {
    gameId: g.gameId,
    category: g.category,
    board: board(g),
    guessed: g.guessed.split(''),
    bank: g.bank,
    pendingSpin: g.pendingSpin,
    status: g.status,
    solved: g.status === 'won',
  };
}

/** Persist with optimistic locking and a bumped version. */
async function save(g: Game) {
  const next = { ...g, version: g.version + 1, updatedAt: Date.now() };
  await games.put(next, { ifFieldEquals: { version: g.version } });
  return next;
}

// ─── API (the game's tools) ──────────────────────────────────────────────────
export const api = new ApiNamespace(scope, 'api', (context) => ({

  /** Start a new puzzle. Returns the fresh game view. */
  async newGame() {
    const user = await auth.requireAuth(context);
    const puzzle = PUZZLES[Math.floor(Math.random() * PUZZLES.length)];
    const now = Date.now();
    const game: Game = {
      userId: user.username,
      gameId: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      category: puzzle.category,
      phrase: puzzle.phrase,
      guessed: '',
      bank: 0,
      pendingSpin: 0,
      spinsBankrupted: 0,
      status: 'playing',
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await games.put(game);
    return view(game);
  },

  /** List the player's games (most recent first). */
  async listGames() {
    const user = await auth.requireAuth(context);
    const all = await Array.fromAsync(
      games.query({ where: { userId: { equals: user.username } } }),
    );
    return all.sort((a, b) => b.createdAt - a.createdAt).map(view);
  },

  /** Get the current view of one game. */
  async getState(gameId: string) {
    const user = await auth.requireAuth(context);
    const g = await games.get({ userId: user.username, gameId });
    if (!g) throw new Error('Game not found');
    return view(g);
  },

  /**
   * Spin the wheel. Cash lands a value you must convert by guessing a consonant.
   * Bankrupt wipes your round bank; Lose-a-Turn just ends the spin.
   */
  async spinWheel(gameId: string) {
    const user = await auth.requireAuth(context);
    const g = await games.get({ userId: user.username, gameId });
    if (!g) throw new Error('Game not found');
    if (g.status !== 'playing') throw new Error('This puzzle is already solved.');
    if (g.pendingSpin > 0) throw new Error('Guess a consonant to resolve your last spin first.');

    const segment = WHEEL[Math.floor(Math.random() * WHEEL.length)];
    let updated: Game = { ...g };
    if (segment.type === 'bankrupt') {
      updated.bank = 0;
      updated.spinsBankrupted += 1;
    } else if (segment.type === 'cash') {
      updated.pendingSpin = segment.value;
    }
    updated = await save(updated);
    return { segment, game: view(updated) };
  },

  /**
   * Guess a consonant. You must have a live cash spin. Correct guesses pay
   * spin-value × occurrences into your bank; either way the spin is consumed.
   */
  async guessConsonant(gameId: string, letter: string) {
    const user = await auth.requireAuth(context);
    const c = (letter ?? '').trim().toUpperCase();
    if (c.length !== 1 || !isLetter(c)) throw new Error('Guess a single letter A–Z.');
    if (VOWELS.has(c)) throw new Error('That is a vowel — buy it with buyVowel instead.');

    const g = await games.get({ userId: user.username, gameId });
    if (!g) throw new Error('Game not found');
    if (g.status !== 'playing') throw new Error('This puzzle is already solved.');
    if (g.pendingSpin <= 0) throw new Error('Spin the wheel before guessing a consonant.');
    if (g.guessed.includes(c)) throw new Error(`"${c}" has already been called.`);

    const occurrences = g.phrase.split('').filter((ch) => ch === c).length;
    const earned = occurrences * g.pendingSpin;

    let updated: Game = {
      ...g,
      guessed: g.guessed + c,
      bank: g.bank + earned,
      pendingSpin: 0,
    };
    if (fullyRevealed(updated)) updated.status = 'won';
    updated = await save(updated);
    return { letter: c, occurrences, earned, game: view(updated) };
  },

  /** Buy a vowel for $250 (deducted from your bank). */
  async buyVowel(gameId: string, letter: string) {
    const user = await auth.requireAuth(context);
    const v = (letter ?? '').trim().toUpperCase();
    if (v.length !== 1 || !VOWELS.has(v)) throw new Error('Pick a vowel: A, E, I, O, or U.');

    const g = await games.get({ userId: user.username, gameId });
    if (!g) throw new Error('Game not found');
    if (g.status !== 'playing') throw new Error('This puzzle is already solved.');
    if (g.guessed.includes(v)) throw new Error(`"${v}" has already been called.`);
    if (g.bank < VOWEL_COST) throw new Error(`You need $${VOWEL_COST} to buy a vowel.`);

    const occurrences = g.phrase.split('').filter((ch) => ch === v).length;
    let updated: Game = {
      ...g,
      guessed: g.guessed + v,
      bank: g.bank - VOWEL_COST,
    };
    if (fullyRevealed(updated)) updated.status = 'won';
    updated = await save(updated);
    return { letter: v, occurrences, cost: VOWEL_COST, game: view(updated) };
  },

  /** Attempt to solve. A correct guess reveals the phrase and wins the round. */
  async solvePuzzle(gameId: string, attempt: string) {
    const user = await auth.requireAuth(context);
    const g = await games.get({ userId: user.username, gameId });
    if (!g) throw new Error('Game not found');
    if (g.status !== 'playing') throw new Error('This puzzle is already solved.');

    const normalize = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
    const correct = normalize(attempt) === normalize(g.phrase);

    let updated: Game = { ...g };
    if (correct) {
      // Reveal every distinct letter in the phrase and mark as won.
      updated.guessed = Array.from(new Set(g.phrase.split('').filter(isLetter))).join('');
      updated.status = 'won';
    }
    updated = await save(updated);
    return { correct, solution: correct ? g.phrase : null, game: view(updated) };
  },
}));
