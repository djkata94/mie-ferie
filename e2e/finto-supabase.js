// Supabase finto per i test end-to-end: risponde in memoria alle chiamate di supabase-js
// (Auth e REST/PostgREST) intercettate da Playwright con page.route. Nessuna chiamata arriva al
// progetto vero e nessun dato vero entra nei test: i numeri qui sotto sono inventati.
//
// Controlla anche che ogni richiesta REST chieda lo schema "mie_ferie" (header Accept-Profile /
// Content-Profile): se un giorno il sito tornasse a leggere da public, il test lo segnala.

const SUPABASE = 'https://esfaugsdnmxhkyozaezm.supabase.co';
const UTENTE = { id: '11111111-2222-3333-4444-555555555555', aud: 'authenticated', role: 'authenticated', email: 'prova@example.test' };

const MESI = ['GENNAIO', 'FEBBRAIO', 'MARZO', 'APRILE', 'MAGGIO', 'GIUGNO', 'LUGLIO', 'AGOSTO', 'SETTEMBRE', 'OTTOBRE', 'NOVEMBRE', 'DICEMBRE'];

// Chiave primaria di ogni tabella (per upsert senza on_conflict)
const CHIAVI = {
  anni: ['anno'], anno_ap: ['anno'], ferie_mensili: ['anno', 'mese'], maturazione_mensile: ['anno', 'mese'],
  ferie_impostazioni: ['utente'], goduti_giornalieri: ['id'], storico_goduti: ['id']
};

function datiIniziali() {
  return {
    anni: [{ anno: 2026 }],
    anno_ap: [{ anno: 2026, ap_ferie: 10, ap_permessi: 5, bloccato: true, ap_configurato: true }],
    maturazione_mensile: MESI.map(mese => ({ anno: 2026, mese, ferie_maturata: 13.33, permessi_maturati: 8.67 })),
    // Gennaio e marzo con il solo totale del mese; dicembre viene dalle giornate
    ferie_mensili: [
      { anno: 2026, mese: 'GENNAIO', ferie_ore: 8, permessi_ore: 2 },
      { anno: 2026, mese: 'MARZO', ferie_ore: 16, permessi_ore: 4 },
      { anno: 2026, mese: 'DICEMBRE', ferie_ore: 0, permessi_ore: 2 }
    ],
    goduti_giornalieri: [{ id: 1, data: '2026-12-01', ferie_ore: 0, permessi_ore: 2, nota: null, riporto: false }],
    ferie_impostazioni: [{ utente: UTENTE.id, inizio_turno: '09:00:00', fine_turno: '18:00:00', pausa_inizio: '13:00:00', pausa_fine: '14:00:00', formato_ore: 'decimale' }],
    storico_goduti: []
  };
}

class FintoSupabase {
  constructor() {
    this.db = datiIniziali();
    this.prossimoId = 100;
    this.richieste = [];          // { metodo, tabella, schema }
    this.schemaSbagliato = [];    // richieste REST senza lo schema mie_ferie
    this.guasto = null;           // (req, tabella, metodo) => risposta finta o 'rete', per simulare errori
  }

  async installa(page) {
    // Font di Google: non servono ai test e li rallenterebbero
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await page.route(`${SUPABASE}/**`, r => this.rispondi(r));
  }

  async rispondi(route) {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body, headers = {}) => route.fulfill({
      status, contentType: 'application/json', headers, body: body === undefined ? '' : JSON.stringify(body)
    });

    if (url.pathname.startsWith('/auth/v1/')) return this.auth(req, url, json, route);

    if (url.pathname.startsWith('/rest/v1/')) {
      const tabella = url.pathname.slice('/rest/v1/'.length);
      const metodo = req.method();
      const h = req.headers();
      const schema = ['GET', 'HEAD'].includes(metodo) ? h['accept-profile'] : h['content-profile'];
      this.richieste.push({ metodo, tabella, schema });
      if (schema !== 'mie_ferie') this.schemaSbagliato.push(`${metodo} ${tabella} (schema ${schema || 'public'})`);
      if (this.guasto) {
        const g = this.guasto(req, tabella, metodo);
        if (g === 'rete') return route.abort('internetdisconnected');
        if (g) return json(g.status, g.body);
      }
      return this.rest(req, url, tabella, metodo, json);
    }
    return json(404, { message: 'non previsto dal finto Supabase' });
  }

  auth(req, url, json, route) {
    const sessione = {
      access_token: 'token-finto', token_type: 'bearer', expires_in: 3600,
      expires_at: 4102444800, // 2100: non scade durante i test, qualunque sia l'orologio
      refresh_token: 'refresh-finto', user: UTENTE
    };
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') return json(200, sessione);
      return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    // Accedi con Google: Supabase farebbe passare da Google; qui si torna subito al sito con la
    // sessione nell'indirizzo, come fa Supabase alla fine del giro (flusso "implicit").
    if (url.pathname === '/auth/v1/authorize') {
      this.oauth = { provider: url.searchParams.get('provider'), redirectTo: url.searchParams.get('redirect_to') };
      const hash = new URLSearchParams({ access_token: sessione.access_token, refresh_token: sessione.refresh_token, expires_in: '3600', expires_at: String(sessione.expires_at), token_type: 'bearer' });
      return route.fulfill({ status: 302, headers: { location: `${this.oauth.redirectTo}#${hash}` } });
    }
    if (url.pathname === '/auth/v1/user') return json(200, UTENTE);
    if (url.pathname === '/auth/v1/logout') return json(204);
    return json(404, { msg: 'non previsto' });
  }

  rest(req, url, tabella, metodo, json) {
    const righe = this.db[tabella];
    if (!righe) return json(404, { code: 'PGRST205', message: `Could not find the table 'mie_ferie.${tabella}' in the schema cache` });

    // Filtri PostgREST usati dal sito: colonna=eq.X / gte.X / lte.X
    const filtri = [];
    for (const [k, v] of url.searchParams) {
      const m = /^(eq|gte|lte|neq)\.(.*)$/.exec(v);
      if (m && !['select', 'order', 'limit', 'on_conflict', 'columns'].includes(k)) filtri.push([k, m[1], m[2]]);
    }
    const confronta = (a, b) => (!isNaN(a) && !isNaN(b) && a !== '' && b !== '') ? Number(a) - Number(b) : String(a).localeCompare(String(b));
    const passa = (r) => filtri.every(([c, op, v]) => {
      const d = confronta(r[c], v);
      return op === 'eq' ? d === 0 : op === 'neq' ? d !== 0 : op === 'gte' ? d >= 0 : d <= 0;
    });
    const vuoleOggetto = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    const preferenze = req.headers()['prefer'] || '';
    const rappresentazione = preferenze.includes('return=representation');

    if (metodo === 'GET') {
      let out = righe.filter(passa).map(r => ({ ...r }));
      const ordine = url.searchParams.get('order');
      if (ordine) {
        const [col, dir] = ordine.split('.');
        out.sort((a, b) => confronta(a[col], b[col]) * (dir === 'desc' ? -1 : 1));
      }
      const limite = url.searchParams.get('limit');
      if (limite) out = out.slice(0, Number(limite));
      if (vuoleOggetto) return out.length === 1 ? json(200, out[0]) : json(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' });
      return json(200, out);
    }

    if (metodo === 'POST') {
      let corpo = req.postDataJSON();
      corpo = Array.isArray(corpo) ? corpo : [corpo];
      const upsert = preferenze.includes('resolution=merge-duplicates');
      const chiave = (url.searchParams.get('on_conflict') || CHIAVI[tabella].join(',')).split(',');
      const scritte = [];
      for (const nuova of corpo) {
        const riga = { ...nuova };
        if (CHIAVI[tabella][0] === 'id' && riga.id === undefined) riga.id = this.prossimoId++;
        const esistente = righe.find(r => chiave.every(c => String(r[c]) === String(riga[c])));
        if (esistente && upsert) Object.assign(esistente, riga);
        else if (esistente) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint' });
        else righe.push(riga);
        scritte.push({ ...(esistente || riga) });
      }
      if (tabella === 'goduti_giornalieri') scritte.forEach(r => this.ricalcolaMese(r.data));
      return json(201, rappresentazione ? scritte : undefined);
    }

    if (metodo === 'DELETE') {
      const via = righe.filter(passa);
      this.db[tabella] = righe.filter(r => !passa(r));
      if (tabella === 'goduti_giornalieri') via.forEach(r => this.ricalcolaMese(r.data));
      return json(rappresentazione ? 200 : 204, rappresentazione ? via : undefined);
    }

    return json(405, { message: `metodo ${metodo} non previsto dal finto Supabase` });
  }

  // Come il trigger goduti_giornalieri_aggiorna_mese del database vero
  ricalcolaMese(dataISO) {
    const [anno, mm] = dataISO.split('-');
    const delMese = this.db.goduti_giornalieri.filter(g => g.data.startsWith(`${anno}-${mm}-`));
    const ferie_ore = delMese.reduce((s, g) => s + Number(g.ferie_ore), 0);
    const permessi_ore = delMese.reduce((s, g) => s + Number(g.permessi_ore), 0);
    const mese = MESI[Number(mm) - 1];
    const riga = this.db.ferie_mensili.find(r => r.anno === Number(anno) && r.mese === mese);
    if (riga) Object.assign(riga, { ferie_ore, permessi_ore });
    else this.db.ferie_mensili.push({ anno: Number(anno), mese, ferie_ore, permessi_ore });
  }

  mese(nome) {
    return this.db.ferie_mensili.find(r => r.anno === 2026 && r.mese === nome);
  }
}

module.exports = { FintoSupabase, UTENTE };
