/**
 * Edge Function `ferie-feed`: residuo di ferie e permessi e prossime assenze, in sola lettura,
 * per la Dashboard personale (personal-life-manager).
 *
 * - Pubblicata con verify_jwt = false: l'autenticazione è il token nell'header `X-Feed-Token`,
 *   confrontato con la sua impronta in config.ts.
 * - Legge con la chiave di servizio che Supabase fornisce alla funzione: non esce mai da qui.
 * - Solo `select`: non modifica dati, tabelle né regole RLS di mie-ferie.
 * - I conti sono quelli di logica.js del sito. ATTENZIONE alla pubblicazione: il file
 *   `logica.js` della radice del repository va caricato insieme alla funzione con il nome
 *   `logica.js` (stessa cartella di index.ts). Non se ne tiene una copia qui, così le formule
 *   restano in un posto solo.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.117.1';
import './logica.js';
import { buildFerieFeed, romeToday, type Logica } from './build.ts';
import { APP_URL, FEED_TOKEN_SHA256, OWNER_USER_ID } from './config.ts';

const L = (globalThis as unknown as { MieFerieLogica: Logica }).MieFerieLogica;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Restituisce i dati di una query, oppure lancia un errore senza dettagli interni. */
function must<T>(res: { data: T | null; error: unknown }, what: string, allowNull = false): T {
  if (res.error || (res.data === null && !allowNull)) {
    console.error(`ferie-feed: lettura di ${what} non riuscita`);
    throw new Error('lettura non riuscita');
  }
  return res.data as T;
}

Deno.serve(async (req) => {
  if (req.method !== 'GET') return json({ errore: 'Usa GET.' }, 405);

  const token = req.headers.get('X-Feed-Token') ?? '';
  if (!token || token.length > 200 || !timingSafeEqual(await sha256Hex(token), FEED_TOKEN_SHA256)) {
    return json({ errore: 'Token mancante o non valido.' }, 401);
  }
  if (!L) {
    console.error('ferie-feed: logica.js non caricato (va pubblicato insieme alla funzione)');
    return json({ errore: 'Funzione pubblicata senza logica.js.' }, 500);
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: 'mie_ferie' }, // tabelle di mie-ferie, separate da quelle di travel-OS
  });

  try {
    const today = romeToday(new Date());
    const year = parseInt(today.slice(0, 4), 10);
    const [maturazione, ap, goduti, giornate, impostazioni] = await Promise.all([
      db
        .from('maturazione_mensile')
        .select('anno, mese, ferie_maturata, permessi_maturati')
        .eq('anno', year),
      db
        .from('anno_ap')
        .select('anno, ap_ferie, ap_permessi, bloccato, ap_configurato')
        .eq('anno', year)
        .maybeSingle(),
      db.from('ferie_mensili').select('anno, mese, ferie_ore, permessi_ore').eq('anno', year),
      // Niente note: alla Dashboard bastano date e ore.
      db
        .from('goduti_giornalieri')
        .select('data, ferie_ore, permessi_ore, riporto')
        .gte('data', `${year}-01-01`)
        .lte('data', `${year}-12-31`),
      db.from('ferie_impostazioni').select('formato_ore').eq('utente', OWNER_USER_ID).maybeSingle(),
    ]);

    const data = buildFerieFeed(L, {
      appUrl: APP_URL,
      today,
      maturazione: must(maturazione, 'maturazione'),
      ap: must(ap, 'anno precedente', true),
      goduti: must(goduti, 'goduti'),
      giornate: must(giornate, 'giornate'),
      formato: (must(impostazioni, 'impostazioni', true) as { formato_ore?: string } | null)?.formato_ore ?? null,
    });
    return json({ source: 'ferie', version: 1, generated_at: new Date().toISOString(), data });
  } catch {
    return json({ errore: 'Lettura di ferie e permessi non riuscita.' }, 500);
  }
});
