'use strict';
// Lancement et installation. Les boutiques à DRM (Steam, Epic…) doivent tourner pour que leurs jeux démarrent :
// Pulse les démarre en arrière-plan sans fenêtre (Steam -silent, Epic silent=true) puis lance le jeu.
// Les jeux GOG (sans DRM) sont lancés directement par leur exécutable.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function sh(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' }, (err, out) => resolve(err ? '' : out || ''));
  });
}

async function isRunning(imageName) {
  if (process.platform !== 'win32') return false;
  const out = await sh('tasklist', ['/FI', `IMAGENAME eq ${imageName}`, '/NH', '/FO', 'CSV']);
  return out.toLowerCase().includes(`"${imageName.toLowerCase()}"`);
}

// Chemins de tous les programmes en cours (pour savoir quand un jeu tourne).
async function runningPaths() {
  if (process.platform !== 'win32') return [];
  const out = await sh('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process | Where-Object { $_.Path } | ForEach-Object { $_.Path }']);
  return out.split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureSteamSilent(steamPath) {
  if (await isRunning('steam.exe')) return;
  const exe = steamPath ? path.join(steamPath, 'steam.exe') : null;
  if (!exe || !fs.existsSync(exe)) return;
  spawn(exe, ['-silent'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (let i = 0; i < 40; i++) { await wait(500); if (await isRunning('steam.exe')) break; }
  await wait(3500); // laisse Steam se connecter avant de lui envoyer le jeu
}

async function ensureEpicSilent() {
  if (await isRunning('EpicGamesLauncher.exe')) return;
  const candidates = [
    'C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe',
    'C:\\Program Files\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe',
  ];
  const exe = candidates.find((p) => fs.existsSync(p));
  if (!exe) return;
  spawn(exe, ['-silent'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (let i = 0; i < 30; i++) { await wait(500); if (await isRunning('EpicGamesLauncher.exe')) break; }
  await wait(2500);
}

// Plus gros .exe d'un dossier (hors installateurs) : pour les jeux déclarés sans exécutable.
function biggestExe(dir, depth = 2) {
  let best = null;
  const walk = (d, lvl) => {
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      const p = path.join(d, it.name);
      if (it.isDirectory()) { if (lvl < depth && !/^(redist|_commonredist|directx|vcredist|__installer|support)$/i.test(it.name)) walk(p, lvl + 1); continue; }
      if (!/\.exe$/i.test(it.name) || /(unins|setup|install|crash|report|redist|helper|launcherpatcher)/i.test(it.name)) continue;
      const size = fs.statSync(p).size;
      if (!best || size > best.size) best = { p, size };
    }
  };
  walk(dir, 0);
  return best && best.p;
}

class GameRunner {
  constructor({ openExternal, onState, onSession, log }) {
    this.openExternal = openExternal;
    this.onState = onState;
    this.onSession = onSession;
    this.log = log || (() => {});
    this.sessions = new Map();
  }

  async launch(game, ctx) {
    if (!game.launch) throw new Error(`Pas de moyen connu de lancer « ${game.title} ».`);
    this.onState(game.key, 'launching');
    const l = game.launch;
    if (l.type === 'steam') { await ensureSteamSilent(ctx.steamPath); await this.openExternal(l.target); }
    else if (l.type === 'epic') { await ensureEpicSilent(); await this.openExternal(l.target); }
    else if (l.type === 'uri') await this.openExternal(l.target);
    else if (l.type === 'exe' || l.type === 'folder-exe') {
      const exe = l.type === 'exe' ? l.target : biggestExe(l.target);
      if (!exe || !fs.existsSync(exe)) throw new Error(`Exécutable introuvable pour « ${game.title} ».`);
      spawn(exe, l.args || [], { cwd: l.cwd || path.dirname(exe), detached: true, stdio: 'ignore' }).unref();
    }
    this.track(game);
  }

  async install(game, ctx) {
    if (!game.install) throw new Error(`Installe « ${game.title} » depuis son launcher.`);
    if (game.install.type === 'steam') await ensureSteamSilent(ctx.steamPath);
    if (game.install.type === 'epic') await ensureEpicSilent();
    await this.openExternal(game.install.target);
  }

  // Le jeu tourne quand un programme de son dossier est ouvert ; le temps est compté jusqu'à sa fermeture.
  track(game) {
    if (!game.installDir || this.sessions.has(game.key) || process.platform !== 'win32') {
      setTimeout(() => this.onState(game.key, 'idle'), 15000);
      return;
    }
    const dir = path.normalize(game.installDir).toLowerCase().replace(/\\?$/, '\\');
    const s = { start: null, tries: 0 };
    this.sessions.set(game.key, s);
    const tick = async () => {
      const running = (await runningPaths()).some((p) => p.startsWith(dir));
      if (!s.start) {
        if (running) { s.start = Date.now(); this.onState(game.key, 'running'); }
        else if (++s.tries > 36) { this.sessions.delete(game.key); this.onState(game.key, 'idle'); return; } // 3 min sans démarrage
        return setTimeout(tick, 5000);
      }
      if (running) return setTimeout(tick, 10000);
      const minutes = Math.max(1, Math.round((Date.now() - s.start) / 60000));
      this.sessions.delete(game.key);
      this.onSession(game.key, minutes);
      this.onState(game.key, 'idle');
    };
    setTimeout(tick, 4000);
  }
}

module.exports = { GameRunner, biggestExe, isRunning };
