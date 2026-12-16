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
  const { data } = await supabase.from('pulse_library').select('game_key,playtime_minutes,pulse_minutes,last_played,favorite').eq('user_id', userId).limit(5000);
  return data || [];
}

export async function pushLibrary(userId, games) {
  const rows = games
    .filter((g) => g.tracked > 0 || g.favorite || g.lastPlayed)
    .map((g) => ({
      user_id: userId, game_key: g.key, title: g.title.slice(0, 300), platform: g.platform,
      playtime_minutes: Math.round(g.tracked || 0), pulse_minutes: Math.round(g.tracked || 0), last_played: g.lastPlayed, favorite: !!g.favorite, updated_at: new Date().toISOString(),
    }));
  for (let i = 0; i < rows.length; i += 400) {
    await supabase.from('pulse_library').upsert(rows.slice(i, i + 400), { onConflict: 'user_id,game_key' });
  }
}

// Inscription sans mail de confirmation (fonction Supabase pulse-signup) : le compte est créé déjà validé.
export async function signUpNoMail(email, password, username) {
  const r = await fetch(`${URL}/functions/v1/pulse-signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: KEY },
    body: JSON.stringify({ email, password, username }),
  });
  if (r.ok) return true;
  let code = 'failed';
  try { code = (await r.json()).error || code; } catch {}
  const msg = { exists: 'exists', email: "Cette adresse mail n'est pas valide.", password: 'Le mot de passe doit faire au moins 6 caractères.', username: 'Choisis un pseudo (2 caractères minimum).' }[code] || "L'inscription n'a pas marché, réessaie.";
  throw new Error(msg);
}

// Session pour les sauvegardes en ligne (envoyées par l'appli sur le stockage du compte).
export async function cloudArgs() {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  return s ? { url: URL, key: KEY, token: s.access_token, uid: s.user.id } : null;
}

// Amis Pulse : présence (« joue à … »), demandes par pseudo.
let playing = null;
export async function setPresence(game) {
  if (game !== undefined) playing = game;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;
  await supabase.from('pulse_presence').upsert({ user_id: data.session.user.id, game: playing ? playing.title : null, game_key: playing ? playing.key : null, updated_at: new Date().toISOString() });
}
export async function pulseFriends() {
  const { data, error } = await supabase.rpc('pulse_friends_list');
  if (error) throw error;
  return data || [];
}
export async function pulseFriendAdd(name) {
  const { data, error } = await supabase.rpc('pulse_friend_add', { name });
  if (error) throw error;
  return data;
}
export async function pulseFriendRespond(other, accept) {
  const { error } = await supabase.rpc('pulse_friend_respond', { other, accept });
  if (error) throw error;
}
export async function pulseMessages(friendId) {
  const { data: s } = await supabase.auth.getSession();
  const me = s.session && s.session.user.id;
  if (!me) return [];
  const { data, error } = await supabase.from('pulse_messages').select('id,from_id,body,created_at')
    .or(`and(from_id.eq.${me},to_id.eq.${friendId}),and(from_id.eq.${friendId},to_id.eq.${me})`).order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  await supabase.from('pulse_messages').update({ read: true }).eq('from_id', friendId).eq('to_id', me).eq('read', false);
  return (data || []).reverse().map((m) => ({ ...m, mine: m.from_id === me }));
}
export async function pulseSend(friendId, body) {
  const { data: s } = await supabase.auth.getSession();
  const { error } = await supabase.from('pulse_messages').insert({ from_id: s.session.user.id, to_id: friendId, body: body.slice(0, 2000) });
  if (error) throw error;
}
