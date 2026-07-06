/**
 * Smoke test for the MCP Apps server — drives it over stdio exactly like a
 * chatbot host would: list tools/resources, call the tools, and read the
 * ui:// board resource.
 *
 * Run:  npm run mcp:test   (builds the UI bundle first)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const UI_URI = 'ui://wheel-of-fortune/board.html';
const RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';

let client: Client;

before(async () => {
  const transport = new StdioClientTransport({
    command: 'tsx',
    args: ['mcp/server.ts'],
    cwd: process.cwd(),
  });
  client = new Client({ name: 'smoke', version: '1.0.0' });
  await client.connect(transport);
});

after(async () => {
  await client?.close();
});

type View = {
  gameId: string;
  category: string;
  board: string;
  guessed: string[];
  bank: number;
  pendingSpin: number;
  status: 'playing' | 'won';
  solved: boolean;
};
const sc = (r: unknown) => (r as { structuredContent?: View }).structuredContent!;

test('lists all game tools, entry tool linked to the UI resource', async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const n of [
    'play_wheel_of_fortune',
    'wof_spin',
    'wof_guess_consonant',
    'wof_buy_vowel',
    'wof_solve',
    'wof_state',
  ]) {
    assert.ok(names.includes(n), `missing tool ${n}`);
  }
  const entry = tools.find((t) => t.name === 'play_wheel_of_fortune')!;
  assert.ok(JSON.stringify(entry).includes(UI_URI), 'entry tool should reference the ui:// resource in _meta');
});

test('serves the ui:// board resource as self-contained MCP-app HTML', async () => {
  const { resources } = await client.listResources();
  assert.ok(resources.some((r) => r.uri === UI_URI), 'ui:// resource should be listed');

  const read = await client.readResource({ uri: UI_URI });
  const item = read.contents[0];
  assert.strictEqual(item.mimeType, RESOURCE_MIME_TYPE);
  assert.ok('text' in item, 'resource should be returned as text');
  const html = String(item.text);
  assert.match(html, /Wheel of Fortune/);
  assert.match(html, /callServerTool/, 'bundled UI should call tools via callServerTool');
  assert.ok(!/src="\.\/main\.ts"/.test(html), 'UI must be bundled (no external main.ts reference)');
});

test('play_wheel_of_fortune starts a masked game', async () => {
  const res = await client.callTool({ name: 'play_wheel_of_fortune', arguments: {} });
  const v = sc(res);
  assert.ok(v.gameId);
  assert.ok(v.category.length > 0);
  assert.strictEqual(v.bank, 0);
  assert.match(v.board, /_/);
});

test('full playthrough via the wof_* tools solves the puzzle', async () => {
  let v = sc(await client.callTool({ name: 'play_wheel_of_fortune', arguments: {} }));
  const gameId = v.gameId;
  const consonants = 'BCDFGHJKLMNPQRSTVWXYZ'.split('');
  const vowels = 'AEIOU'.split('');
  const called = new Set<string>();

  for (let i = 0; i < 3000 && !v.solved; i++) {
    const vowel = vowels.find((x) => !called.has(x));
    if (vowel && v.bank >= 250) {
      v = sc(await client.callTool({ name: 'wof_buy_vowel', arguments: { gameId, letter: vowel } }));
      called.add(vowel);
    } else if (v.pendingSpin > 0) {
      const c = consonants.find((x) => !called.has(x));
      if (c) {
        v = sc(await client.callTool({ name: 'wof_guess_consonant', arguments: { gameId, letter: c } }));
        called.add(c);
      } else {
        v = sc(await client.callTool({ name: 'wof_spin', arguments: { gameId } }));
      }
    } else {
      v = sc(await client.callTool({ name: 'wof_spin', arguments: { gameId } }));
    }
  }

  assert.strictEqual(v.status, 'won');
  assert.ok(!v.board.includes('_'), 'no hidden letters remain');
});
