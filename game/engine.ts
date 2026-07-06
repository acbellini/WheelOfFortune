/**
 * Wheel of Fortune — pure game engine (framework-agnostic).
 *
 * No AWS, no MCP, no DOM. Both the AWS Blocks backend (`aws-blocks/index.ts`)
 * and the MCP Apps server (`mcp/server.ts`) import this so the rules live in
 * exactly one place. Every function is pure: it takes a state and returns a new
 * state plus any result metadata, and throws on an illegal move.
 */

export const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);
export const VOWEL_COST = 250;

export type Segment =
  | { type: 'cash'; value: number; label: string }
  | { type: 'bankrupt'; value: 0; label: string }
  | { type: 'lose_turn'; value: 0; label: string };

/** A classic-flavored wheel: mostly cash, two Bankrupts, one Lose-a-Turn. */
export const WHEEL: Segment[] = [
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

export const PUZZLES: { category: string; phrase: string }[] = [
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

/** The mutable core of a game. Persistence keys (userId, gameId, version) live
 *  in the caller's layer, not here. */
export interface GameState {
  category: string;
  phrase: string;        // the answer (never exposed unmasked while playing)
  guessed: string;       // revealed letters, e.g. "AENT"
  bank: number;          // current round winnings
  pendingSpin: number;   // cash value awaiting a consonant guess (0 = none)
  spinsBankrupted: number;
  status: 'playing' | 'won';
}

/** What a player is allowed to see — the masked board, never the raw phrase. */
export interface GameView {
  category: string;
  board: string;
  guessed: string[];
  bank: number;
  pendingSpin: number;
  status: 'playing' | 'won';
  solved: boolean;
}

const isLetter = (c: string) => c >= 'A' && c <= 'Z';

/** Start a fresh game from a random puzzle. */
export function newGameState(rng: () => number = Math.random): GameState {
  const puzzle = PUZZLES[Math.floor(rng() * PUZZLES.length)];
  return {
    category: puzzle.category,
    phrase: puzzle.phrase,
    guessed: '',
    bank: 0,
    pendingSpin: 0,
    spinsBankrupted: 0,
    status: 'playing',
  };
}

/** Mask the phrase: revealed letters show, unguessed letters become "_". */
export function maskBoard(s: GameState): string {
  const revealed = new Set(s.guessed.split(''));
  const solved = s.status === 'won';
  return s.phrase
    .split('')
    .map((c) => (isLetter(c) ? (solved || revealed.has(c) ? c : '_') : c))
    .join('');
}

/** True once every alphabetic character in the phrase has been revealed. */
function fullyRevealed(s: GameState): boolean {
  const revealed = new Set(s.guessed.split(''));
  return s.phrase.split('').every((c) => !isLetter(c) || revealed.has(c));
}

/** The player-facing view — never leaks the unsolved phrase. */
export function toView(s: GameState): GameView {
  return {
    category: s.category,
    board: maskBoard(s),
    guessed: s.guessed.split(''),
    bank: s.bank,
    pendingSpin: s.pendingSpin,
    status: s.status,
    solved: s.status === 'won',
  };
}

function occurrences(s: GameState, letter: string): number {
  return s.phrase.split('').filter((ch) => ch === letter).length;
}

/**
 * Spin the wheel. Cash lands a value you must convert by guessing a consonant.
 * Bankrupt wipes the round bank; Lose-a-Turn just ends the spin.
 */
export function spin(
  s: GameState,
  rng: () => number = Math.random,
): { segment: Segment; state: GameState } {
  if (s.status !== 'playing') throw new Error('This puzzle is already solved.');
  if (s.pendingSpin > 0) throw new Error('Guess a consonant to resolve your last spin first.');

  const segment = WHEEL[Math.floor(rng() * WHEEL.length)];
  const state: GameState = { ...s };
  if (segment.type === 'bankrupt') {
    state.bank = 0;
    state.spinsBankrupted += 1;
  } else if (segment.type === 'cash') {
    state.pendingSpin = segment.value;
  }
  return { segment, state };
}

/**
 * Guess a consonant. Requires a live cash spin. Correct guesses pay
 * spin-value × occurrences into the bank; either way the spin is consumed.
 */
export function guessConsonant(
  s: GameState,
  letter: string,
): { letter: string; occurrences: number; earned: number; state: GameState } {
  const c = (letter ?? '').trim().toUpperCase();
  if (c.length !== 1 || !isLetter(c)) throw new Error('Guess a single letter A–Z.');
  if (VOWELS.has(c)) throw new Error('That is a vowel — buy it with buyVowel instead.');
  if (s.status !== 'playing') throw new Error('This puzzle is already solved.');
  if (s.pendingSpin <= 0) throw new Error('Spin the wheel before guessing a consonant.');
  if (s.guessed.includes(c)) throw new Error(`"${c}" has already been called.`);

  const count = occurrences(s, c);
  const earned = count * s.pendingSpin;
  const state: GameState = {
    ...s,
    guessed: s.guessed + c,
    bank: s.bank + earned,
    pendingSpin: 0,
  };
  if (fullyRevealed(state)) state.status = 'won';
  return { letter: c, occurrences: count, earned, state };
}

/** Buy a vowel for $250 (deducted from the bank). */
export function buyVowel(
  s: GameState,
  letter: string,
): { letter: string; occurrences: number; cost: number; state: GameState } {
  const v = (letter ?? '').trim().toUpperCase();
  if (v.length !== 1 || !VOWELS.has(v)) throw new Error('Pick a vowel: A, E, I, O, or U.');
  if (s.status !== 'playing') throw new Error('This puzzle is already solved.');
  if (s.guessed.includes(v)) throw new Error(`"${v}" has already been called.`);
  if (s.bank < VOWEL_COST) throw new Error(`You need $${VOWEL_COST} to buy a vowel.`);

  const count = occurrences(s, v);
  const state: GameState = {
    ...s,
    guessed: s.guessed + v,
    bank: s.bank - VOWEL_COST,
  };
  if (fullyRevealed(state)) state.status = 'won';
  return { letter: v, occurrences: count, cost: VOWEL_COST, state };
}

/** Attempt to solve. A correct guess reveals the phrase and wins the round. */
export function solve(
  s: GameState,
  attempt: string,
): { correct: boolean; solution: string | null; state: GameState } {
  if (s.status !== 'playing') throw new Error('This puzzle is already solved.');
  const normalize = (str: string) => str.trim().toUpperCase().replace(/\s+/g, ' ');
  const correct = normalize(attempt) === normalize(s.phrase);
  const state: GameState = { ...s };
  if (correct) {
    state.guessed = Array.from(new Set(s.phrase.split('').filter(isLetter))).join('');
    state.status = 'won';
  }
  return { correct, solution: correct ? s.phrase : null, state };
}
