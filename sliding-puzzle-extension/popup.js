(() => {
  const BOARD_PX = 352;

  let size = 4;
  let tiles = [];       // current permutation, 0 = empty
  let tabImageUrl = null;
  let moves = 0;
  let seconds = 0;
  let timerInterval = null;
  let gameActive = false;

  const board       = document.getElementById('board');
  const winOverlay  = document.getElementById('win-overlay');
  const winStats    = document.getElementById('win-stats');
  const movesEl     = document.getElementById('moves-display');
  const timerEl     = document.getElementById('timer-display');
  const sizeSelect  = document.getElementById('size-select');
  const modeSelect  = document.getElementById('mode-select');
  const newGameBtn  = document.getElementById('new-game-btn');
  const playAgainBtn= document.getElementById('play-again-btn');

  // ── Helpers ──────────────────────────────────────────────────────────────

  function solved() {
    return tiles.every((v, i) => v === (i < tiles.length - 1 ? i + 1 : 0));
  }

  function emptyIndex() {
    return tiles.indexOf(0);
  }

  function neighbors(idx) {
    const row = Math.floor(idx / size);
    const col = idx % size;
    const n = [];
    if (row > 0)        n.push(idx - size);
    if (row < size - 1) n.push(idx + size);
    if (col > 0)        n.push(idx - 1);
    if (col < size - 1) n.push(idx + 1);
    return n;
  }

  function shuffle() {
    // Start from solved state and make random valid moves (guarantees solvability)
    tiles = Array.from({ length: size * size }, (_, i) => (i < size * size - 1 ? i + 1 : 0));
    const shuffleMoves = size * size * 40;
    for (let i = 0; i < shuffleMoves; i++) {
      const empty = emptyIndex();
      const ns = neighbors(empty);
      const pick = ns[Math.floor(Math.random() * ns.length)];
      [tiles[empty], tiles[pick]] = [tiles[pick], tiles[empty]];
    }
    // Avoid accidentally generating solved state
    if (solved()) shuffle();
  }

  // ── Timer ─────────────────────────────────────────────────────────────────

  function startTimer() {
    clearInterval(timerInterval);
    seconds = 0;
    timerEl.textContent = 'Time: 0:00';
    timerInterval = setInterval(() => {
      seconds++;
      const m = Math.floor(seconds / 60);
      const s = String(seconds % 60).padStart(2, '0');
      timerEl.textContent = `Time: ${m}:${s}`;
    }, 1000);
  }

  function stopTimer() {
    clearInterval(timerInterval);
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  function tileSize() {
    return (BOARD_PX - (size - 1) * 4) / size;
  }

  function render() {
    board.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
    board.innerHTML = '';

    const empty = emptyIndex();
    const movableSet = new Set(neighbors(empty));
    const ts = tileSize();
    const useImage = modeSelect.value === 'tab' && tabImageUrl;

    tiles.forEach((val, idx) => {
      const el = document.createElement('div');
      el.className = 'tile' + (val === 0 ? ' empty' : '') + (movableSet.has(idx) && val !== 0 ? ' movable' : '');
      el.dataset.idx = idx;

      if (val !== 0) {
        if (useImage) {
          // Map tile value back to its solved position to get correct background offset
          const solvedPos = val - 1; // 0-based position in solved state
          const srcRow = Math.floor(solvedPos / size);
          const srcCol = solvedPos % size;
          el.classList.add('img-tile');
          el.style.backgroundImage = `url(${tabImageUrl})`;
          el.style.backgroundSize = `${BOARD_PX}px ${BOARD_PX}px`;
          el.style.backgroundPosition = `-${srcCol * ts + srcCol * 4}px -${srcRow * ts + srcRow * 4}px`;
          // Show number as subtle label
          const label = document.createElement('span');
          label.textContent = val;
          label.style.cssText = 'position:absolute;bottom:3px;right:5px;font-size:10px;opacity:0.55;color:#fff;text-shadow:0 0 3px #000';
          el.appendChild(label);
        } else {
          el.textContent = val;
        }

        el.addEventListener('click', () => onTileClick(idx));
      }

      board.appendChild(el);
    });
  }

  // ── Game logic ─────────────────────────────────────────────────────────────

  function onTileClick(idx) {
    if (!gameActive) return;
    const empty = emptyIndex();
    if (!neighbors(empty).includes(idx)) return;

    [tiles[empty], tiles[idx]] = [tiles[idx], tiles[empty]];
    moves++;
    movesEl.textContent = `Moves: ${moves}`;
    render();

    if (solved()) {
      stopTimer();
      gameActive = false;
      const m = Math.floor(seconds / 60);
      const s = String(seconds % 60).padStart(2, '0');
      winStats.textContent = `${moves} moves · ${m}:${s}`;
      winOverlay.classList.remove('hidden');
    }
  }

  async function captureTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (!tabs[0]) return resolve(null);
        chrome.tabs.captureVisibleTab(null, { format: 'jpeg', quality: 85 }, (url) => {
          resolve(chrome.runtime.lastError ? null : url);
        });
      });
    });
  }

  async function startGame() {
    winOverlay.classList.add('hidden');
    size = parseInt(sizeSelect.value, 10);
    moves = 0;
    movesEl.textContent = 'Moves: 0';
    tabImageUrl = null;

    if (modeSelect.value === 'tab') {
      tabImageUrl = await captureTab();
    }

    shuffle();
    gameActive = true;
    render();
    startTimer();
  }

  // ── Event listeners ───────────────────────────────────────────────────────

  newGameBtn.addEventListener('click', startGame);
  playAgainBtn.addEventListener('click', startGame);

  // ── Boot ─────────────────────────────────────────────────────────────────

  startGame();
})();
