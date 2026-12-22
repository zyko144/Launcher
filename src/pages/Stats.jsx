import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { GameArt } from '../ui/GameArt.jsx';
import { playtime, relative } from '../format.js';

const BLUE = '#4da3ff';
const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

// Série en cours (jusqu'à aujourd'hui ou hier) et record, à partir des jours joués.
function streaks(days) {
  const has = (d) => (days[day(d)] || 0) > 0;
  let cur = 0;
  const d = new Date();
  if (!has(d)) d.setDate(d.getDate() - 1);
  while (has(d)) { cur++; d.setDate(d.getDate() - 1); }
  let best = 0, run = 0, prev = null;
  for (const k of Object.keys(days).filter((k) => days[k] > 0).sort()) {
    const t = new Date(`${k}T12:00:00`);
    run = prev && (t - prev) / 864e5 < 1.5 ? run + 1 : 1;
    best = Math.max(best, run); prev = t;
  }
  return { cur, best: Math.max(best, cur) };
}

// Intensité du blanc : plus un jeu (ou un jour) est joué, plus il est blanc.
const white = (v, max) => `rgba(255,255,255,${(0.2 + 0.75 * Math.pow(v / (max || 1), 0.7)).toFixed(2)})`;

function Donut({ games, total, size = 190 }) {
  const sw = 13, r = size / 2 - sw / 2 - 2, c = size / 2, circ = 2 * Math.PI * r, gap = 6;
  const sum = games.reduce((a, g) => a + g.playtime, 0) || 1;
  let off = 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Part de chaque jeu dans ton temps de jeu">
      <circle cx={c} cy={c} r={r} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth={sw} />
      {games.map((g, i) => {
        const len = Math.max(1, (circ * g.playtime) / sum - gap - sw);
        const el = (
          <circle key={g.key} cx={c} cy={c} r={r} fill="none" stroke={i === 0 ? BLUE : white(g.playtime, games[0].playtime)} strokeWidth={sw} strokeLinecap="round"
            strokeDasharray={`${len} ${circ}`} strokeDashoffset={-(off + sw / 2)} transform={`rotate(-90 ${c} ${c})`}>
            <title>{`${g.title} · ${playtime(g.playtime)}`}</title>
          </circle>
        );
        off += (circ * g.playtime) / sum;
        return el;
      })}
      <text x={c} y={c + 4} textAnchor="middle" className="st-big" fontSize={size / 7.5}>{playtime(total)}</text>
      <text x={c} y={c + size / 8 + 4} textAnchor="middle" fill="rgba(245,247,250,0.55)" fontSize="12">au total</text>
    </svg>
  );
}

function Month({ days }) {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const n = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const vals = Array.from({ length: n }, (_, i) => days[day(new Date(now.getFullYear(), now.getMonth(), i + 1))] || 0);
  const max = Math.max(60, ...vals);
  return (
    <div>
      <p className="lb">{MONTHS[now.getMonth()]}</p>
      <div className="st-cal">
        {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => <span key={i} className="st-dow">{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <i key={`x${i}`} />)}
        {vals.map((v, i) => (
          <span key={i} className={`st-day ${i + 1 === now.getDate() ? 'today' : ''} ${v / max > 0.55 ? 'dark' : ''}`} style={v ? { background: white(v, max) } : undefined} title={v ? `${i + 1} : ${playtime(v)}` : undefined}>{i + 1}</span>
        ))}
      </div>
    </div>
  );
}

export function Stats({ games, openGame }) {
  const [st, setSt] = useState({ days: {}, sessions: {}, longest: {} });
  useEffect(() => { api.playStats().then((s) => s && setSt(s)).catch(() => {}); }, []);
  const played = useMemo(() => games.filter((g) => g.playtime > 0).sort((a, b) => b.playtime - a.playtime), [games]);
  const total = played.reduce((a, g) => a + g.playtime, 0);
  const top = played[0];
  const top5 = played.slice(0, 5);
  const recent = useMemo(() => played.filter((g) => g.lastPlayed).sort((a, b) => (b.lastPlayed > a.lastPlayed ? 1 : -1)).slice(0, 3), [played]);
  const { cur, best } = streaks(st.days || {});

  if (!top) return (
    <div className="page-scroll"><div className="lib-head"><h1>Statistiques</h1></div><p className="muted">Lance un jeu depuis Pulse : tes statistiques apparaîtront ici.</p></div>
  );
  return (
    <div className="page-scroll">
      <div className="lib-head"><h1>Statistiques</h1></div>
      <div className="st-bento">
        <section className="st-card st-hero">
          <button className="st-cover" onClick={() => openGame(top)} aria-label={`Ouvrir ${top.title}`}><GameArt game={top} kind="cover" /></button>
          <div className="st-hero-txt">
            <p className="lb" style={{ color: BLUE }}>Jeu n°1</p>
            <h2>{top.title}</h2>
            <span className="muted">{playtime(top.playtime)} · {Math.round((top.playtime / total) * 100)} % de ton temps de jeu</span>
            <div className="st-mini">
              <div><small>Sessions</small><b>{st.sessions[top.key] || '—'}</b></div>
              <div><small>Plus longue</small><b>{st.longest[top.key] ? playtime(st.longest[top.key]) : '—'}</b></div>
              <div><small>Dernière</small><b>{relative(top.lastPlayed) || '—'}</b></div>
              <div><small>Jeux joués</small><b>{played.length}</b></div>
            </div>
          </div>
        </section>
        <section className="st-card st-donut"><p className="lb">Répartition</p><div className="st-center"><Donut games={top5} total={total} /></div></section>
        <section className="st-card"><p className="lb">Série</p><span className="st-big" style={{ color: BLUE }}>{cur} jour{cur > 1 ? 's' : ''}</span><span className="muted small">record : {best}</span></section>
        <section className="st-card"><p className="lb">Temps de jeu</p><span className="st-big">{playtime(total)}</span><span className="muted small">sur {played.length} jeux</span></section>
        <section className="st-card st-wide">
          <p className="lb">Les plus joués</p>
          <div className="st-bars">
            {top5.map((g, i) => (
              <button key={g.key} className="st-col" onClick={() => openGame(g)} aria-label={`${g.title}, ${playtime(g.playtime)}`}>
                <span className="small" style={{ color: i === 0 ? '#cfe5ff' : undefined }}>{playtime(g.playtime)}</span>
                <span className="st-track"><i style={{ height: `${Math.max(8, (g.playtime / top.playtime) * 100)}%`, background: i === 0 ? BLUE : white(g.playtime, top.playtime) }} /></span>
                <span className="st-jk"><GameArt game={g} kind="cover" fontSize={11} /></span>
              </button>
            ))}
          </div>
        </section>
        <section className="st-card st-wide st-split">
          <Month days={st.days || {}} />
          <div className="st-recent">
            <p className="lb">Récents</p>
            {recent.map((g) => (
              <button key={g.key} className="st-row" onClick={() => openGame(g)}>
                <span className="st-jk sm"><GameArt game={g} kind="cover" fontSize={7} /></span>
                <span className="st-row-txt"><span className="st-row-top"><b>{g.title}</b><span className="muted">{playtime(g.playtime)}</span></span>
                  <span className="st-line"><i style={{ width: `${(g.playtime / top.playtime) * 100}%`, background: g.key === top.key ? BLUE : white(g.playtime, top.playtime) }} /></span></span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
