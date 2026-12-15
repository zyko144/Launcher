// Messages d'erreur courts et clairs, quel que soit le problème technique derrière.
export function simpleError(e) {
  const m = String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  if (/error sending request|dns error|timed out|timeout|connection (refused|reset|closed|error|failed)|connect error|network|failed to fetch|offline/i.test(m) && !/connecte-toi|connecter/i.test(m)) return 'Erreur de connexion.';
  if (/^private$/.test(m)) return 'Ton profil Steam est privé.';
  if (/Steam a répondu/.test(m)) return 'Erreur de connexion à Steam.';
  if (/space|espace|disk full|plus de place/i.test(m)) return 'Plus assez de place sur le disque.';
  if (m.length > 120) return 'Une erreur est survenue.';
  return m || 'Une erreur est survenue.';
}
