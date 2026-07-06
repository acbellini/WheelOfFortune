/**
 * Frontend — src/index.ts
 *
 * Wheel of Fortune UI. Uses lit-html for declarative rendering and imports the
 * typed backend API via `aws-blocks` (auto-generated proxy — no client codegen).
 */
import { api, authApi } from 'aws-blocks';
import { AccountMenuBar, AuthenticatedContent, onAuthChange } from '@aws-blocks/blocks/ui';
import { html, render } from 'lit-html';

type GameView = Awaited<ReturnType<typeof api.newGame>>;

// ─── Auth ────────────────────────────────────────────────────────────────────
const menuBarEl = document.getElementById('menu-bar')!;
menuBarEl.appendChild(AccountMenuBar(authApi));

onAuthChange(authApi, (user) => {
  document.getElementById('signInMessage')!.style.display = user == null ? '' : 'none';
});

// ─── App (shown when authenticated) ───────────────────────────────────────────
document.getElementById('app')!.appendChild(
  AuthenticatedContent(authApi, () => {
    const container = document.createElement('div');

    let game: GameView | null = null;
    let message = '';
    let lastSpin = '';
    let busy = false;

    async function run(fn: () => Promise<void>) {
      if (busy) return;
      busy = true;
      redraw();
      try {
        await fn();
      } catch (err: any) {
        message = err?.message ?? String(err);
      } finally {
        busy = false;
        redraw();
      }
    }

    async function startGame() {
      await run(async () => {
        game = await api.newGame();
        message = `New puzzle! Category: ${game.category}. Spin the wheel to begin.`;
        lastSpin = '';
      });
    }

    async function spin() {
      if (!game) return;
      await run(async () => {
        const res = await api.spinWheel(game!.gameId);
        game = res.game;
        lastSpin = res.segment.label;
        if (res.segment.type === 'bankrupt') message = '💥 BANKRUPT! Your round bank is wiped.';
        else if (res.segment.type === 'lose_turn') message = '😬 Lose a turn. Spin again.';
        else message = `You spun ${res.segment.label}. Now guess a consonant.`;
      });
    }

    async function guessConsonant(letter: string) {
      if (!game) return;
      await run(async () => {
        const res = await api.guessConsonant(game!.gameId, letter);
        game = res.game;
        message = res.occurrences
          ? `✅ ${res.occurrences} × "${res.letter}" — you earned $${res.earned}.`
          : `❌ No "${res.letter}". Spin again.`;
        if (game.solved) message = `🎉 Solved! You won $${game.bank}.`;
      });
    }

    async function buyVowel(letter: string) {
      if (!game) return;
      await run(async () => {
        const res = await api.buyVowel(game!.gameId, letter);
        game = res.game;
        message = res.occurrences
          ? `Bought "${res.letter}" (${res.occurrences} on the board) for $${res.cost}.`
          : `No "${res.letter}". That cost you $${res.cost}.`;
        if (game.solved) message = `🎉 Solved! You won $${game.bank}.`;
      });
    }

    async function solve() {
      if (!game) return;
      const input = container.querySelector('#solve-input') as HTMLInputElement | null;
      const attempt = input?.value.trim();
      if (!attempt) return;
      await run(async () => {
        const res = await api.solvePuzzle(game!.gameId, attempt);
        game = res.game;
        message = res.correct
          ? `🎉 Correct! "${res.solution}" — you won $${game.bank}.`
          : '❌ Not quite. Keep guessing.';
      });
    }

    const CONSONANTS = 'BCDFGHJKLMNPQRSTVWXYZ'.split('');
    const VOWELS = 'AEIOU'.split('');

    function redraw() {
      const g = game;
      const called = new Set(g?.guessed ?? []);
      const canGuess = !!g && !g.solved && g.pendingSpin > 0;
      const canBuy = !!g && !g.solved && g.bank >= 250;

      render(
        html`
          <div class="wof">
            ${g
              ? html`
                  <div class="statusbar">
                    <span class="cat">${g.category}</span>
                    <span class="bank">Bank: <strong>$${g.bank}</strong></span>
                    <span class="spin">${g.pendingSpin ? `Spin: $${g.pendingSpin}` : 'Not spun'}</span>
                  </div>

                  <pre class="board">${g.board}</pre>

                  <div class="controls">
                    <button
                      class="primary"
                      ?disabled=${g.solved || g.pendingSpin > 0 || busy}
                      @click=${spin}
                    >
                      🎡 Spin${lastSpin ? ` (last: ${lastSpin})` : ''}
                    </button>
                    <button ?disabled=${busy} @click=${startGame}>New puzzle</button>
                  </div>

                  <div class="section">
                    <div class="section-label">
                      Consonants ${canGuess ? '' : '— spin first'}
                    </div>
                    <div class="letters">
                      ${CONSONANTS.map(
                        (l) => html`
                          <button
                            class="letter ${called.has(l) ? 'used' : ''}"
                            ?disabled=${!canGuess || called.has(l) || busy}
                            @click=${() => guessConsonant(l)}
                          >
                            ${l}
                          </button>
                        `,
                      )}
                    </div>
                  </div>

                  <div class="section">
                    <div class="section-label">Vowels — $250 each ${canBuy ? '' : '(need $250)'}</div>
                    <div class="letters">
                      ${VOWELS.map(
                        (l) => html`
                          <button
                            class="letter vowel ${called.has(l) ? 'used' : ''}"
                            ?disabled=${!canBuy || called.has(l) || busy}
                            @click=${() => buyVowel(l)}
                          >
                            ${l}
                          </button>
                        `,
                      )}
                    </div>
                  </div>

                  <div class="section solve">
                    <input
                      id="solve-input"
                      type="text"
                      placeholder="Solve the puzzle…"
                      ?disabled=${g.solved || busy}
                      @keydown=${(e: KeyboardEvent) => {
                        if (e.key === 'Enter') solve();
                      }}
                    />
                    <button ?disabled=${g.solved || busy} @click=${solve}>Solve</button>
                  </div>
                `
              : html`
                  <p>Ready to play? Spin up a puzzle.</p>
                  <button class="primary" ?disabled=${busy} @click=${startGame}>Start game</button>
                `}
            ${message ? html`<p class="message">${message}</p>` : ''}
          </div>
        `,
        container,
      );
    }

    redraw();
    return container;
  }),
);
