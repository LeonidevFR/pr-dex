/**
 * Jeton porté par l'en-tête `Authorization: Bearer …`, ou null.
 *
 * La vérification JWT de la plateforme ne suffit pas : la clé `anon`, publique et présente
 * dans le bundle, est elle-même un JWT valide. Seul `auth.getUser()` dit si le jeton est la
 * session d'un joueur.
 */
export function bearerOf(req) {
  const header = req.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(\S+)$/i.exec(header)
  return match ? match[1] : null
}

/**
 * Identifiant du joueur connecté qui appelle la fonction, ou null si l'appel vient de la seule
 * clé `anon`, d'un jeton expiré ou de personne. `getUser` est `supabase.auth.getUser` : un jeton
 * `anon` n'a pas d'utilisateur et répond une erreur.
 */
export async function callerId(req, getUser) {
  const jwt = bearerOf(req)
  if (!jwt) return null
  try {
    const { data, error } = await getUser(jwt)
    return error ? null : data?.user?.id ?? null
  } catch {
    return null
  }
}

/** Un lancement de capture par minute au plus, toutes personnes confondues. */
export const DISPATCH_COOLDOWN_MS = 60_000

/**
 * Capture lancée depuis moins d'une minute et pas encore finie, ou null. Si elle existe, la
 * fonction ne relance rien : elle donne au front l'heure de cette capture pour qu'il la suive.
 * Une capture traite toutes les identités, celle d'un autre joueur sert donc aussi.
 */
export function recentRun(runs, now = Date.now()) {
  const recent = runs
    .filter((r) => r.status !== 'completed' && now - Date.parse(r.created_at) < DISPATCH_COOLDOWN_MS)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  return recent[0] ?? null
}
