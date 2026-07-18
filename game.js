// 坦克大战 - Tank Battle
// A small grid-based tank game rendered on a 2D canvas.

(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

  // --- Configuration ---
  const TILE = 32;                 // pixel size of one grid tile
  const COLS = canvas.width / TILE; // 20
  const ROWS = canvas.height / TILE; // 20
  const TANK = TILE;               // tank occupies one tile
  const BULLET_SPEED = 6;
  const PLAYER_SPEED = 2;
  const ENEMY_SPEED = 1.2;

  // Tile types
  const EMPTY = 0, BRICK = 1, STEEL = 2, BASE = 3;

  // Directions
  const DIRS = {
    up:    { x: 0,  y: -1 },
    down:  { x: 0,  y: 1  },
    left:  { x: -1, y: 0  },
    right: { x: 1,  y: 0  },
  };

  // --- Game state ---
  let map = [];
  let player = null;
  let enemies = [];
  let bullets = [];
  let explosions = [];
  let keys = {};
  let level = 1;
  let score = 0;
  let lives = 3;
  let enemiesToSpawn = 0;
  let spawnTimer = 0;
  let running = false;
  let paused = false;
  let gameOver = false;
  let baseAlive = true;

  const hud = {
    level: document.getElementById("level"),
    score: document.getElementById("score"),
    lives: document.getElementById("lives"),
    enemies: document.getElementById("enemies"),
  };
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayText = document.getElementById("overlay-text");
  const startBtn = document.getElementById("start-btn");

  // --- Map generation ---
  function buildMap() {
    map = [];
    for (let r = 0; r < ROWS; r++) {
      map.push(new Array(COLS).fill(EMPTY));
    }

    // Scatter brick clusters, density scales with level.
    const brickCount = 26 + level * 6;
    for (let i = 0; i < brickCount; i++) {
      const c = Math.floor(Math.random() * COLS);
      const r = Math.floor(Math.random() * (ROWS - 3)); // keep bottom clear-ish
      if (isSpawnZone(r, c)) continue;
      map[r][c] = BRICK;
    }

    // A few steel blocks (indestructible), more at higher levels.
    const steelCount = 4 + level;
    for (let i = 0; i < steelCount; i++) {
      const c = Math.floor(Math.random() * COLS);
      const r = Math.floor(Math.random() * (ROWS - 4));
      if (isSpawnZone(r, c)) continue;
      map[r][c] = STEEL;
    }

    // Base at bottom-center, wrapped in bricks.
    const baseC = Math.floor(COLS / 2);
    const baseR = ROWS - 1;
    map[baseR][baseC] = BASE;
    const wrap = [
      [baseR - 1, baseC - 1], [baseR - 1, baseC], [baseR - 1, baseC + 1],
      [baseR, baseC - 1], [baseR, baseC + 1],
    ];
    wrap.forEach(([r, c]) => {
      if (inBounds(r, c)) map[r][c] = BRICK;
    });
    // Clear the player spawn tile.
    map[ROWS - 1][baseC - 2] = EMPTY;
  }

  function isSpawnZone(r, c) {
    // Keep top spawn points and base area clear of random blocks.
    if (r <= 1 && (c <= 1 || c >= COLS - 2 || Math.abs(c - COLS / 2) < 1)) return true;
    return false;
  }

  function inBounds(r, c) {
    return r >= 0 && r < ROWS && c >= 0 && c < COLS;
  }

  // --- Entities ---
  function makeTank(x, y, dir, isPlayer) {
    return {
      x, y, dir,
      isPlayer,
      speed: isPlayer ? PLAYER_SPEED : ENEMY_SPEED,
      cooldown: 0,
      moveDecision: 0,
      alive: true,
    };
  }

  function spawnPlayer() {
    const baseC = Math.floor(COLS / 2);
    player = makeTank((baseC - 2) * TILE, (ROWS - 1) * TILE, "up", true);
    player.spawnGuard = 90; // brief invulnerability frames
  }

  const enemySpawnPoints = () => [
    { x: 0, y: 0 },
    { x: (COLS - 1) * TILE, y: 0 },
    { x: Math.floor(COLS / 2) * TILE, y: 0 },
  ];

  function trySpawnEnemy() {
    if (enemiesToSpawn <= 0) return;
    if (enemies.length >= 4) return; // max on screen
    const points = enemySpawnPoints();
    const p = points[Math.floor(Math.random() * points.length)];
    // Don't spawn on top of an existing tank.
    if (rectHitsTank(p.x, p.y, enemies) || rectHitsTank(p.x, p.y, player ? [player] : [])) return;
    const e = makeTank(p.x, p.y, "down", false);
    enemies.push(e);
    enemiesToSpawn--;
  }

  // --- Collision helpers ---
  function tilesForRect(x, y) {
    const c1 = Math.floor(x / TILE);
    const r1 = Math.floor(y / TILE);
    const c2 = Math.floor((x + TANK - 1) / TILE);
    const r2 = Math.floor((y + TANK - 1) / TILE);
    const list = [];
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        list.push({ r, c });
      }
    }
    return list;
  }

  function canMoveTo(x, y) {
    if (x < 0 || y < 0 || x + TANK > canvas.width || y + TANK > canvas.height) return false;
    for (const { r, c } of tilesForRect(x, y)) {
      if (!inBounds(r, c)) return false;
      const t = map[r][c];
      if (t === BRICK || t === STEEL || t === BASE) return false;
    }
    return true;
  }

  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  function rectHitsTank(x, y, tanks) {
    return tanks.some(t => t && t.alive &&
      rectsOverlap(x, y, TANK, TANK, t.x, t.y, TANK, TANK));
  }

  // --- Movement ---
  function moveTank(t, dir) {
    t.dir = dir;
    const d = DIRS[dir];
    const nx = t.x + d.x * t.speed;
    const ny = t.y + d.y * t.speed;
    if (!canMoveTo(nx, ny)) return false;
    // Tank-to-tank blocking.
    const others = t.isPlayer ? enemies : enemies.filter(e => e !== t).concat(player ? [player] : []);
    if (rectHitsTank(nx, ny, others)) return false;
    t.x = nx;
    t.y = ny;
    return true;
  }

  function fire(t) {
    if (t.cooldown > 0) return;
    const d = DIRS[t.dir];
    // Spawn bullet at tank center, offset toward barrel.
    const cx = t.x + TANK / 2 - 3;
    const cy = t.y + TANK / 2 - 3;
    bullets.push({
      x: cx + d.x * (TANK / 2),
      y: cy + d.y * (TANK / 2),
      dir: t.dir,
      fromPlayer: t.isPlayer,
    });
    t.cooldown = t.isPlayer ? 20 : 45;
  }

  // --- Bullets ---
  function updateBullets() {
    const size = 6;
    for (const b of bullets) {
      const d = DIRS[b.dir];
      b.x += d.x * BULLET_SPEED;
      b.y += d.y * BULLET_SPEED;

      // Out of bounds.
      if (b.x < 0 || b.y < 0 || b.x > canvas.width || b.y > canvas.height) {
        b.dead = true;
        continue;
      }

      // Hit terrain.
      const cols = [Math.floor(b.x / TILE), Math.floor((b.x + size) / TILE)];
      const rows = [Math.floor(b.y / TILE), Math.floor((b.y + size) / TILE)];
      let hitTerrain = false;
      for (const r of rows) {
        for (const c of cols) {
          if (!inBounds(r, c)) continue;
          const t = map[r][c];
          if (t === BRICK) {
            map[r][c] = EMPTY;
            hitTerrain = true;
          } else if (t === STEEL) {
            hitTerrain = true;
          } else if (t === BASE) {
            map[r][c] = EMPTY;
            baseAlive = false;
            hitTerrain = true;
            addExplosion(c * TILE + TILE / 2, r * TILE + TILE / 2, true);
          }
        }
      }
      if (hitTerrain) { b.dead = true; continue; }

      // Hit tanks.
      if (b.fromPlayer) {
        for (const e of enemies) {
          if (e.alive && rectsOverlap(b.x, b.y, size, size, e.x, e.y, TANK, TANK)) {
            e.alive = false;
            b.dead = true;
            score += 100;
            addExplosion(e.x + TANK / 2, e.y + TANK / 2, false);
            break;
          }
        }
      } else if (player && player.alive && player.spawnGuard <= 0 &&
                 rectsOverlap(b.x, b.y, size, size, player.x, player.y, TANK, TANK)) {
        b.dead = true;
        killPlayer();
      }

      // Bullet-vs-bullet.
      for (const other of bullets) {
        if (other !== b && !other.dead && other.fromPlayer !== b.fromPlayer &&
            rectsOverlap(b.x, b.y, size, size, other.x, other.y, size, size)) {
          b.dead = true;
          other.dead = true;
        }
      }
    }
    bullets = bullets.filter(b => !b.dead);
  }

  // --- Explosions (simple expanding ring) ---
  function addExplosion(x, y, big) {
    explosions.push({ x, y, t: 0, max: big ? 30 : 18, big });
  }
  function updateExplosions() {
    explosions.forEach(e => e.t++);
    explosions = explosions.filter(e => e.t < e.max);
  }

  // --- Enemy AI ---
  function updateEnemies() {
    for (const e of enemies) {
      e.cooldown = Math.max(0, e.cooldown - 1);
      e.moveDecision--;

      if (e.moveDecision <= 0) {
        // Pick a new direction; bias toward the base.
        const baseC = Math.floor(COLS / 2);
        const baseX = baseC * TILE;
        const baseY = (ROWS - 1) * TILE;
        const choices = ["up", "down", "left", "right"];
        if (Math.random() < 0.55) {
          const preferX = baseX > e.x ? "right" : "left";
          const preferY = baseY > e.y ? "down" : "up";
          e.dir = Math.random() < 0.5 ? preferX : preferY;
        } else {
          e.dir = choices[Math.floor(Math.random() * choices.length)];
        }
        e.moveDecision = 30 + Math.floor(Math.random() * 50);
      }

      if (!moveTank(e, e.dir)) {
        // Blocked: force a rethink next frame.
        e.moveDecision = 0;
      }

      // Fire randomly, more often at higher levels.
      if (Math.random() < 0.02 + level * 0.004) fire(e);
    }
    enemies = enemies.filter(e => e.alive);
  }

  // --- Player ---
  function updatePlayer() {
    if (!player || !player.alive) return;
    player.cooldown = Math.max(0, player.cooldown - 1);
    if (player.spawnGuard > 0) player.spawnGuard--;

    if (keys["ArrowUp"] || keys["w"]) moveTank(player, "up");
    else if (keys["ArrowDown"] || keys["s"]) moveTank(player, "down");
    else if (keys["ArrowLeft"] || keys["a"]) moveTank(player, "left");
    else if (keys["ArrowRight"] || keys["d"]) moveTank(player, "right");

    if (keys[" "]) fire(player);
  }

  function killPlayer() {
    addExplosion(player.x + TANK / 2, player.y + TANK / 2, true);
    player.alive = false;
    lives--;
    if (lives <= 0) {
      endGame(false);
    } else {
      setTimeout(() => { if (running) spawnPlayer(); }, 800);
    }
  }

  // --- Level flow ---
  function startLevel() {
    buildMap();
    enemies = [];
    bullets = [];
    explosions = [];
    baseAlive = true;
    enemiesToSpawn = 4 + level * 2;
    spawnTimer = 0;
    spawnPlayer();
  }

  function checkLevelState() {
    if (!baseAlive) { endGame(false); return; }
    if (enemiesToSpawn <= 0 && enemies.length === 0) {
      level++;
      score += 200;
      showOverlay("关卡 " + (level - 1) + " 通过！",
        "准备进入第 " + level + " 关。点击继续。", "继续", () => {
          hideOverlay();
          startLevel();
        });
      running = false;
    }
  }

  function endGame(win) {
    running = false;
    gameOver = true;
    const title = win ? "胜利！" : (baseAlive ? "游戏结束" : "基地被摧毁！");
    showOverlay(title,
      "最终得分：" + score + " · 到达关卡：" + level, "重新开始", () => {
        resetGame();
        hideOverlay();
        startLevel();
        running = true;
      });
  }

  function resetGame() {
    level = 1;
    score = 0;
    lives = 3;
    gameOver = false;
    bullets = [];
    enemies = [];
    explosions = [];
  }

  // --- Rendering ---
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Terrain.
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const t = map[r][c];
        if (t === EMPTY) continue;
        const x = c * TILE, y = r * TILE;
        if (t === BRICK) drawBrick(x, y);
        else if (t === STEEL) drawSteel(x, y);
        else if (t === BASE) drawBase(x, y);
      }
    }

    // Base rubble marker when destroyed.
    if (!baseAlive) {
      const baseC = Math.floor(COLS / 2);
      drawFlag((baseC) * TILE, (ROWS - 1) * TILE, true);
    }

    // Tanks.
    enemies.forEach(e => drawTank(e, "#d9534f"));
    if (player && player.alive) {
      const flash = player.spawnGuard > 0 && Math.floor(player.spawnGuard / 5) % 2 === 0;
      drawTank(player, flash ? "#9fe0a0" : "#5cb85c");
    }

    // Bullets.
    ctx.fillStyle = "#ffd700";
    bullets.forEach(b => ctx.fillRect(b.x, b.y, 6, 6));

    // Explosions.
    explosions.forEach(drawExplosion);
  }

  function drawBrick(x, y) {
    ctx.fillStyle = "#a0522d";
    ctx.fillRect(x, y, TILE, TILE);
    ctx.strokeStyle = "#5e2f19";
    ctx.lineWidth = 1;
    for (let i = 0; i < TILE; i += 8) {
      ctx.beginPath();
      ctx.moveTo(x, y + i);
      ctx.lineTo(x + TILE, y + i);
      ctx.stroke();
    }
    for (let j = 0; j < TILE; j += 8) {
      ctx.beginPath();
      ctx.moveTo(x + j, y);
      ctx.lineTo(x + j, y + TILE);
      ctx.stroke();
    }
  }

  function drawSteel(x, y) {
    ctx.fillStyle = "#9aa0a6";
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = "#c7ccd1";
    ctx.fillRect(x + 3, y + 3, TILE - 6, TILE - 6);
    ctx.strokeStyle = "#5f6368";
    ctx.strokeRect(x + 3, y + 3, TILE - 6, TILE - 6);
  }

  function drawBase(x, y) {
    ctx.fillStyle = "#333";
    ctx.fillRect(x, y, TILE, TILE);
    drawFlag(x, y, false);
  }

  function drawFlag(x, y, destroyed) {
    ctx.fillStyle = destroyed ? "#555" : "#f5d442";
    // pole
    ctx.fillRect(x + TILE / 2 - 2, y + 6, 4, TILE - 10);
    // flag
    ctx.fillStyle = destroyed ? "#777" : "#e8a33d";
    ctx.beginPath();
    ctx.moveTo(x + TILE / 2 + 2, y + 8);
    ctx.lineTo(x + TILE - 4, y + 12);
    ctx.lineTo(x + TILE / 2 + 2, y + 16);
    ctx.closePath();
    ctx.fill();
  }

  function drawTank(t, color) {
    const x = t.x, y = t.y, s = TANK;
    ctx.save();
    ctx.translate(x + s / 2, y + s / 2);
    const angle = { up: 0, right: Math.PI / 2, down: Math.PI, left: -Math.PI / 2 }[t.dir];
    ctx.rotate(angle);

    // Treads.
    ctx.fillStyle = "#333";
    ctx.fillRect(-s / 2 + 2, -s / 2 + 2, 6, s - 4);
    ctx.fillRect(s / 2 - 8, -s / 2 + 2, 6, s - 4);

    // Body.
    ctx.fillStyle = color;
    ctx.fillRect(-s / 2 + 7, -s / 2 + 5, s - 14, s - 10);

    // Turret.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, s / 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.arc(0, 0, s / 9, 0, Math.PI * 2);
    ctx.fill();

    // Barrel (points up in local space).
    ctx.fillStyle = "#222";
    ctx.fillRect(-2, -s / 2 - 1, 4, s / 2);

    ctx.restore();
  }

  function drawExplosion(e) {
    const progress = e.t / e.max;
    const radius = (e.big ? 22 : 14) * progress;
    ctx.save();
    ctx.globalAlpha = 1 - progress;
    ctx.fillStyle = e.t % 6 < 3 ? "#ff9800" : "#ffeb3b";
    ctx.beginPath();
    ctx.arc(e.x, e.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --- HUD ---
  function updateHud() {
    hud.level.textContent = level;
    hud.score.textContent = score;
    hud.lives.textContent = lives;
    hud.enemies.textContent = enemiesToSpawn + enemies.length;
  }

  // --- Overlay ---
  function showOverlay(title, text, btnLabel, onClick) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    startBtn.textContent = btnLabel;
    overlay.classList.remove("hidden");
    startBtn.onclick = onClick;
  }
  function hideOverlay() {
    overlay.classList.add("hidden");
  }

  // --- Main loop ---
  function loop() {
    if (running && !paused) {
      spawnTimer--;
      if (spawnTimer <= 0) {
        trySpawnEnemy();
        spawnTimer = 120;
      }
      updatePlayer();
      updateEnemies();
      updateBullets();
      updateExplosions();
      checkLevelState();
      updateHud();
    }
    draw();
    requestAnimationFrame(loop);
  }

  // --- Input ---
  document.addEventListener("keydown", (e) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    keys[k] = true;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) {
      e.preventDefault();
    }
    if (k === "p" && running) paused = !paused;
  });
  document.addEventListener("keyup", (e) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    keys[k] = false;
  });

  // --- Boot ---
  startBtn.onclick = () => {
    resetGame();
    hideOverlay();
    startLevel();
    running = true;
  };

  // Draw an initial empty map behind the overlay.
  buildMap();
  draw();
  loop();
})();
