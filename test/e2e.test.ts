/**
 * End-to-end tests — exercises the game API via direct imports (the same typed
 * client the frontend uses).
 *
 * Run:  npm run test:e2e
 *
 *   - Setup (starts dev server, imports client) — don't touch
 *   - Auth
 *   - Game state machine (new / spin / guess / buy / solve)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { installCookieJar, isServerRunning } from '@aws-blocks/blocks/utils';
import type { api as ApiType, authApi as AuthApiType } from 'aws-blocks';

// Install cookie jar before importing the API client — Node's fetch doesn't
// persist cookies between requests, which breaks authenticated API calls.
installCookieJar();

let server: ChildProcess | null = null;
let api: typeof ApiType;
let authApi: typeof AuthApiType;

// Unique account per run — the local AuthBasic store persists between runs,
// so a fixed username would fail signUp on the second run.
const USER = `player-${Date.now().toString(36)}@example.com`;
const PASS = 'WheelSpin123!';

// ─── Setup (don't touch) ─────────────────────────────────────────────────────

test.before(async () => {
  if (!(await isServerRunning())) {
    server = spawn('npm', ['run', 'dev:server'], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    server.unref();
    await setTimeout(2000);
  }

  const mod = await import('aws-blocks');
  api = mod.api;
  authApi = mod.authApi;

  for (let i = 0; i < 30; i++) {
    try {
      await authApi.getAuthState();
      return;
    } catch {
      await setTimeout(1000);
    }
  }
  throw new Error('Dev server did not become ready within 30s');
});

test.after(() => {
  if (server?.pid) {
    try { process.kill(-server.pid, 'SIGTERM'); } catch {}
  }
});

// ─── Auth ─────────────────────────────────────────────────────────────────────

test('auth: sign up creates account and signs in', async () => {
  const state = await authApi.setAuthState({
    action: 'signUp',
    username: USER,
    password: PASS,
  });
  assert.strictEqual(state.state, 'signedIn');
});

test('game: unauthenticated access is rejected', async () => {
  await authApi.setAuthState({ action: 'signOut' });
  await assert.rejects(
    () => api.newGame(),
    (err: any) =>
      /Authentication|Session|401/.test(err.message),
  );
  await authApi.setAuthState({
    action: 'signIn',
    username: USER,
    password: PASS,
  });
});

// ─── Game state machine ────────────────────────────────────────────────────────

test('newGame: starts masked with an empty bank', async () => {
  const g = await api.newGame();
  assert.ok(g.gameId);
  assert.ok(g.category.length > 0);
  assert.strictEqual(g.bank, 0);
  assert.strictEqual(g.status, 'playing');
  assert.match(g.board, /_/, 'board should have hidden letters');
  assert.strictEqual(g.pendingSpin, 0);
});

test('guessConsonant: rejected before spinning', async () => {
  const g = await api.newGame();
  await assert.rejects(() => api.guessConsonant(g.gameId, 'T'), /Spin the wheel/);
});

test('buyVowel: rejected without funds', async () => {
  const g = await api.newGame();
  await assert.rejects(() => api.buyVowel(g.gameId, 'A'), /\$250/);
});

test('spinWheel: a cash spin blocks a second spin until you guess', async () => {
  const g = await api.newGame();
  // Spin until we land cash (bankrupt/lose-a-turn leave pendingSpin at 0).
  let landedCash = false;
  for (let i = 0; i < 50 && !landedCash; i++) {
    const res = await api.spinWheel(g.gameId);
    if (res.segment.type === 'cash') {
      landedCash = true;
      assert.ok(res.game.pendingSpin > 0);
      await assert.rejects(() => api.spinWheel(g.gameId), /resolve your last spin/);
    }
  }
  assert.ok(landedCash, 'should land a cash segment within 50 spins');
});

test('full playthrough: guess every letter and solve', async () => {
  const start = await api.newGame();
  const gameId = start.gameId;
  const consonants = 'BCDFGHJKLMNPQRSTVWXYZ'.split('');
  const vowels = 'AEIOU'.split('');
  const called = new Set<string>();

  for (let i = 0; i < 3000; i++) {
    const g = await api.getState(gameId);
    if (g.solved) break;

    // Buy any uncalled vowel once we can afford it.
    const vowel = vowels.find((v) => !called.has(v));
    if (vowel && g.bank >= 250) {
      await api.buyVowel(gameId, vowel);
      called.add(vowel);
      continue;
    }

    // If a spin is live, spend it on the next uncalled consonant.
    if (g.pendingSpin > 0) {
      const c = consonants.find((x) => !called.has(x));
      if (c) {
        await api.guessConsonant(gameId, c);
        called.add(c);
      } else {
        // All consonants called but vowels remain unaffordable — solve directly
        // is impossible without the phrase, so just keep spinning for cash.
        await api.spinWheel(gameId).catch(() => {});
      }
      continue;
    }

    await api.spinWheel(gameId);
  }

  const final = await api.getState(gameId);
  assert.strictEqual(final.status, 'won', 'puzzle should be fully revealed');
  assert.ok(!final.board.includes('_'), 'no hidden letters remain');
});

test('solvePuzzle: wrong answer keeps the game going', async () => {
  const g = await api.newGame();
  const res = await api.solvePuzzle(g.gameId, 'DEFINITELY NOT THE ANSWER');
  assert.strictEqual(res.correct, false);
  assert.strictEqual(res.game.status, 'playing');
});
