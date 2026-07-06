/**
 * Wheel of Fortune — MCP Apps board (runs inside the chatbot's iframe).
 *
 * Receives the initial game view via `app.ontoolresult` (the result of the
 * `play_wheel_of_fortune` tool), then drives the game by calling the `wof_*`
 * tools back through the host with `app.callServerTool`. Each result carries the
 * updated view in `structuredContent`, which we re-render.
 */
import { App } from '@modelcontextprotocol/ext-apps';

interface View {
  gameId: string;
  category: string;
  board: string;
  guessed: string[];
  bank: number;
  pendingSpin: number;
  status: 'playing' | 'won';
  solved: boolean;
  message?: string;
  segment?: { label: string; type: string };
}

const CONSONANTS = 'BCDFGHJKLMNPQRSTVWXYZ'.split('');
const VOWELS = 'AEIOU'.split('');

const app = new App({ name: 'wheel-of-fortune-board', version: '1.0.0' });
const root = document.getElementById('root')!;

let view: View | null = null;
let busy = false;
let lastSpin = '';

function absorb(result: { structuredContent?: unknown } | undefined) {
  const v = result?.structuredContent as View | undefined;
  if (v && v.gameId) {
    view = v;
    if (v.segment?.label) lastSpin = v.segment.label;
  }
}

app.ontoolresult = (params) => {
  absorb(params);
  render();
};

async function call(name: string, args: Record<string, unknown> = {}) {
  if (busy || !view) return;
  busy = true;
  render();
  try {
    const result = await app.callServerTool({ name, arguments: { gameId: view.gameId, ...args } });
    absorb(result);
  } catch (err) {
    if (view) view = { ...view, message: err instanceof Error ? err.message : String(err) };
  } finally {
    busy = false;
    render();
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function render() {
  if (!view) {
    root.innerHTML = `<p class="message">Loading the board…</p>`;
    return;
  }
  const g = view;
  const called = new Set(g.guessed);
  const canGuess = !g.solved && g.pendingSpin > 0;
  const canBuy = !g.solved && g.bank >= 250;

  const letterBtns = (letters: string[], cls: string, enabled: boolean, action: string) =>
    letters
      .map((l) => {
        const used = called.has(l);
        const disabled = !enabled || used || busy;
        return `<button class="letter ${cls} ${used ? 'used' : ''}" data-action="${action}" data-letter="${l}" ${disabled ? 'disabled' : ''}>${l}</button>`;
      })
      .join('');

  root.innerHTML = `
    <div class="statusbar">
      <span class="cat">${esc(g.category)}</span>
      <span class="bank">Bank: <strong>$${g.bank}</strong></span>
      <span class="spin">${g.pendingSpin ? `Spin: $${g.pendingSpin}` : 'Not spun'}</span>
    </div>
    <pre class="board">${esc(g.board)}</pre>
    <div class="controls">
      <button class="primary" data-action="spin" ${g.solved || g.pendingSpin > 0 || busy ? 'disabled' : ''}>
        🎡 Spin${lastSpin ? ` (last: ${esc(lastSpin)})` : ''}
      </button>
      <button data-action="new" ${busy ? 'disabled' : ''}>New puzzle</button>
    </div>
    <div class="section">
      <div class="section-label">Consonants${canGuess ? '' : ' — spin first'}</div>
      <div class="letters">${letterBtns(CONSONANTS, '', canGuess, 'guess')}</div>
    </div>
    <div class="section">
      <div class="section-label">Vowels — $250 each${canBuy ? '' : ' (need $250)'}</div>
      <div class="letters">${letterBtns(VOWELS, 'vowel', canBuy, 'vowel')}</div>
    </div>
    <div class="solve">
      <input id="solve-input" type="text" placeholder="Solve the puzzle…" ${g.solved || busy ? 'disabled' : ''} />
      <button data-action="solve" ${g.solved || busy ? 'disabled' : ''}>Solve</button>
    </div>
    ${g.message ? `<div class="message">${esc(g.message)}</div>` : ''}
  `;
}

// Single delegated click handler for the (re-rendered) board.
root.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  if (!btn) return;
  const action = btn.dataset.action;
  const letter = btn.dataset.letter;
  switch (action) {
    case 'spin': return void call('wof_spin');
    case 'new': return void call('play_wheel_of_fortune', {}).then(newGame);
    case 'guess': return void (letter && call('wof_guess_consonant', { letter }));
    case 'vowel': return void (letter && call('wof_buy_vowel', { letter }));
    case 'solve': return void solve();
  }
});

root.addEventListener('keydown', (e) => {
  if ((e as KeyboardEvent).key === 'Enter' && (e.target as HTMLElement).id === 'solve-input') solve();
});

/** "New puzzle" starts a fresh game; play_wheel_of_fortune returns a new view. */
async function newGame() {
  if (!view) return;
  lastSpin = '';
  render();
}

function solve() {
  const input = document.getElementById('solve-input') as HTMLInputElement | null;
  const attempt = input?.value.trim();
  if (attempt) void call('wof_solve', { attempt });
}

app.connect();
render();
