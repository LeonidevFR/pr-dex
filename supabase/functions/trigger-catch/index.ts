// Déclenche l'Action `catch.yml` de pr-dex-data via l'API GitHub, à la place du cron
// horaire — pour le bouton de sync du front. Le PAT vit ici (secret de fonction), jamais
// côté navigateur : le front n'a que sa session Supabase, pas de jeton GitHub à lui.
//
// Réservée aux joueurs connectés : la vérification JWT de la plateforme laisse passer la clé
// `anon`, JWT valide elle aussi, d'où `callerId`. Un lancement par minute au plus : une capture
// lancée depuis moins d'une minute et pas finie est rendue au front au lieu d'en lancer une autre.
//
// PAT requis en secret `CATCH_DISPATCH_TOKEN` : fine-grained, scopé au seul repo
// pr-dex-data, permission "Actions: Read and write" (rien d'autre — pas d'accès contenu).

import { createClient } from 'npm:@supabase/supabase-js@2'
import { callerId, recentRun } from '../_shared/caller.js'

const GITHUB_OWNER = 'LeonidevFR'
const GITHUB_REPO = 'pr-dex-data'
const WORKFLOW_FILE = 'catch.yml'
const REF = 'main'

// supabase-js envoie un preflight OPTIONS (Authorization/apikey sont des headers "non
// simples") avant le vrai POST — sans ces en-têtes, le navigateur bloque tout avant même
// d'émettre la requête réelle. L'origine n'est pas la vraie barrière de sécurité ici, la
// session du joueur vérifiée par `callerId` l'est : origin '*' est sans conséquence, cf. plateformes
// serveur à serveur/curl qui ignorent CORS de toute façon.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const token = Deno.env.get('CATCH_DISPATCH_TOKEN')
  if (!token) return json({ error: 'server misconfigured' }, 500)

  const supabase = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_ANON_KEY'))
  if (!(await callerId(req, (jwt) => supabase.auth.getUser(jwt)))) return json({ error: 'unauthorized' }, 401)

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'pr-dex-trigger-catch',
  }
  const workflow = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/actions/workflows/${WORKFLOW_FILE}`

  const from = new Date(Date.now() - 120_000).toISOString()
  const runs = await fetch(`${workflow}/runs?created=${encodeURIComponent(`>=${from}`)}&per_page=20`, { headers })
  if (!runs.ok) return json({ error: 'github runs failed', status: runs.status, detail: await runs.text() }, 502)
  const pending = recentRun((await runs.json()).workflow_runs ?? [])
  if (pending) return json({ ok: true, since: pending.created_at })

  const res = await fetch(
    `${workflow}/dispatches`,
    {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: REF }),
    },
  )

  // workflow_dispatch répond 204 sans corps quand GitHub a accepté la demande — ça ne
  // garantit pas que le run a déjà fini, juste qu'il a été mis en file.
  if (res.status !== 204) {
    const detail = await res.text()
    return json({ error: 'github dispatch failed', status: res.status, detail }, 502)
  }

  return json({ ok: true })
})
