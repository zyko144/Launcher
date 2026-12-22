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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Réglages de Pulse gardés dans le compte (fichier privé du joueur) : retrouvés sur un autre PC.
const SETTINGS_FILE = (uid) => `${uid}/_reglages.json`;
export async function pullSettings(uid) {
  const { data, error } = await supabase.storage.from('pulse-saves').download(SETTINGS_FILE(uid));
  if (error || !data) return null;
  try { return JSON.parse(await data.text()); } catch { return null; }
}
export async function pushSettings(uid, value) {
  const body = new Blob([JSON.stringify(value)], { type: 'application/json' });
  await supabase.storage.from('pulse-saves').upload(SETTINGS_FILE(uid), body, { upsert: true, contentType: 'application/json', cacheControl: '0' });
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
  if (!me || !UUID.test(String(friendId))) return [];
  const { data, error } = await supabase.from('pulse_messages').select('id,from_id,body,created_at')
    .or(`and(from_id.eq.${me},to_id.eq.${friendId}),and(from_id.eq.${friendId},to_id.eq.${me})`).order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  await supabase.from('pulse_messages').update({ read: true }).eq('from_id', friendId).eq('to_id', me).eq('read', false);
  return (data || []).reverse().map((m) => ({ ...m, mine: m.from_id === me }));
}
export async function pulseSend(friendId, body) {
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) throw new Error('Connecte-toi à ton compte Pulse.');
  if (!UUID.test(String(friendId))) throw new Error('Ami introuvable.');
  const { error } = await supabase.from('pulse_messages').insert({ from_id: s.session.user.id, to_id: friendId, body: body.slice(0, 2000) });
  if (error) throw error;
}

// Photo de profil : redimensionnée (256 px) puis envoyée sur le compte Pulse. Les GIF gardent leur animation.
function toJpeg(img, size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const k = Math.max(size / img.width, size / img.height);
  const w = img.width * k, h = img.height * k;
  c.getContext('2d').drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}
export async function setAvatar(file) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Choisis une image PNG, JPG, WEBP ou GIF.');
  if (file.size > 3 * 1024 * 1024) throw new Error('Image trop lourde (3 Mo maximum).');
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) throw new Error('Connecte-toi à ton compte Pulse.');
  const img = await createImageBitmap(file);
  const jpeg = await toJpeg(img, 256);
  const gif = file.type === 'image/gif';
  const body = gif ? file : jpeg;
  const path = `${s.session.user.id}/avatar.${gif ? 'gif' : 'jpg'}`;
  const up = await supabase.storage.from('pulse-avatars').upload(path, body, { upsert: true, contentType: gif ? 'image/gif' : 'image/jpeg', cacheControl: '60' });
  if (up.error) throw new Error("L'envoi de l'image a échoué.");
  const url = `${supabase.storage.from('pulse-avatars').getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
  const { data, error } = await supabase.from('pulse_profiles').update({ avatar_url: url }).eq('id', s.session.user.id).select().maybeSingle();
  if (error) throw new Error("L'enregistrement de la photo a échoué.");
  // Version JPEG (base64) pour l'appliquer aussi sur Steam.
  const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(jpeg); });
  return { profile: data, jpeg: b64 };
}
export async function clearAvatar() {
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) return null;
  const { data } = await supabase.from('pulse_profiles').update({ avatar_url: null }).eq('id', s.session.user.id).select().maybeSingle();
  return data;
}

// Photo Steam reprise telle quelle (lien Steam) : seulement si le profil n'a pas déjà une photo.
export async function useSteamAvatar(url, force = false) {
  const { data: s } = await supabase.auth.getSession();
  if (!s.session || !url) return null;
  let q = supabase.from('pulse_profiles').update({ avatar_url: url }).eq('id', s.session.user.id);
  if (!force) q = q.is('avatar_url', null);
  const { data } = await q.select().maybeSingle();
  return data;
}
