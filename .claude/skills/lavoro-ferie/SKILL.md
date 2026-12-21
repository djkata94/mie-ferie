---
name: lavoro-ferie
description: Procedura e regole di Gabriele per ogni modifica a mie-ferie (sito statico di ferie e permessi su GitHub Pages, dati su Supabase nel progetto travel-OS) - calcoli in logica.js e test, dati personali, prove in locale senza toccare i dati veri, database, pubblicazione. Da usare SEMPRE prima di modificare file, toccare il database o pubblicare, anche per un ritocco piccolo.
---

# Lavorare su mie-ferie

Regole operative decise con Gabriele. Se una regola qui è in conflitto con una richiesta
esplicita di Gabriele, vale la richiesta.

## Il progetto in breve

- Online: https://djkata94.github.io/mie-ferie/ (GitHub Pages, pubblicato dal workflow
  `.github/workflows/pubblica.yml`). Repo pubblica `djkata94/mie-ferie`. **Un push su master va
  online in circa un minuto, se i test passano.**
- HTML/CSS/JS senza build: `index.html`, `style.css`, `logica.js` (calcoli puri, usati da sito,
  test e script), `app.js` (login, Supabase, interfaccia), `supabase-config.js`.
- Il sito replica le formule del foglio Google "Mie Ferie" (tabella nel `README.md`).
- Dati su Supabase nel progetto **travel-OS** (ref `esfaugsdnmxhkyozaezm`), che contiene anche
  le tabelle di travel-os: **non toccare oggetti di travel-os** lavorando qui. Dal 18/12/2026 le
  tabelle di mie-ferie stanno nello schema dedicato **`mie_ferie`**; `public` è di travel-os.
- Backup automatico: attività pianificata di Windows "mie-ferie backup" (ogni giorno alle 13:00,
  30 copie JSON in `backup/auto/`).

## 1. Prima di cominciare

1. `get_project_state` del progetto `mie-ferie` in digital-brain.
2. Le migliorie rimandate (7-13) si riprendono solo quando Gabriele le richiama.

## 2. Dati personali e chiavi

- `data/*.csv` e `backup/` restano solo sul PC: mai nel repo né sul sito (la storia git è già
  stata riscritta una volta per toglierli).
- La service key sta in `C:\Users\Gabriele\.mie-ferie\service_role.key` o in
  `$env:SUPABASE_SERVICE_KEY`: **mai leggerla né mostrarla**. La usano solo gli script in
  `scripts/`, lanciati da Gabriele.

## 3. Modificare

- Mai `Get-Content`/`Set-Content` di PowerShell sui file: usa lo strumento Edit o Node.
- **Content-Security-Policy** (dal 18/12/2026, meta in `index.html`): niente `onclick=`/`onchange=`,
  `<script>` o `style=""` nell'HTML, nemmeno in quello generato con `innerHTML`. Eventi con
  `addEventListener` in `app.js`, posizioni e colori dinamici con `element.style` /
  `style.setProperty`, il resto in `style.css`. Un servizio esterno nuovo (script, font, API) va
  aggiunto alla CSP; cambiando versione di supabase-js vanno aggiornati `script-src` e `integrity`
  (comando nel README). `npm run e2e` segnala ogni blocco della CSP.
- **Popup = finestre di dialogo** (dal 18/12/2026): `.popup-content` con `role="dialog"`,
  `aria-modal="true"`, `aria-labelledby` sul titolo e `tabindex="-1"`; si aprono e chiudono solo
  con `apriFinestra()` / `chiudiFinestra()` di `app.js` (cursore dentro, Tab chiuso nella finestra,
  Esc, cursore restituito). Un popup nuovo va aggiunto anche alla tabella di Esc in
  `gestisciTastoFinestra()`. Ogni campo ha un nome (label o aria-label), i messaggi di errore
  `role="alert"`.
- Ogni calcolo nuovo o cambiato va in `logica.js` con il suo test in `tests/logica.test.js`;
  `npm test` deve restare verde.
- Errori Supabase gestiti in un punto solo: `segnalaErrore()` in `app.js`.
- Scelte grafiche con `AskUserQuestion` e anteprime. Il sito deve restare usabile da telefono.
- **Veste grafica "Ottone notturno"** (scelta del 12/12/2026): colori e caratteri solo dalle
  variabili in cima a `style.css` (`--sfondo`, `--superficie`, `--testo`, `--tenue`, `--ferie`,
  `--permessi`, `--neg`...), Fraunces per titoli e numeri, Instrument Sans per il testo. L'unico
  elemento forte è il riepilogo con l'anno come barre sulla linea dello zero; l'unica animazione
  è la salita delle barre al primo caricamento. Niente etichette in maiuscolo, niente "·" tra i
  valori, niente caratteri monospazio.
- **Pagina di accesso comune a tutti i progetti personali** (scelta del 30/11/2026): pannello
  ottone a sinistra (logo, titolo, tre punti veri su cosa fa il sito, filigrana), scheda con email
  e password a destra; su telefono uno sopra l'altro. Sito solo scuro: niente sole/luna. Gli id
  del modulo (`loginForm`, `loginEmail`, `loginPassword`, `btnLogin`, `loginMsg`) restano quelli
  usati da `app.js`. Classi `accesso-*`, colori nelle variabili `--accesso-*`: lo stesso blocco
  CSS è in tutti i progetti, quindi un cambio di schema va fatto ovunque.
- Per vedere la pagina di accesso in locale senza toccare la sessione vera di Gabriele (che sta
  su localhost:8765), avvia il server su un'altra porta (`node scripts/serve.js 8766`): l'altra
  origine non ha sessione e mostra l'accesso.
- **Accesso solo con Google** (scelta di Gabriele del 21/12/2026: tutte le sue app con Google).
  Pulsante `#btnGoogle` → `signInWithOAuth` con `redirectTo` = indirizzo del sito; al ritorno
  `avviaApp()` ripulisce il `#…` dall'indirizzo. Niente più email e password: provider Email
  spento in Supabase. Google Cloud: progetto `travel-ferie` (condiviso con Travel OS, stesso
  Supabase), modalità Testing, unico utente di prova Gabriele. Un indirizzo nuovo da cui si entra
  (es. un'altra porta locale) va aggiunto in Supabase → URL Configuration → Redirect URLs. Negli
  e2e il finto Supabase risponde a `/auth/v1/authorize` rimandando al sito con la sessione
  nell'indirizzo.

## 4. Provare in locale senza toccare i dati veri

**Prima i test automatici**: `npm run e2e` apre il sito in Chromium (PC e telefono) con un
Supabase finto in memoria (`e2e/finto-supabase.js`, dati inventati): accesso, conti, salvataggio
di un mese, giornate con riporto, errori, sessione scaduta, e controlla che ogni chiamata usi lo
schema `mie_ferie`. Una funzione nuova del sito riceve la sua prova in `e2e/sito.spec.js` (se
scrive su una tabella nuova, va aggiunta al finto). La prova a mano nel Browser pane resta per
vedere la grafica e fare gli screenshot per Gabriele:

1. `.claude/launch.json` ha la configurazione `mie-ferie` (`node scripts/serve.js 8765`):
   `preview_start` con nome `mie-ferie`.
2. **Trappola**: nel browser di prova su localhost:8765 c'è una sessione Supabase VERA di
   Gabriele. Al caricamento la pagina legge il database vero (solo letture: va bene).
   **Nessuna scrittura prima di aver sostituito il client.**
3. Con `javascript_tool` sostituisci `sb.from` con un finto in memoria (select, eq, gte, lte,
   order, limit, maybeSingle, upsert, insert, delete, then, risposta `{data, error}`), poi
   `window.confirm` e `sb.auth.signOut` (per non disconnettere Gabriele), poi `loadAnni()`.
4. Alla fine torna su http://localhost:8765/ per ripristinare il client vero e ferma il server.
5. Se `preview_start` apre una scheda "data:" che non naviga, usa la scheda indicata da `navigate`.

## 5. Database Supabase

- Letture e advisor liberi.
- Scritture: prima una prova in un blocco `DO` che finisce con
  `RAISE EXCEPTION 'PROVA ANNULLATA: <esito>'`, poi applicale e riportale nel resoconto finale.
  Conferma a Gabriele solo per operazioni che distruggono dati in modo irreversibile (con
  backup prima).
- Cambi di struttura con `apply_migration`, e tieni allineati i file `supabase/*.sql`.
- Dopo ogni DDL `get_advisors` (security).
- **Schema `mie_ferie`**: tabelle e funzioni nuove vanno lì (`supabase/schema.sql`), mai in
  `public`. Lo schema non ha i permessi predefiniti di public: a ogni tabella nuova
  `grant select, insert, update, delete ... to authenticated, service_role`, poi le regole RLS.
  Funzioni con `set search_path = mie_ferie`. Il sito e la Edge Function scelgono lo schema con
  `db: { schema: 'mie_ferie' }`, gli script REST con gli header `Accept-Profile`/`Content-Profile`.
  Nelle query SQL dirette scrivi `mie_ferie.<tabella>`.
- Nelle regole RLS scrivi sempre `(select auth.uid())`, mai `auth.uid()` nudo: così è valutato
  una volta per query (advisor performance `auth_rls_initplan`).
- **Trappola**: le funzioni `SECURITY DEFINER` in uno schema esposto (`public`, `mie_ferie`) si
  possono chiamare via `/rest/v1/rpc`: sempre
  `revoke execute on function ... from public, anon, authenticated` (i trigger continuano a
  funzionare).

## 6. Feed per la Dashboard

- `supabase/functions/ferie-feed` riusa `logica.js` e dà alla Dashboard (personal-life-manager)
  un riassunto in sola lettura. Se cambia la forma dei dati, va aggiornato anche lo schema in
  `personal-life-manager/packages/shared/src/feeds/`. Prima di pubblicarla prova le sue select
  sul database vero.

## 7. Commit e pubblicazione

1. `npm test` e `npm run e2e` verdi; prova da PC e da telefono.
2. Messaggi in italiano: `feat: ...`, `fix(sql): ...`, `feat(giornate): ...`.
3. Push su `master` **solo con l'ok di Gabriele**, dopo avergli mostrato gli screenshot.
4. Dopo il push la CI (GitHub Actions, workflow "Test e pubblicazione") rifà i test e pubblica
   solo se passano: controlla l'esito con `gh run list --limit 1` (se è rosso il sito resta
   quello di prima). Sul sito vanno solo i file elencati nel passo "Prepara i file del sito":
   **un file nuovo della pagina va aggiunto lì**, altrimenti online manca.
5. Verifica con `curl` che il sito online serva i file nuovi. GitHub Pages tiene i
   file in cache per circa 10 minuti: a Gabriele di' di ricaricare con Ctrl+F5.

## 8. A fine lavoro

- Salva in digital-brain decisioni, cause dei problemi e cose imparate; aggiorna il riepilogo
  con `update_project_summary`; archivia i TODO chiusi.

## Tenere aggiornata questa skill

Quando con Gabriele nasce una regola nuova o ne cambia una (un modo di lavorare, un no a
qualcosa, una trappola scoperta), **aggiorna subito questo file** nella sezione giusta,
committalo insieme al lavoro e diglielo in una riga. Qui solo regole che valgono nel tempo:
stato e cronaca vanno in digital-brain.
