// Tournage de la vidéo de présentation : Pulse (aperçu web + vraies images) piloté avec un curseur visible,
// filmé en 1920x1080 par ffmpeg sur l'écran virtuel. Chaque clic et transition est noté pour le son.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';

const URL = 'http://127.0.0.1:4173/?vitrine';
const events = [];
let t0 = 0;
const mark = (type) => events.push({ type, t: (Date.now() - t0) / 1000 });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Fenêtre « application » en plein écran : ni onglets ni barre d'adresse à l'image.
const ctx = await chromium.launchPersistentContext('/tmp/vitrine-profil', { headless: false, viewport: null, ignoreDefaultArgs: ['--enable-automation'],
  args: [`--app=${URL}`, '--test-type', '--start-fullscreen', '--window-position=0,0', '--window-size=1920,1080', '--disable-infobars', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--disable-features=Translate'] });
await ctx.addInitScript(() => {
  localStorage.setItem('pulse-guest', '1'); localStorage.setItem('pulse-steam-asked', '1');
  // Curseur de présentation : point blanc avec halo, onde au clic
  addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = `*{cursor:none!important}#vc{position:fixed;z-index:99999;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:#fff;box-shadow:0 0 0 6px rgba(255,255,255,.18),0 6px 22px rgba(0,0,0,.55);pointer-events:none;transition:transform .12s}
      #vc.d{transform:scale(.72)}.vr{position:fixed;z-index:99998;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:2px solid #fff;pointer-events:none;animation:vr .55s ease-out forwards}
      @keyframes vr{to{transform:scale(4.2);opacity:0}}`;
    document.head.appendChild(st);
    const c = document.createElement('div'); c.id = 'vc'; c.style.transform = 'translate(-100px,-100px)'; document.body.appendChild(c);
    let x = -100, y = -100;
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; c.style.left = x + 'px'; c.style.top = y + 'px'; c.style.transform = ''; }, true);
    addEventListener('mousedown', () => { c.classList.add('d'); const r = document.createElement('div'); r.className = 'vr'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 600); }, true);
    addEventListener('mouseup', () => c.classList.remove('d'), true);
  });
});
const page = ctx.pages()[0] ?? await ctx.newPage();
if (!page.url().includes('vitrine')) await page.goto(URL);
await page.reload();
await page.waitForSelector('.recent', { timeout: 30000 });
await page.evaluate(() => Promise.all([...document.images].map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r; }))));
await wait(2500);

const m = page.mouse;
let cx = 1500, cy = 900;
async function move(x, y, ms = 700) {
  const steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps, e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    await m.move(cx + (x - cx) * e, cy + (y - cy) * e); await wait(ms / steps);
  }
  cx = x; cy = y;
}
async function clickAt(x, y, ms = 650, type = 'click') { await move(x, y, ms); await wait(120); mark(type); await m.down(); await wait(70); await m.up(); }
async function center(sel, nth = 0) { const b = await page.locator(sel).nth(nth).boundingBox(); return b ? [b.x + b.width / 2, b.y + b.height / 2] : null; }
async function wheel(dy, n, gap = 45) { for (let i = 0; i < n; i++) { await m.wheel(0, dy); await wait(gap); } }

// Démarrage de l'enregistrement
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'x11grab', '-draw_mouse', '0', '-video_size', '1920x1080', '-framerate', '30', '-i', process.env.DISPLAY || ':99',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', 'film.mp4'], { stdio: ['pipe', 'inherit', 'inherit'] });
await wait(600); t0 = Date.now();
await m.move(cx, cy);
await wait(700);

// 1. Accueil : on passe d'un jeu à l'autre dans « Les plus joués »
for (const n of [1, 2, 3]) { const p = await center('.recent', n); if (p) { await clickAt(p[0], p[1], 750); await wait(1100); } }
// 2. Défilement vers la bibliothèque
await move(960, 600, 600); mark('whoosh'); await wheel(120, 14, 40); await wait(1400);
// 3. Survol de quelques jeux
for (const n of [0, 1, 2, 9]) { const p = await center('.card', n); if (p) { await move(p[0], p[1], 420); await wait(260); } }
// 4. Filtre Epic puis Tout
const chip = async (txt) => { const l = page.locator('.fchip', { hasText: txt }).first(); const b = await l.boundingBox(); if (b) await clickAt(b.x + b.width / 2, b.y + b.height / 2, 550); };
await chip('Epic'); await wait(900); await chip('Tout'); await wait(800);
// 5. Ouverture de Hades
const hades = page.locator('.card', { hasText: 'Hades' }).first();
const hb = await hades.boundingBox();
if (hb) { await move(hb.x + hb.width / 2, hb.y + hb.height / 2, 600); await wait(350); mark('open'); await m.down(); await wait(60); await m.up(); }
await wait(2000);
// 6. On descend dans la fiche (description, avis)
await move(1100, 640, 500); mark('whoosh'); await wheel(110, 12, 55); await wait(1600);
await wheel(-110, 12, 40); await wait(900);
// 7. Retour, puis recherche Ctrl+K
const back = await center('.back'); if (back) { await clickAt(back[0], back[1], 600, 'click'); await wait(1200); }
mark('open'); await page.keyboard.press('Control+k'); await wait(700);
for (const ch of 'rocket') { mark('key'); await page.keyboard.type(ch); await wait(90); }
await wait(700); mark('open'); await page.keyboard.press('Enter'); await wait(1900);
// 8. Lancement
const play = page.locator('.btn-play', { hasText: 'Jouer' }).first(); const pb = await play.boundingBox();
if (pb) { await clickAt(pb.x + pb.width / 2, pb.y + pb.height / 2, 700, 'play'); }
await wait(2200);

mark('end');
ff.stdin.write('q'); await new Promise((r) => ff.on('close', r));
await writeFile('events.json', JSON.stringify(events));
await ctx.close();
console.log('tournage fini', events.length, 'évènements');
