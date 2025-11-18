const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");
const overlay = document.getElementById("overlay");
const overlayTitle = document.getElementById("overlayTitle");
const overlayMessage = document.getElementById("overlayMessage");
const scoreEl = document.getElementById("score");
const waveEl = document.getElementById("wave");
const livesEl = document.getElementById("lives");
const highscoreEl = document.getElementById("highscore");
const startBtn = document.getElementById("startBtn");
const pauseBtn = document.getElementById("pauseBtn");

const DPR = window.devicePixelRatio || 1;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const randRange = (min, max) => Math.random() * (max - min) + min;
const tankHitsObstacles = (tank, obstacles) => obstacles.some((o) => o.intersectsTank(tank));

const GAME_CONFIG = {
  player: {
    speed: 180,
    rotationSpeed: Math.PI * 1.5,
    reload: 0.45,
    size: 32,
    color: "#60ffa9",
  },
  enemy: {
    baseSpeed: 120,
    reload: 0.9,
    size: 30,
    color: "#ff7b7b",
  },
  bullet: {
    playerSpeed: 280,
    enemySpeed: 220,
    size: 6,
    colorPlayer: "#e8f7ff",
    colorEnemy: "#ffb347",
  },
  arenaPadding: 40,
  spawn: {
    telegraphDuration: 1.2,
    interval: 1.6,
    maxConcurrent: 8,
    waveEnemyBase: 6,
    waveEnemyGrowth: 2,
    maxEnemiesPerWave: 40,
    nextWaveDelay: {
      min: 3.5,
      max: 5,
    },
  },
};

function resizeCanvas() {
  const { clientWidth, clientHeight } = canvas;
  canvas.width = clientWidth * DPR;
  canvas.height = clientHeight * DPR;
  ctx.scale(DPR, DPR);
}

resizeCanvas();
window.addEventListener("resize", () => {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  resizeCanvas();
  if (window.game?.handleResize) {
    window.game.handleResize();
  }
});

class InputController {
  constructor() {
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, down: false };
    this.fireQueued = false;

    window.addEventListener("keydown", (e) => {
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      if (e.code === "Space") {
        this.fireQueued = true;
      }
    });

    window.addEventListener("keyup", (e) => this.keys.delete(e.code));

    canvas.addEventListener("mousemove", (e) => {
      const rect = canvas.getBoundingClientRect();
      this.mouse.x = (e.clientX - rect.left);
      this.mouse.y = (e.clientY - rect.top);
    });

    canvas.addEventListener("mousedown", (e) => {
      if (e.button === 0) {
        this.mouse.down = true;
        this.fireQueued = true;
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) {
        this.mouse.down = false;
      }
    });
  }

  consumeFire() {
    const fire = this.fireQueued;
    this.fireQueued = false;
    return fire;
  }
}

class Bullet {
  constructor({ x, y, angle, speed, owner, color }) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.speed = speed;
    this.owner = owner;
    this.color = color;
    this.radius = GAME_CONFIG.bullet.size;
    this.alive = true;
  }

  update(dt) {
    this.x += Math.cos(this.angle) * this.speed * dt;
    this.y += Math.sin(this.angle) * this.speed * dt;
  }

  draw(ctx) {
    ctx.save();
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

class Explosion {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.radius = 10;
    this.alpha = 0.9;
  }

  update(dt) {
    this.radius += 220 * dt;
    this.alpha -= 1.5 * dt;
  }

  draw(ctx) {
    if (this.alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = this.alpha;
    ctx.strokeStyle = "rgba(255,200,120,0.9)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  get alive() {
    return this.alpha > 0;
  }
}

class Obstacle {
  constructor(x, y, width, height) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
  }

  draw(ctx) {
    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.05)";
    ctx.strokeStyle = "rgba(255,255,255,0.2)";
    ctx.lineWidth = 2;
    ctx.fillRect(this.x, this.y, this.width, this.height);
    ctx.strokeRect(this.x, this.y, this.width, this.height);
    ctx.restore();
  }

  intersectsTank(tank) {
    const half = tank.size / 2;
    const tankRect = {
      x: tank.x - half,
      y: tank.y - half,
      width: tank.size,
      height: tank.size,
    };
    return Obstacle.rectIntersect(tankRect, this);
  }

  intersectsCircle(circle) {
    const closestX = clamp(circle.x, this.x, this.x + this.width);
    const closestY = clamp(circle.y, this.y, this.y + this.height);
    const dx = circle.x - closestX;
    const dy = circle.y - closestY;
    return dx * dx + dy * dy < circle.radius * circle.radius;
  }

  static rectIntersect(a, b) {
    return (
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y
    );
  }
}

class Tank {
  constructor({ x, y, size, color, speed, reload, bulletSpeed }) {
    this.x = x;
    this.y = y;
    this.size = size;
    this.color = color;
    this.speed = speed;
    this.reload = reload;
    this.bulletSpeed = bulletSpeed ?? GAME_CONFIG.bullet.playerSpeed;
    this.cooldown = 0;
    this.angle = 0;
    this.turretAngle = 0;
    this.health = 100;
  }

  update(dt) {
    if (this.cooldown > 0) {
      this.cooldown -= dt;
    }
  }

  readyToFire() {
    return this.cooldown <= 0;
  }

  fire(angle) {
    this.cooldown = this.reload;
    return new Bullet({
      x: this.x + Math.cos(angle) * this.size * 0.7,
      y: this.y + Math.sin(angle) * this.size * 0.7,
      angle,
      speed: this.bulletSpeed,
      owner: this,
      color: this.color === GAME_CONFIG.player.color ? GAME_CONFIG.bullet.colorPlayer : GAME_CONFIG.bullet.colorEnemy,
    });
  }

  drawBase(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.fillStyle = this.color;
    ctx.fillRect(-this.size / 2, -this.size / 2, this.size, this.size);
    ctx.fillStyle = "#1f2933";
    ctx.fillRect(-this.size / 2 + 4, -this.size / 2 + 4, this.size - 8, this.size - 8);
    ctx.restore();
  }

  drawTurret(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.turretAngle);
    ctx.fillStyle = this.color;
    ctx.fillRect(-6, -6, this.size * 0.7, 12);
    ctx.beginPath();
    ctx.arc(0, 0, this.size * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  draw(ctx) {
    this.drawBase(ctx);
    this.drawTurret(ctx);
  }
}

class PlayerTank extends Tank {
  constructor(x, y) {
    super({
      x,
      y,
      size: GAME_CONFIG.player.size,
      color: GAME_CONFIG.player.color,
      speed: GAME_CONFIG.player.speed,
      reload: GAME_CONFIG.player.reload,
      bulletSpeed: GAME_CONFIG.bullet.playerSpeed,
    });
    this.lives = 3;
  }

  handleInput(input, dt, bounds, obstacles) {
    let vx = 0;
    let vy = 0;
    if (input.keys.has("KeyW") || input.keys.has("ArrowUp")) vy -= 1;
    if (input.keys.has("KeyS") || input.keys.has("ArrowDown")) vy += 1;
    if (input.keys.has("KeyA") || input.keys.has("ArrowLeft")) vx -= 1;
    if (input.keys.has("KeyD") || input.keys.has("ArrowRight")) vx += 1;

    if (vx !== 0 || vy !== 0) {
      const len = Math.hypot(vx, vy);
      vx /= len;
      vy /= len;
      const prev = { x: this.x, y: this.y };
      this.x = clamp(this.x + vx * this.speed * dt, bounds.minX, bounds.maxX);
      this.y = clamp(this.y + vy * this.speed * dt, bounds.minY, bounds.maxY);
      if (tankHitsObstacles(this, obstacles)) {
        this.x = prev.x;
        this.y = prev.y;
      } else {
        this.angle = Math.atan2(vy, vx);
      }
    }

    const dx = input.mouse.x - this.x;
    const dy = input.mouse.y - this.y;
    this.turretAngle = Math.atan2(dy, dx);
  }
}

class EnemyTank extends Tank {
  constructor(x, y, wave) {
    const scaler = 1 + wave * 0.08;
    super({
      x,
      y,
      size: GAME_CONFIG.enemy.size,
      color: GAME_CONFIG.enemy.color,
      speed: GAME_CONFIG.enemy.baseSpeed * scaler,
      reload: GAME_CONFIG.enemy.reload / clamp(scaler, 1, 2),
      bulletSpeed: GAME_CONFIG.bullet.enemySpeed,
    });
    this.targetAngle = 0;
    this.aimError = randRange(-0.2, 0.2);
  }

  updateAI(player, dt, bounds, obstacles) {
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 160) {
      const angle = Math.atan2(dy, dx);
      if (!this.tryMove(angle, dt, bounds, obstacles)) {
        const offsets = [Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, -(3 * Math.PI) / 4];
        for (const offset of offsets) {
          if (this.tryMove(angle + offset, dt, bounds, obstacles)) {
            break;
          }
        }
      }
    } else if (Math.random() < 0.5) {
      const strafeAngle = this.angle + (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
      this.tryMove(strafeAngle, dt * 0.6, bounds, obstacles);
    }

    this.turretAngle = Math.atan2(dy, dx) + this.aimError;
  }

  tryMove(angle, dt, bounds, obstacles) {
    const prev = { x: this.x, y: this.y };
    this.x = clamp(this.x + Math.cos(angle) * this.speed * dt, bounds.minX, bounds.maxX);
    this.y = clamp(this.y + Math.sin(angle) * this.speed * dt, bounds.minY, bounds.maxY);
    if (tankHitsObstacles(this, obstacles)) {
      this.x = prev.x;
      this.y = prev.y;
      return false;
    }
    this.angle = angle;
    return true;
  }
}

class Game {
  constructor() {
    this.input = new InputController();
    this.loop = this.loop.bind(this);
    this.lastTs = 0;
    this.reset(true);

    startBtn.addEventListener("click", () => this.start());
    pauseBtn.addEventListener("click", () => this.togglePause());
  }

  reset(showIntro) {
    const bounds = this.bounds;
    this.player = new PlayerTank((bounds.minX + bounds.maxX) / 2, bounds.maxY - 80);
    this.enemies = [];
    this.playerBullets = [];
    this.enemyBullets = [];
    this.explosions = [];
    this.activeTelegraphs = [];
    this.wave = 0;
    this.score = 0;
    this.isGameOver = false;
    this.waitingForNextWave = true;
    this.nextWaveTimer = 0.2;
    this.enemiesRemaining = 0;
    this.spawnCooldown = 0;
    this.obstacles = this.buildObstacles();
    this.highscore = Number(localStorage.getItem("tankbattle_highscore") || 0);
    highscoreEl.textContent = this.highscore;
    this.running = false;
    this.paused = false;
    pauseBtn.textContent = "暂停";
    if (showIntro) {
      this.overlayVisible("坦克大战", "点击“开始游戏”进入战场");
    } else {
      this.hideOverlay();
    }
    this.updateHUD();
  }

  get bounds() {
    const pad = GAME_CONFIG.arenaPadding;
    const width = canvas.width / DPR;
    const height = canvas.height / DPR;
    return {
      minX: pad,
      maxX: width - pad,
      minY: pad,
      maxY: height - pad,
    };
  }

  overlayVisible(title, message) {
    overlay.classList.remove("hidden");
    overlayTitle.textContent = title;
    overlayMessage.textContent = message;
  }

  hideOverlay() {
    overlay.classList.add("hidden");
  }

  start() {
    this.reset(false);
    this.running = true;
    this.paused = false;
    this.lastTs = performance.now();
    requestAnimationFrame(this.loop);
  }

  togglePause() {
    if (!this.running || this.isGameOver) return;
    this.paused = !this.paused;
    pauseBtn.textContent = this.paused ? "继续" : "暂停";
    if (!this.paused) {
      this.hideOverlay();
      this.lastTs = performance.now();
      requestAnimationFrame(this.loop);
    } else {
      this.overlayVisible("暂停", "点击“继续”返回战斗");
    }
  }

  loop(ts) {
    if (!this.running || this.paused) return;
    const dt = Math.min((ts - this.lastTs) / 1000, 0.033);
    this.lastTs = ts;
    this.update(dt);
    this.render();
    requestAnimationFrame(this.loop);
  }

  update(dt) {
    const bounds = this.bounds;
    this.player.update(dt);
    this.player.handleInput(this.input, dt, bounds, this.obstacles);
    this.handlePlayerFire();

    this.enemies.forEach((enemy) => {
      enemy.update(dt);
      enemy.updateAI(this.player, dt, bounds, this.obstacles);
      if (enemy.readyToFire()) {
        this.enemyBullets.push(enemy.fire(enemy.turretAngle));
      }
    });

    this.manageWaves(dt);
    this.updateTelegraphs(dt);

    this.updateBullets(dt, bounds);
    this.updateExplosions(dt);
    this.handleCollisions();
    this.handleBulletObstacles();

    this.enemies = this.enemies.filter((e) => e.health > 0);

    this.updateHUD();
  }

  manageWaves(dt) {
    if (this.waitingForNextWave) {
      this.nextWaveTimer -= dt;
      if (this.nextWaveTimer <= 0) {
        this.waitingForNextWave = false;
        this.beginWave();
      }
      return;
    }

    if (this.enemiesRemaining > 0) {
      this.spawnCooldown -= dt;
      const concurrent = this.enemies.length + this.activeTelegraphs.length;
      if (this.spawnCooldown <= 0 && concurrent < GAME_CONFIG.spawn.maxConcurrent) {
        const position = this.randomSpawnPoint();
        const duration = GAME_CONFIG.spawn.telegraphDuration;
        this.activeTelegraphs.push({ x: position.x, y: position.y, timer: duration, duration, progress: 1 });
        this.enemiesRemaining--;
        this.spawnCooldown = GAME_CONFIG.spawn.interval;
      }
    }

    if (
      this.enemiesRemaining === 0 &&
      this.enemies.length === 0 &&
      this.activeTelegraphs.length === 0
    ) {
      this.waitingForNextWave = true;
      const { min, max } = GAME_CONFIG.spawn.nextWaveDelay;
      this.nextWaveTimer = randRange(min, max);
    }
  }

  beginWave() {
    const spawnCfg = GAME_CONFIG.spawn;
    this.wave++;
    this.enemiesRemaining = Math.min(
      spawnCfg.waveEnemyBase + this.wave * spawnCfg.waveEnemyGrowth,
      spawnCfg.maxEnemiesPerWave,
    );
    this.spawnCooldown = 0.3;
  }

  updateTelegraphs(dt) {
    if (this.activeTelegraphs.length === 0) return;
    this.activeTelegraphs.forEach((telegraph) => {
      telegraph.timer -= dt;
    });
    this.activeTelegraphs = this.activeTelegraphs.filter((telegraph) => {
      if (telegraph.timer <= 0) {
        this.enemies.push(new EnemyTank(telegraph.x, telegraph.y, this.wave));
        return false;
      }
      telegraph.progress = clamp(telegraph.timer / telegraph.duration, 0, 1);
      return true;
    });
  }

  handlePlayerFire() {
    if ((this.input.mouse.down || this.input.consumeFire()) && this.player.readyToFire()) {
      this.playerBullets.push(this.player.fire(this.player.turretAngle));
    }
  }

  randomSpawnPoint() {
    const bounds = this.bounds;
    const margin = 60;
    for (let attempt = 0; attempt < 30; attempt++) {
      const side = Math.random();
      let x;
      let y;
      if (side < 0.25) {
        x = randRange(bounds.minX + margin, bounds.maxX - margin);
        y = bounds.minY + margin;
      } else if (side < 0.5) {
        x = bounds.minX + margin;
        y = randRange(bounds.minY + margin, bounds.maxY - margin);
      } else if (side < 0.75) {
        x = bounds.maxX - margin;
        y = randRange(bounds.minY + margin, bounds.maxY - margin);
      } else {
        x = randRange(bounds.minX + margin, bounds.maxX - margin);
        y = bounds.maxY - margin;
      }
      const dummy = { x, y, size: GAME_CONFIG.enemy.size };
      if (!tankHitsObstacles(dummy, this.obstacles)) {
        return { x, y };
      }
    }
    return { x: (bounds.minX + bounds.maxX) / 2, y: bounds.minY + margin };
  }

  updateBullets(dt, bounds) {
    const outOfBounds = (b) =>
      b.x < bounds.minX - 20 ||
      b.x > bounds.maxX + 20 ||
      b.y < bounds.minY - 20 ||
      b.y > bounds.maxY + 20;

    this.playerBullets.forEach((b) => b.update(dt));
    this.enemyBullets.forEach((b) => b.update(dt));

    this.playerBullets = this.playerBullets.filter((b) => !outOfBounds(b));
    this.enemyBullets = this.enemyBullets.filter((b) => !outOfBounds(b));
  }

  updateExplosions(dt) {
    this.explosions.forEach((explosion) => explosion.update(dt));
    this.explosions = this.explosions.filter((e) => e.alive);
  }

  handleCollisions() {
    for (const bullet of this.playerBullets) {
      for (const enemy of this.enemies) {
        if (this.circleSquareCollision(bullet, enemy)) {
          bullet.alive = false;
          enemy.health -= 100;
          this.score += 100;
          this.explosions.push(new Explosion(enemy.x, enemy.y));
        }
      }
    }
    this.playerBullets = this.playerBullets.filter((b) => b.alive);

    for (const bullet of this.enemyBullets) {
      if (this.circleSquareCollision(bullet, this.player)) {
        bullet.alive = false;
        this.player.health -= 50;
        this.explosions.push(new Explosion(this.player.x, this.player.y));
        if (this.player.health <= 0) {
          this.player.lives -= 1;
          this.player.health = 100;
          if (this.player.lives <= 0) {
            this.gameOver();
            return;
          }
        }
      }
    }
    this.enemyBullets = this.enemyBullets.filter((b) => b.alive);
  }

  handleBulletObstacles() {
    const destroyer = (bullet) => {
      for (const obstacle of this.obstacles) {
        if (obstacle.intersectsCircle(bullet)) {
          bullet.alive = false;
          this.explosions.push(new Explosion(bullet.x, bullet.y));
          break;
        }
      }
    };
    this.playerBullets.forEach(destroyer);
    this.enemyBullets.forEach(destroyer);
    this.playerBullets = this.playerBullets.filter((b) => b.alive);
    this.enemyBullets = this.enemyBullets.filter((b) => b.alive);
  }

  circleSquareCollision(circle, tank) {
    const half = tank.size / 2;
    const closestX = clamp(circle.x, tank.x - half, tank.x + half);
    const closestY = clamp(circle.y, tank.y - half, tank.y + half);
    const dx = circle.x - closestX;
    const dy = circle.y - closestY;
    return dx * dx + dy * dy < circle.radius * circle.radius;
  }

  render() {
    ctx.clearRect(0, 0, canvas.width / DPR, canvas.height / DPR);
    this.drawGrid();
    this.drawTelegraphs();
    this.obstacles.forEach((obstacle) => obstacle.draw(ctx));
    this.player.draw(ctx);
    this.enemies.forEach((enemy) => enemy.draw(ctx));
    this.playerBullets.forEach((b) => b.draw(ctx));
    this.enemyBullets.forEach((b) => b.draw(ctx));
    this.explosions.forEach((e) => e.draw(ctx));
    this.drawBounds();
  }

  drawGrid() {
    const width = canvas.width / DPR;
    const height = canvas.height / DPR;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    ctx.lineWidth = 1;
    const spacing = 40;
    for (let x = 0; x < width; x += spacing) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += spacing) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawTelegraphs() {
    if (this.activeTelegraphs.length === 0) return;
    ctx.save();
    this.activeTelegraphs.forEach((telegraph) => {
      const progress = telegraph.progress ?? telegraph.timer / telegraph.duration;
      const radius = 18 + (1 - progress) * 38;
      const alpha = 0.25 + 0.6 * progress;
      ctx.strokeStyle = `rgba(255, 214, 120, ${alpha})`;
      ctx.lineWidth = 2 + (1 - progress) * 3;
      ctx.beginPath();
      ctx.arc(telegraph.x, telegraph.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(telegraph.x, telegraph.y, radius * 0.4, 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.restore();
  }

  drawBounds() {
    const bounds = this.bounds;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.setLineDash([8, 8]);
    ctx.strokeRect(bounds.minX, bounds.minY, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
    ctx.restore();
  }

  updateHUD() {
    scoreEl.textContent = this.score.toString();
    waveEl.textContent = this.wave.toString();
    livesEl.textContent = this.player?.lives ?? 0;
  }

  buildObstacles() {
    const { minX, maxX, minY, maxY } = this.bounds;
    const width = maxX - minX;
    const height = maxY - minY;
    return [
      new Obstacle(minX + width * 0.1, minY + height * 0.28, 150, 24),
      new Obstacle(minX + width * 0.32, minY + height * 0.2, 90, 22),
      new Obstacle((minX + maxX) / 2 - 170, minY + height * 0.48, 120, 26),
      new Obstacle((minX + maxX) / 2 + 60, minY + height * 0.52, 150, 22),
      new Obstacle(minX + width * 0.18, maxY - height * 0.34, 100, 24),
      new Obstacle(maxX - width * 0.45, maxY - height * 0.25, 110, 22),
      new Obstacle(maxX - width * 0.2, minY + height * 0.33, 160, 24),
      new Obstacle(maxX - width * 0.18, maxY - height * 0.45, 90, 22),
    ];
  }

  handleResize() {
    if (!this.player) return;
    const bounds = this.bounds;
    this.player.x = clamp(this.player.x, bounds.minX, bounds.maxX);
    this.player.y = clamp(this.player.y, bounds.minY, bounds.maxY);
    this.obstacles = this.buildObstacles();
  }

  gameOver() {
    this.running = false;
    this.isGameOver = true;
    this.overlayVisible("战斗失败", `最终得分：${this.score}`);
    if (this.score > this.highscore) {
      localStorage.setItem("tankbattle_highscore", this.score.toString());
      highscoreEl.textContent = this.score;
    }
  }
}

window.game = new Game();
window.game.render();

