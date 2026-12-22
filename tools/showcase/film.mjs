// Tournage de la vidéo de présentation, image par image : l'horloge de la page est avancée de 1/30 s
// entre deux captures, donc la vidéo est parfaitement fluide (30 i/s) quel que soit le PC qui la tourne,
// et chaque clic est noté à l'image près (son synchronisé).
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';

const URL = process.env.URL || 'http://127.0.0.1:4173/?vitrine';
const FPS = 30, DT = 1000 / FPS;
const events = []; let frame = 0;
const mark = (type, label) => events.push({ type, t: frame / FPS, ...(label ? { label } : {}) });

const browser = await chromium.launch({ args: ['--disable-smooth-scrolling', '--hide-scrollbars', '--force-device-scale-factor=1'] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
await ctx.addInitScript(() => {
  // Animations en JavaScript (pas d'animations matérielles) : elles suivent l'horloge de la page, image par image.
  delete Element.prototype.animate;
  localStorage.setItem('pulse-guest', '1'); localStorage.setItem('pulse-steam-asked', '1');
  // Curseur de présentation, animé par l'horloge de la page (donc fluide image par image)
  addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = `*{cursor:none!important}#vc{position:fixed;z-index:99999;left:-50px;top:-50px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:#fff;box-shadow:0 0 0 6px rgba(255,255,255,.2),0 6px 22px rgba(0,0,0,.6);pointer-events:none}
      .vr{position:fixed;z-index:99998;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:2px solid #fff;pointer-events:none}`;
    document.head.appendChild(st);
    const c = document.createElement('div'); c.id = 'vc'; document.body.appendChild(c);
    let x = -50, y = -50, down = 0;
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; c.style.left = x + 'px'; c.style.top = y + 'px'; }, true);
    addEventListener('mousedown', () => {
      down = performance.now();
      const r = document.createElement('div'); r.className = 'vr'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.appendChild(r);
      const t0 = performance.now();
      const tick = () => { const k = Math.min(1, (performance.now() - t0) / 450); r.style.transform = `scale(${1 + k * 3.4})`; r.style.opacity = String(1 - k); if (k < 1) requestAnimationFrame(tick); else r.remove(); };
      requestAnimationFrame(tick);
    }, true);
    const pulse = () => { const k = Math.min(1, (performance.now() - down) / 160); c.style.transform = `scale(${k < 1 ? 0.75 + 0.25 * k : 1})`; requestAnimationFrame(pulse); };
    requestAnimationFrame(pulse);
  });
});
const page = await ctx.newPage();
await page.clock.install();
await page.goto(URL);
// Chargement : on laisse passer le temps (réel et de la page) jusqu'à ce que tout soit là
for (let i = 0; i < 60; i++) { await page.clock.runFor(100); await page.waitForTimeout(50); }
await page.waitForSelector('.recent', { timeout: 30000 });
await page.evaluate(() => Promise.all([...document.images].map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 4000); }))));
for (let i = 0; i < 20; i++) { await page.clock.runFor(100); await page.waitForTimeout(30); }

const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '15', '-pix_fmt', 'yuv420p', 'film.mp4'], { stdio: ['pipe', 'inherit', 'inherit'] });
async function step(n = 1) {
  for (let i = 0; i < n; i++) {
    await page.clock.runFor(DT);
    const jpg = await page.screenshot({ type: 'jpeg', quality: 92 });
    if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r));
    frame++;
  }
}
const sec = (s) => Math.round(s * FPS);
const m = page.mouse;
let cx = 1700, cy = 950;
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
async function move(x, y, s = 0.6) {
  const n = Math.max(2, sec(s)), x0 = cx, y0 = cy;
  for (let i = 1; i <= n; i++) { const e = ease(i / n); await m.move(x0 + (x - x0) * e, y0 + (y - y0) * e); await step(); }
  cx = x; cy = y;
}
async function click(type = 'click') { mark(type); await m.down(); await step(2); await m.up(); await step(); }
async function rightClick() { mark('click'); await m.down({ button: 'right' }); await step(1); await m.up({ button: 'right' }); await step(); }
async function at(locator, dx = 0.5, dy = 0.5) { const b = await locator.boundingBox({ timeout: 8000 }).catch(async (e) => { await page.screenshot({ path: 'erreur.png' }); throw e; }); if (!b) throw Error('introuvable : ' + locator); return [b.x + b.width * dx, b.y + b.height * dy]; }
async function go(locator, s = 0.55, type = 'click') { const [x, y] = await at(locator); await move(x, y, s); await step(3); await click(type); }
async function wheel(total, s) { const n = sec(s); for (let i = 0; i < n; i++) { const k = Math.sin(Math.PI * (i + 0.5) / n); await m.wheel(0, (total / n) * k * Math.PI / 2); await step(); } }
const hold = (s) => step(sec(s));
const scene = (label) => mark('scene', label);

await m.move(cx, cy); await step(3);
mark('start');

// 1. Accueil
scene('Ton jeu le plus joué, en grand dès l’ouverture');
await hold(1.4);
await go(page.locator('.recent').nth(1), 0.7); await hold(1.1);
await go(page.locator('.recent').nth(3), 0.45); await hold(1.1);

// 2. Bibliothèque
scene('Tous tes jeux, de toutes tes boutiques, au même endroit');
await move(960, 600, 0.4); mark('whoosh'); await wheel(1100, 1.0); await hold(0.6);
for (const n of [0, 3, 4, 13]) { await move(...(await at(page.locator('.card').nth(n))), 0.32); await step(4); }
scene('Filtre par boutique en un clic');
await go(page.locator('.fchip', { hasText: 'Epic' }).first(), 0.5); await hold(0.9);
await go(page.locator('.fchip', { hasText: 'Ubisoft' }).first(), 0.35); await hold(0.9);
await go(page.locator('.fchip', { hasText: 'Tout' }).first(), 0.35); await hold(0.6);

// 3. Clic droit
scene('Clic droit : jouer, installer, favori, choisir la boutique');
await move(...(await at(page.locator('.card', { hasText: 'Rocket' }).first())), 0.5); await step(3); await rightClick(); await hold(1.6);
await page.keyboard.press('Escape'); await step(4);

// 4. Fiche d'un jeu
scene('Chaque jeu en grand : description, avis Steam, infos');
await go(page.locator('.card', { hasText: 'Hades' }).first(), 0.55, 'open'); await hold(1.6);
await move(1100, 700, 0.3); mark('whoosh'); await wheel(900, 0.9); await hold(1.6);
await wheel(-900, 0.6); await step(6);
await go(page.locator('.rail-btn[aria-label="Bibliothèque"]'), 0.5); await hold(1.3);

// 5. Choix de la boutique
scene('Rocket League sur Steam et Epic ? Choisis qui le lance');
await go(page.locator('.card', { hasText: 'Rocket' }).first(), 0.5, 'open'); await hold(1.2);
await go(page.locator('.var-pill').last(), 0.5); await hold(0.8);
await go(page.locator('.var-menu .menu-item', { hasText: 'Epic' }).first(), 0.4); await hold(1.2);
await go(page.locator('.rail-btn[aria-label="Bibliothèque"]'), 0.5); await hold(1.3);

// 6. Installation
scene('Installe sans ouvrir Steam ni Epic, suis tout ici');
await go(page.locator('.card', { hasText: "Baldur" }).first(), 0.5, 'open'); await hold(1.0);
await go(page.locator('.btn-play', { hasText: 'Installer' }).last(), 0.5); await hold(0.8);
await go(page.locator('.modal .btn-play').first(), 0.6); await hold(2.4);
await go(page.locator('.dl-pill').first(), 0.6); await hold(1.6);
await page.keyboard.press('Escape'); await move(1300, 38, 0.3); await m.down(); await m.up(); await step(4);

// 7. Magasin
scene('Le magasin Steam intégré : ventes, promos, sorties attendues');
await go(page.locator('.rail-btn[aria-label="Magasin"]'), 0.6, 'open'); await hold(1.6);
const arrow = page.locator('.s-arrow.r').first();
if (await arrow.count()) { await go(arrow, 0.6); await hold(1.0); }
await move(960, 700, 0.3); mark('whoosh'); await wheel(700, 0.8); await hold(0.6);
await go(page.locator('.s-card').nth(1), 0.5, 'open'); await hold(1.8);
await move(1100, 700, 0.3); mark('whoosh'); await wheel(800, 0.8); await hold(1.2);

// 8. Amis
scene('Tes amis Steam : qui joue à quoi, rejoins-les');
await go(page.locator('.rail-btn[aria-label="Amis"]'), 0.6, 'open'); await hold(2.0);

// 9. Recherche et lancement
scene('Ctrl K : trouve et lance n’importe quel jeu');
mark('open'); await page.keyboard.press('Control+k'); await step(8);
for (const ch of 'elden') { mark('key'); await page.keyboard.type(ch); await step(3); }
await hold(0.6); mark('open'); await page.keyboard.press('Enter'); await hold(1.4);
scene('Lance. Joue.');
await go(page.locator('.btn-play', { hasText: 'Jouer' }).last(), 0.6, 'play'); await hold(2.2);

mark('end');
ff.stdin.end(); await new Promise((r) => ff.on('close', r));
await writeFile('events.json', JSON.stringify(events));
await browser.close();
console.log('tournage fini :', frame, 'images,', (frame / FPS).toFixed(1), 's');
