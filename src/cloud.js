// Compte Pulse (Supabase) : connexion, profil, synchronisation du temps de jeu et des favoris.
import { createClient } from '@supabase/supabase-js';

const URL = 'https://cscjcaypqmhbetrzgojb.supabase.co';
const KEY = 'sb_publishable_a4awaLwjPBay5Gc0P71pAw_oyXQGPMl';

export const supabase = createClient(URL, KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'pulse-auth', detectSessionInUrl: false },
});

export async function loadProfile(user) {
  const { data } = await supabase.from('pulse_profiles').select('*').eq('id', user.id).maybeSingle();
  if (data) return data;
  const username = (user.user_metadata && user.user_metadata.username) || (user.email || 'joueur').split('@')[0].slice(0, 24);
  const hue = Math.floor(Math.random() * 360);
  const row = { id: user.id, username: username.length >= 2 ? username : `${username}00`, avatar_hue: hue };
  const ins = await supabase.from('pulse_profiles').insert(row).select().maybeSingle();
  if (ins.error) {
    const retry = { ...row, username: `${row.username.slice(0, 18)}${Math.floor(Math.random() * 9000 + 1000)}` };
    const r2 = await supabase.from('pulse_profiles').insert(retry).select().maybeSingle();
    return r2.data || retry;
  }
  return ins.data || row;
}

export async function pullLibrary(userId) {
  const { data } = await supabase.from('pulse_library').select('game_key,playtime_minutes,last_played,favorite').eq('user_id', userId).limit(5000);
  return data || [];
}

export async function pushLibrary(userId, games) {
  const rows = games
    .filter((g) => g.playtime > 0 || g.favorite || g.lastPlayed)
    .map((g) => ({
      user_id: userId, game_key: g.key, title: g.title.slice(0, 300), platform: g.platform,
      playtime_minutes: Math.round(g.playtime || 0), last_played: g.lastPlayed, favorite: !!g.favorite, updated_at: new Date().toISOString(),
    }));
  for (let i = 0; i < rows.length; i += 400) {
    await supabase.from('pulse_library').upsert(rows.slice(i, i + 400), { onConflict: 'user_id,game_key' });
  }
}
