// mie-ferie: interfaccia e accesso a Supabase.
// I calcoli puri (residui, suggerimento AP, validazione, classificazione errori)
// stanno in logica.js, caricato prima di questo file e coperto dai test Node.

const ANNO_AP_TABLE = 'anno_ap';
const ANNI_TABLE = 'anni';
const MATURAZIONE_TABLE = 'maturazione_mensile';
const GODUTI_TABLE = 'ferie_mensili';
const STORICO_TABLE = 'storico_goduti';
const GIORNATE_TABLE = 'goduti_giornalieri';
const TIMEOUT_RETE_MS = 15000;

// fetch con timeout: una richiesta bloccata diventa un errore "rete" invece di un'attesa infinita
function fetchConTimeout(url, opzioni = {}) {
  const timeout = AbortSignal.timeout(TIMEOUT_RETE_MS);
  const signal = opzioni.signal && AbortSignal.any ? AbortSignal.any([opzioni.signal, timeout]) : (opzioni.signal || timeout);
  return fetch(url, { ...opzioni, signal });
}

// Le tabelle di mie-ferie stanno nello schema "mie_ferie", separate da quelle di travel-OS
// (stesso progetto Supabase, schema public).
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  db: { schema: SUPABASE_SCHEMA },
  global: { fetch: fetchConTimeout }
});

let anni = [];
let currentAnno = null;
let ultimiDati = null;

// Impostazioni personali (tabella ferie_impostazioni): orario di lavoro e formato delle ore
const IMPOSTAZIONI_TABLE = 'ferie_impostazioni';
const IMPOSTAZIONI_PREDEFINITE = { inizio: '09:00', fine: '18:30', pausaInizio: '', pausaFine: '', formato: 'decimale' };
let impostazioni = { ...IMPOSTAZIONI_PREDEFINITE };

// Ore da mostrare nel formato scelto (7,50h oppure 7:30)
const ore = (n, unita = true) => formattaOre(n, impostazioni.formato, unita);

function oggiISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const $ = (id) => document.getElementById(id);
const selAnno = $('selAnno');
const apBar = $('apBar');
const apVal = $('apVal');
const btnModificaAP = $('btnModificaAP');
const mese = $('mese');
const ferie = $('ferie');
const permessi = $('permessi');
const btnSalva = $('btnSalva');
const status = $('status');
const gridBody = $('gridBody');
const popupAP = $('popupAP');
const apAnnoSpan = $('apAnno');
const apFerieInput = $('apFerie');
const apPermessiInput = $('apPermessi');
const btnConfermaAP = $('btnConfermaAP');
const apMsg = $('apMsg');
const popupAnni = $('popupAnni');
const listaAnni = $('listaAnni');
const nuovoAnnoInput = $('nuovoAnno');
const btnAggiungiAnno = $('btnAggiungiAnno');
const anniMsg = $('anniMsg');
const popupMaturation = $('popupMaturation');
const maturationFileInput = $('maturationFileInput');
const btnConfermaMaturation = $('btnConfermaMaturation');
const maturationMsg = $('maturationMsg');

// ---------------------------------------------------------------------------
// Messaggi ed errori
// ---------------------------------------------------------------------------

// Messaggio di stato sotto il form. Un solo timer: un messaggio nuovo non viene
// nascosto dal timer di quello precedente; gli errori restano finché non arriva altro.
let showTimer = null;
function show(testo, tipo = 'info') {
  clearTimeout(showTimer);
  status.textContent = testo;
  status.className = 'status status-' + tipo;
  status.style.display = testo ? 'block' : 'none';
  if (testo && tipo !== 'err') showTimer = setTimeout(() => { status.style.display = 'none'; }, 3000);
}

// ---------------------------------------------------------------------------
// Finestre di dialogo (i 5 popup): nell'HTML hanno role="dialog" e aria-modal; qui da tastiera
// il cursore entra nella finestra, Tab gira solo al suo interno, Esc la chiude e alla chiusura
// il cursore torna dov'era (sul pulsante Menu se la finestra è partita da una voce del menu).
// ---------------------------------------------------------------------------

let finestraAperta = null;
let fuocoDaRidare = null;
const SELETTORE_FOCUS = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function apriFinestra(popup) {
  if (finestraAperta !== popup) {
    const attivo = document.activeElement;
    fuocoDaRidare = attivo && $('menuLaterale').contains(attivo) ? $('btnMenu') : attivo;
  }
  finestraAperta = popup;
  popup.style.display = 'flex';
  // La finestra stessa, non il primo campo: sul telefono non apre la tastiera da sola
  popup.querySelector('.popup-content').focus();
}

function chiudiFinestra(popup) {
  popup.style.display = 'none';
  if (finestraAperta !== popup) return;
  finestraAperta = null;
  const ritorno = fuocoDaRidare;
  fuocoDaRidare = null;
  if (ritorno && ritorno !== document.body && ritorno.isConnected && ritorno.getClientRects().length) ritorno.focus();
}

// Esc e Tab mentre una finestra è aperta. true se il tasto è stato gestito.
function gestisciTastoFinestra(e) {
  if (!finestraAperta) return false;
  if (e.key === 'Escape') {
    e.preventDefault();
    const chiudi = {
      popupAP: chiudiPopupAP, popupAnni: chiudiPopupAnni, popupMaturation: chiudiPopupMaturation,
      popupPrevisione: chiudiPrevisione, popupImpostazioni: chiudiImpostazioni
    }[finestraAperta.id];
    if (chiudi) chiudi(); else chiudiFinestra(finestraAperta);
    return true;
  }
  if (e.key !== 'Tab') return false;
  const contenuto = finestraAperta.querySelector('.popup-content');
  const campi = [...contenuto.querySelectorAll(SELETTORE_FOCUS)].filter(el => el.getClientRects().length);
  if (!campi.length) { e.preventDefault(); contenuto.focus(); return true; }
  const primo = campi[0];
  const ultimo = campi[campi.length - 1];
  const attivo = document.activeElement;
  if (!contenuto.contains(attivo) || (e.shiftKey && (attivo === primo || attivo === contenuto))) {
    e.preventDefault();
    (e.shiftKey ? ultimo : primo).focus();
  } else if (!e.shiftKey && attivo === ultimo) {
    e.preventDefault();
    primo.focus();
  }
  return true;
}

// Errore di Supabase con il contesto di cosa si stava facendo; l'originale resta in cause
class ErroreDati extends Error {
  constructor(operazione, causa) {
    super(`${operazione}: ${causa && causa.message ? causa.message : causa}`, { cause: causa });
    this.name = 'ErroreDati';
  }
}

// Esegue una query Supabase e lancia ErroreDati se fallisce
async function query(operazione, promessa) {
  let risposta;
  try {
    risposta = await promessa;
  } catch (e) {
    throw new ErroreDati(operazione, e);
  }
  if (risposta.error) throw new ErroreDati(operazione, risposta.error);
  return risposta.data;
}

// Unico punto in cui un errore diventa un messaggio per l'utente (e una riga in console).
// azione: "Salvataggio di Marzo" ecc. dove: elemento in cui scriverlo (default: barra di stato).
function segnalaErrore(e, azione, dove) {
  const { tipo, messaggio } = classificaErrore(e);
  if (tipo !== 'validazione') console.error(`[mie-ferie] ${azione}:`, e);
  const testo = tipo === 'validazione' ? messaggio : `${azione} non riuscito: ${messaggio}`;
  if (tipo === 'sessione') {
    sb.auth.signOut().finally(() => {
      if (loginMsg) loginMsg.textContent = 'Sessione scaduta: accedi di nuovo.';
    });
    return testo;
  }
  if (dove) dove.textContent = testo;
  else show(testo, 'err');
  return testo;
}

// ---------------------------------------------------------------------------
// Lettura dati
// ---------------------------------------------------------------------------

// Tutte le righe di maturazione, AP e goduti in 3 query (pochi kB): servono sia alla
// griglia (anno + anno precedente per il suggerimento AP) sia al report (tutti gli anni).
async function caricaTuttiIDati() {
  const [maturazione, ap, goduti] = await Promise.all([
    query('Lettura maturazione', sb.from(MATURAZIONE_TABLE).select('anno, mese, ferie_maturata, permessi_maturati')),
    query('Lettura AP', sb.from(ANNO_AP_TABLE).select('anno, ap_ferie, ap_permessi, bloccato, ap_configurato')),
    query('Lettura goduti', sb.from(GODUTI_TABLE).select('anno, mese, ferie_ore, permessi_ore'))
  ]);
  const n = (a) => parseInt(a, 10);
  return (anno) => costruisciAnno(anno, {
    maturazione: maturazione.filter(r => r.anno === n(anno)),
    ap: ap.find(r => r.anno === n(anno)) || null,
    goduti: goduti.filter(r => r.anno === n(anno))
  });
}

// Giornate dell'anno; null se la tabella non esiste ancora (giornate.sql non lanciato)
async function caricaGiornate(anno) {
  try {
    return await query('Lettura giornate', sb.from(GIORNATE_TABLE)
      .select('id, data, ferie_ore, permessi_ore, nota, riporto')
      .gte('data', `${anno}-01-01`)
      .lte('data', `${anno}-12-31`)
      .order('data', { ascending: true }));
  } catch (e) {
    if (classificaErrore(e).tipo === 'tabella-mancante') return null;
    throw e;
  }
}

// Dati per la griglia: l'anno richiesto, il suggerimento AP dal dicembre precedente e le giornate
async function calcolaAnno(anno) {
  const [datiDi, giornate] = await Promise.all([caricaTuttiIDati(), caricaGiornate(anno)]);
  const dati = datiDi(anno);
  const annoPrev = String(parseInt(anno, 10) - 1);
  const prev = datiDi(annoPrev);
  const sugg = !dati.apConfigurato && anni.includes(annoPrev) ? suggerimentoAP(prev) : { ferie: 0, permessi: 0 };
  // Per proporre la maturazione di un anno nuovo: quella di dicembre dell'anno prima
  const maturazionePrecedente = prev.maturazioneCaricata ? { f: prev.mesi[11].matF, p: prev.mesi[11].matP } : null;
  return { ...dati, suggerimentoF: sugg.ferie, suggerimentoP: sugg.permessi, giornate, maturazionePrecedente };
}

async function caricaAnniDaSupabase() {
  const righe = await query('Lettura anni', sb.from(ANNI_TABLE).select('anno').order('anno', { ascending: true }));
  return righe.map(r => String(r.anno));
}

// ---------------------------------------------------------------------------
// Griglia
// ---------------------------------------------------------------------------

function rigaAP(dati) {
  const tr = document.createElement('tr');
  tr.className = 'row-ap';
  const v = (n) => dati.apConfigurato ? `${ore(n)}` : '-';
  tr.innerHTML = `
    <td data-label="AP">Anno precedente</td>
    <td class="god-val" data-label="Godute"></td>
    <td class="res-val${neg(dati.apConfigurato && dati.apFerie)}" data-label="Resid. Ferie">${v(dati.apFerie)}</td>
    <td class="res-val${neg(dati.apConfigurato && dati.apPermessi)}" data-label="Resid. Permessi">${v(dati.apPermessi)}</td>
    <td class="tot-val${neg(dati.apConfigurato && dati.apFerie + dati.apPermessi)}" data-label="Totale">${v(dati.apFerie + dati.apPermessi)}</td>
  `;
  return tr;
}

// Classe per i valori sotto zero (in rosso)
const neg = (n) => (typeof n === 'number' && n < -0.004 ? ' val-neg' : '');

// ---------------------------------------------------------------------------
// Riepilogo in cima: residuo di oggi e di fine anno, e l'anno come barre sulla linea dello zero
// ---------------------------------------------------------------------------

const SOGLIA_ORE = 20;
let graficoGiaAnimato = false;

function renderRiepilogo(dati) {
  const r = riepilogoPrevisione(dati, dati.giornate, oggiISO());
  const annoDati = parseInt(dati.anno, 10);
  const annoOggi = new Date().getFullYear();
  // Mese di riferimento: quello di oggi; per un anno passato dicembre, per uno futuro la fine dell'anno
  const iRif = r.iCorrente === null ? 11 : r.iCorrente;
  const m = dati.mesi[iRif];
  let etichetta;
  if (annoDati === annoOggi) etichetta = `Residuo a fine ${MESI_LABEL[iRif].toLowerCase()}`;
  else if (annoDati < annoOggi) etichetta = `Residuo a fine ${dati.anno}`;
  else etichetta = `Previsto a fine ${dati.anno}`;
  $('riepilogoEtichetta').textContent = etichetta;
  const totale = $('riepilogoTotale');
  totale.textContent = ore(m.totale, false);
  totale.classList.toggle('neg', m.totale < -0.004);
  $('riepilogoFerie').textContent = ore(m.resF);
  $('riepilogoPermessi').textContent = ore(m.resP);
  $('riepilogoFine').innerHTML = annoDati === annoOggi && iRif < 11
    ? `A fine ${dati.anno}: <b>${ore(dati.mesi[11].totale)}</b> con la maturazione dei prossimi mesi`
    : '';

  // Grafico: scala da min(0, valori) a max(soglia, valori), con un po' di margine
  const valori = dati.mesi.map(x => x.totale);
  const alto = Math.max(SOGLIA_ORE, ...valori) * 1.08;
  const basso = Math.min(0, ...valori) * 1.08;
  const campo = alto - basso || 1;
  const pct = (v) => ((alto - v) / campo) * 100; // distanza dal bordo alto, in % dell'area delle barre
  const grafico = $('graficoAnno');
  const area = (p) => `calc(var(--altezza) * ${(p / 100).toFixed(4)})`;
  const futuroDa = annoDati > annoOggi ? 0 : (annoDati < annoOggi ? 12 : iRif + 1);
  // Posizioni impostate dopo, con style.setProperty: gli attributi style="" scritti nell'HTML
  // sarebbero bloccati dalla Content-Security-Policy, le proprietà impostate da JS no.
  const posizioni = [];
  grafico.innerHTML =
    `<div class="grafico-linea grafico-zero"></div>` +
    `<div class="grafico-linea grafico-soglia"></div>` +
    dati.mesi.map((x, i) => {
      const v = x.totale;
      const top = v >= 0 ? pct(v) : pct(0);
      const h = (Math.abs(v) / campo) * 100;
      const classi = ['barra-mese', v < -0.004 ? 'neg' : (v < SOGLIA_ORE ? 'basso' : 'ok')];
      if (i >= futuroDa) classi.push('futuro');
      if (annoDati === annoOggi && i === iRif) classi.push('corrente');
      const previsto = i >= futuroDa ? ' (previsto)' : '';
      posizioni.push({ '--i': String(i), '--top': area(top), '--alto': area(h), '--etichetta': area(v >= 0 ? top : top + h + 22) });
      return `<button type="button" class="${classi.join(' ')}" data-i="${i}" aria-pressed="false"
        aria-label="${MESI_LABEL[i]}: residuo ${ore(v)}${previsto}">
        <span class="colonna"></span><span class="valore" aria-hidden="true">${ore(v, false)}</span>
        <span class="iniziale" aria-hidden="true">${MESI_LABEL[i].charAt(0)}</span></button>`;
    }).join('');
  grafico.querySelector('.grafico-zero').style.top = area(pct(0));
  grafico.querySelector('.grafico-soglia').style.top = area(pct(SOGLIA_ORE));
  grafico.querySelectorAll('.barra-mese').forEach((b, i) => {
    for (const [nome, valore] of Object.entries(posizioni[i])) b.style.setProperty(nome, valore);
  });
  // La voce "mesi ancora da venire" della legenda solo se ci sono barre a righe
  document.querySelector('.leg-previsto').hidden = futuroDa > 11;
  // Le barre salgono dallo zero solo al primo disegno della sessione
  if (!graficoGiaAnimato) {
    graficoGiaAnimato = true;
    grafico.classList.add('entra');
  } else {
    grafico.classList.remove('entra');
  }
  $('riepilogo').hidden = false;
}

// Clic su una barra = sceglie quel mese (giornate e totale del mese), come il clic su una riga
$('graficoAnno').addEventListener('click', (e) => {
  const b = e.target.closest('.barra-mese');
  if (!b) return;
  mese.value = MESI[parseInt(b.dataset.i, 10)];
  precompilaMese();
});

// Evidenzia il mese scelto nella tabella e nel grafico
function segnaMeseScelto() {
  const i = MESI.indexOf(mese.value);
  gridBody.querySelectorAll('tr.row-mese').forEach((tr, k) => tr.classList.toggle('mese-scelto', k === i));
  $('graficoAnno').querySelectorAll('.barra-mese').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
}

function render(dati) {
  gridBody.innerHTML = '';

  // Avviso se per l'anno non c'è maturazione su Supabase (i residui sarebbero solo AP - goduti)
  if (!dati.maturazioneCaricata) {
    const trInfo = document.createElement('tr');
    trInfo.className = 'row-info';
    trInfo.innerHTML = `<td colspan="5" class="info-msg">Nessuna maturazione per il ${dati.anno}: impostala dal menu, Maturazione.</td>`;
    gridBody.appendChild(trInfo);
  }

  // Barra "AP non impostato" finché l'AP dell'anno non è confermato
  apBar.style.display = dati.apConfigurato ? 'none' : 'flex';
  if (apVal) apVal.textContent = 'non impostato';
  gridBody.appendChild(rigaAP(dati));

  const iOggi = riepilogoPrevisione(dati, [], oggiISO()).iCorrente;
  const annoCorrente = parseInt(dati.anno, 10) === new Date().getFullYear();
  dati.mesi.forEach((m, i) => {
    const tr = document.createElement('tr');
    tr.className = 'row-mese' + (annoCorrente && i === iOggi ? ' mese-corrente' : '');
    tr.title = 'Modifica ' + m.nome;
    // Clic su un mese = lo seleziona nel form con i valori già salvati
    tr.addEventListener('click', () => {
      mese.value = MESI[i];
      precompilaMese();
      ferie.focus();
    });
    tr.innerHTML = `
      <td data-label="Mese">${m.nome}</td>
      <td class="god-val" data-label="Godute (F/P)">${ore(m.godF, false)} / ${ore(m.godP, false)}</td>
      <td class="res-val${neg(m.resF)}" data-label="Resid. Ferie">${ore(m.resF)}</td>
      <td class="res-val${neg(m.resP)}" data-label="Resid. Permessi">${ore(m.resP)}</td>
      <td class="tot-val${neg(m.totale)}" data-label="Totale">${ore(m.totale)}</td>
    `;
    gridBody.appendChild(tr);
  });

  // Avviso soglia residuo totale (ferie + permessi) sotto 20h
  const soglia = $('sogliaAlert');
  const ultimo = dati.mesi[11];
  if (ultimo.totale < SOGLIA_ORE) {
    soglia.textContent = `A fine ${dati.anno} il residuo totale è ${ore(ultimo.totale)}: sotto le ${SOGLIA_ORE} ore.`;
    soglia.style.display = 'block';
  } else {
    soglia.style.display = 'none';
  }

  renderRiepilogo(dati);
  renderPrevisione();
  precompilaMese();
}

// Mostra nel form i goduti già salvati per il mese selezionato (e le sue giornate)
function precompilaMese() {
  const i = MESI.indexOf(mese.value);
  const m = ultimiDati && i >= 0 ? ultimiDati.mesi[i] : null;
  ferie.value = m ? oreInCampo(m.godF, impostazioni.formato) : '';
  permessi.value = m ? oreInCampo(m.godP, impostazioni.formato) : '';
  renderGiornate();
  segnaMeseScelto();
}

// ---------------------------------------------------------------------------
// Previsione: residuo di oggi, di fine anno, giornate pianificate e simulazione
// ---------------------------------------------------------------------------

const popupPrevisione = $('popupPrevisione');
const simFino = $('simFino');
const simPeriodi = $('simPeriodi');
const simFerieInfo = $('simFerieInfo');
const simUscita = $('simUscita');
const simFerie = $('simFerie');
const simPermessi = $('simPermessi');
const simEsito = $('simEsito');
// Dati di tutti gli anni, letti all'apertura del popup (la simulazione può passare all'anno dopo)
let datiSimulazione = null;
// Date dopo oggi con una giornata già segnata: già nei totali, quindi niente doppi conteggi
let giorniPianificatiSim = [];

// Riepilogo in cima al popup: residuo di oggi e di fine anno per l'anno a video
function renderPrevisione() {
  if (!ultimiDati) return;
  const r = riepilogoPrevisione(ultimiDati, ultimiDati.giornate, oggiISO());
  const pezzi = [];
  if (r.residuoOggi !== null) pezzi.push(`oggi (${MESI_LABEL[r.iCorrente]}) <b class="${r.residuoOggi < 0 ? 'neg' : ''}">${ore(r.residuoOggi)}</b>`);
  pezzi.push(`fine ${ultimiDati.anno} <b class="${r.residuoFinale < 20 ? 'neg' : ''}">${ore(r.residuoFinale)}</b>`);
  $('previsioneSintesi').innerHTML = `Residuo totale ${ultimiDati.anno}: ` + pezzi.join(', ');
  const p = r.pianificate;
  $('previsionePianificate').textContent = p.giorni === 0
    ? 'Nessuna giornata pianificata dopo oggi.'
    : `Già conteggiate: ${p.giorni === 1 ? '1 giornata pianificata' : `${p.giorni} giornate pianificate`} dopo oggi (ferie ${ore(p.f)}, permessi ${ore(p.p)}).`;
}

// Ore di un giorno di ferie = turno meno pausa (dalle impostazioni ⏱)
function oreGiornoLavoro() {
  try { return oreTurno(turnoCorrente()); } catch (e) { return 0; }
}

// Mesi proponibili: da questo mese fino a dicembre dell'anno dopo (se l'anno esiste)
function riempiSimFino() {
  const oggi = meseDaData(oggiISO());
  const annoMax = anni.includes(String(oggi.anno + 1)) ? oggi.anno + 1 : oggi.anno;
  const scelto = simFino.value;
  simFino.innerHTML = '';
  for (let a = oggi.anno; a <= annoMax; a++) {
    for (let i = a === oggi.anno ? oggi.i : 0; i < 12; i++) {
      simFino.add(new Option(`${MESI_LABEL[i]} ${a}`, `${a}-${i}`));
    }
  }
  simFino.value = scelto && [...simFino.options].some(o => o.value === scelto) ? scelto : `${oggi.anno}-11`;
}

function domaniISO() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Periodi di ferie: una riga dal/al per periodo (un giorno solo = stesse date), ✕ per toglierla
let contaPeriodi = 0;
function aggiungiPeriodo() {
  const n = ++contaPeriodi;
  const riga = document.createElement('div');
  riga.className = 'sim-periodo';
  riga.innerHTML = `
    <div><label for="simDal${n}">Ferie dal</label><input type="date" id="simDal${n}" class="p-dal"></div>
    <div><label for="simAl${n}">al</label><input type="date" id="simAl${n}" class="p-al"></div>
    <button type="button" class="btn-icon p-togli" title="Togli queste ferie" aria-label="Togli queste ferie">✕</button>`;
  const dal = riga.querySelector('.p-dal'), al = riga.querySelector('.p-al');
  dal.min = al.min = domaniISO();
  dal.addEventListener('change', () => {
    // Il campo "al" parte dalla data scelta: per un giorno solo basta la prima data
    if (dal.value && (!al.value || al.value < dal.value)) al.value = dal.value;
    aggiornaInfoFerie();
  });
  al.addEventListener('change', aggiornaInfoFerie);
  riga.querySelector('.p-togli').addEventListener('click', () => {
    riga.remove();
    if (!simPeriodi.children.length) aggiungiPeriodo();
    aggiornaInfoFerie();
  });
  simPeriodi.appendChild(riga);
  return riga;
}
$('btnAggiungiPeriodo').addEventListener('click', () => aggiungiPeriodo().querySelector('.p-dal').focus());

function periodiFerie() {
  return [...simPeriodi.querySelectorAll('.sim-periodo')].map(r => ({
    dal: r.querySelector('.p-dal').value, al: r.querySelector('.p-al').value
  }));
}

function aggiornaInfoFerie() {
  const giorni = new Set();
  periodiFerie().forEach(p => {
    if (p.dal && p.al && p.al >= p.dal) giorniLavorativi(p.dal, p.al).forEach(g => giorni.add(g));
  });
  const n = giorni.size;
  simFerieInfo.textContent = n === 0 ? '' :
    `In tutto ${n === 1 ? '1 giorno lavorativo' : `${n} giorni lavorativi`} = ${ore(n * oreGiornoLavoro())} di ferie (esclusi weekend e festività nazionali).`;
}

// Giornate già segnate da domani in poi (anche negli anni dopo); se la tabella manca, nessuna
async function caricaGiorniPianificati() {
  try {
    const righe = await query('Lettura giornate pianificate', sb.from(GIORNATE_TABLE)
      .select('data, riporto').gte('data', domaniISO()));
    return [...new Set(righe.filter(r => !r.riporto).map(r => r.data))];
  } catch (e) {
    if (classificaErrore(e).tipo === 'tabella-mancante') return [];
    throw e;
  }
}

async function apriPrevisione() {
  if (!ultimiDati) return;
  renderPrevisione();
  riempiSimFino();
  if (!simPeriodi.children.length) aggiungiPeriodo();
  simPeriodi.querySelectorAll('input[type="date"]').forEach(i => { i.min = domaniISO(); });
  aggiornaInfoFerie();
  simEsito.innerHTML = '';
  apriFinestra(popupPrevisione);
  try {
    [datiSimulazione, giorniPianificatiSim] = await Promise.all([caricaTuttiIDati(), caricaGiorniPianificati()]);
  } catch (err) {
    datiSimulazione = null;
    segnalaErrore(err, 'Lettura dei dati per la simulazione', simEsito);
  }
}

function chiudiPrevisione() {
  chiudiFinestra(popupPrevisione);
}

$('btnPrevisione').addEventListener('click', apriPrevisione);
$('btnChiudiPrevisione').addEventListener('click', chiudiPrevisione);
popupPrevisione.addEventListener('click', (e) => { if (e.target === popupPrevisione) chiudiPrevisione(); });

const escapeHTML = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

$('simulaForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!datiSimulazione) {
    if (!simEsito.textContent) simEsito.textContent = 'Dati non ancora letti: chiudi e riapri il popup.';
    return;
  }
  const oggi = oggiISO();
  const [annoFino, iFino] = simFino.value.split('-').map(Number);
  const fine = impostazioni.fine;
  const fineMin = minutiDaOrario(fine);
  // Uscite da confrontare: 15, 30 e 60 minuti prima della fine del turno, più quella scelta
  const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const orari = [15, 30, 60].map(d => hhmm(fineMin - d));
  if (simUscita.value && !orari.includes(simUscita.value)) orari.push(simUscita.value);
  orari.sort().reverse();

  let base, righe;
  try {
    const piano = {
      fino: { anno: annoFino, i: iFino },
      ferie: periodiFerie(),
      giorniPianificati: giorniPianificatiSim,
      oreGiorno: oreGiornoLavoro(),
      extraF: parseOre(simFerie.value, 'Altre ferie') || 0,
      extraP: parseOre(simPermessi.value, 'Altri permessi') || 0
    };
    if (simUscita.value && oreDaOrari({ uscita: simUscita.value }, turnoCorrente()) === 0) {
      throw new ErroreValidazione(`Alle ${simUscita.value} il turno è già finito (fine turno ${fine}): scegli un orario prima.`);
    }
    base = simulaPeriodo(datiSimulazione, oggi, piano);
    righe = orari.map(o => {
      const c = oreDaOrari({ uscita: o }, turnoCorrente());
      return { orario: o, ore: c, sim: c > 0 ? simulaPeriodo(datiSimulazione, oggi, { ...piano, oreUscita: c }) : null };
    }).filter(r => r.sim);
  } catch (err) {
    simEsito.innerHTML = '';
    segnalaErrore(err, 'Simulazione', simEsito);
    return;
  }

  const classe = (n) => n < 0 ? 'neg' : (n < 20 ? 'warn' : 'ok');
  const nomeMese = (m) => `${MESI_LABEL[m.i]} ${m.anno}`;
  const fineLabel = `fine ${MESI_LABEL[iFino]} ${annoFino}`;
  const f = base.finale;
  const ipotesi = [];
  if (base.giorniFerie) ipotesi.push(`${base.giorniFerie} giorni di ferie (${ore(base.oreFerie)})`);
  if (parseOre(simFerie.value, 'Altre ferie')) ipotesi.push(`altre ${ore(parseOre(simFerie.value, 'Altre ferie'))} di ferie`);
  if (parseOre(simPermessi.value, 'Altri permessi')) ipotesi.push(`altri ${ore(parseOre(simPermessi.value, 'Altri permessi'))} di permessi`);
  const avvisi = [];
  if (base.minimo.valore < 0) avvisi.push(`⚠ Già così andresti sotto zero: ${ore(base.minimo.valore)} a fine ${nomeMese(base.minimo)}.`);
  if (base.minimoFerie.valore < 0) avvisi.push(`⚠ Le sole ferie scendono sotto zero (${ore(base.minimoFerie.valore)} a fine ${nomeMese(base.minimoFerie)}): il totale regge grazie ai permessi.`);
  else if (f.resF < 8) avvisi.push(`Le sole ferie a ${fineLabel} restano a ${ore(f.resF)}: un altro giorno di ferie le porterebbe sotto zero.`);
  if (base.giaSegnati) avvisi.push(`${base.giaSegnati === 1 ? '1 giorno di ferie scelto è già segnato' : `${base.giaSegnati} giorni di ferie scelti sono già segnati`} nelle Giornate: è già nel conto, non l'ho contato due volte.`);
  if (base.senzaMaturazione.length) avvisi.push(`⚠ Nessuna maturazione per il ${base.senzaMaturazione.join(', ')}: impostala con 📁, altrimenti conta 0.`);

  const media = base.mediaMax === null ? null : Math.floor(base.mediaMax * 60);
  simEsito.innerHTML = `
    <p>${ipotesi.length ? `Con ${ipotesi.join(', ')}` : 'Senza altre assenze'}, a ${fineLabel}:</p>
    <ul>
      <li>residuo totale <b class="${classe(f.totale)}">${ore(f.totale)}</b> (ferie ${ore(f.resF)}, permessi ${ore(f.resP)})</li>
      <li>punto più basso: <b class="${classe(base.minimo.valore)}">${ore(base.minimo.valore)}</b> a fine ${nomeMese(base.minimo)}</li>
    </ul>
    ${righe.length ? `
    <p>Uscite anticipate da domani: <b>${base.giorniUtili}</b> giorni lavorativi fino a ${fineLabel}${base.giorniFerie ? ', ferie escluse' : ''}${giorniPianificatiSim.length ? ', senza i giorni già segnati nelle Giornate' : ''}.</p>
    <div class="sim-tabella-wrap"><table class="sim-tabella">
      <thead><tr><th>Uscita</th><th>Permesso</th><th>Quante al massimo</th><th>Se tutti i giorni</th></tr></thead>
      <tbody>${righe.map(r => {
        const u = r.sim.uscite;
        const tutti = u.max >= base.giorniUtili;
        return `<tr>
          <td>${escapeHTML(r.orario)}</td>
          <td>${ore(r.ore)}</td>
          <td><b class="${u.max === 0 ? 'neg' : (tutti ? 'ok' : 'warn')}">${u.max}</b>${tutti ? ' (tutti)' : ''}</td>
          <td><b class="${classe(u.tuttiIGiorni.minimo.valore)}">${ore(u.tuttiIGiorni.finale)}</b>${u.tuttiIGiorni.minimo.valore < 0 && u.tuttiIGiorni.finale >= 0 ? ` <span class="sim-nota">(sotto zero a ${MESI_LABEL[u.tuttiIGiorni.minimo.i]})</span>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    ${media !== null ? `<p>In media puoi permetterti fino a <b>${media} minuti</b> di permesso al giorno.</p>` : ''}` : ''}
    ${avvisi.map(a => `<p class="sim-avviso">${a}</p>`).join('')}
    <p class="sim-nota">"Quante al massimo" vale anche facendole tutte subito. Weekend e festività nazionali esclusi, il santo patrono no. Il residuo passa da un anno all'altro così com'è. È solo una simulazione: niente viene salvato.</p>`;
});
mese.addEventListener('change', precompilaMese);

// ---------------------------------------------------------------------------
// Goduti per giorno: il totale del mese lo ricalcola il trigger su goduti_giornalieri
// ---------------------------------------------------------------------------

const giornateCard = $('giornateCard');
const giornataForm = $('giornataForm');
const giornataData = $('giornataData');
const giornataFerie = $('giornataFerie');
const giornataPermessi = $('giornataPermessi');
const giornataNota = $('giornataNota');
const btnAggiungiGiornata = $('btnAggiungiGiornata');
const giornateMsg = $('giornateMsg');

// Il pannello parte SEMPRE chiuso (decisione di Gabriele del 30/11/2026): niente memoria
// dell'ultimo stato. Tolgo la vecchia preferenza salvata, che lo faceva ripartire aperto.
try { localStorage.removeItem('mie-ferie:giornate-aperte'); } catch (e) { /* storage non disponibile: niente da togliere */ }

function giornateMeseSelezionato() {
  const i = MESI.indexOf(mese.value);
  if (!ultimiDati || !ultimiDati.giornate || i < 0) return [];
  return giornateDelMese(ultimiDati.giornate, ultimiDati.anno, i);
}

// Con il dettaglio giornaliero il totale del mese non si modifica a mano (si sommerebbe due volte)
function aggiornaBloccoMese(bloccato) {
  ferie.disabled = bloccato;
  permessi.disabled = bloccato;
  btnSalva.disabled = bloccato;
  $('meseHint').textContent = bloccato
    ? `Il totale di ${MESI_LABEL[MESI.indexOf(mese.value)]} è la somma delle giornate: modificale nel pannello Giornate in alto.`
    : '';
}

function renderGiornate() {
  const i = MESI.indexOf(mese.value);
  giornateMsg.textContent = '';
  if (!ultimiDati || i < 0) {
    giornateCard.style.display = 'none';
    aggiornaBloccoMese(false);
    return;
  }
  giornateCard.style.display = 'block';
  $('giornateMese').textContent = `${MESI_LABEL[i]} ${ultimiDati.anno}`;
  const lista = $('giornateLista');

  if (ultimiDati.giornate === null) {
    // Tabella non ancora creata su Supabase
    aggiornaBloccoMese(false);
    $('giornateTotale').textContent = '';
    $('giornateConteggio').textContent = '';
    giornataForm.style.display = 'none';
    lista.innerHTML = '<p class="giornate-vuoto">Dettaglio giornaliero non ancora attivo: va lanciato <code>supabase/giornate.sql</code> su Supabase.</p>';
    return;
  }
  giornataForm.style.display = '';

  const giornate = giornateMeseSelezionato();
  aggiornaBloccoMese(giornate.length > 0);
  const m = ultimiDati.mesi[i];
  $('giornateTotale').textContent = `Nel mese: ferie ${ore(m.godF)}, permessi ${ore(m.godP)}`;
  const nGiorni = giornate.filter(g => !g.riporto).length;
  $('giornateConteggio').textContent = nGiorni === 0 ? '' : (nGiorni === 1 ? '1 giornata' : `${nGiorni} giornate`);

  // La data si può scegliere in tutto l'anno: cambiando mese il pannello lo segue (vedi listener sotto).
  // Se la data non è nel mese mostrato, va su oggi (se è in questo mese) o sul primo del mese.
  const anno = parseInt(ultimiDati.anno, 10);
  const { min, max } = limitiMese(anno, i);
  giornataData.min = limitiMese(anno, 0).min;
  giornataData.max = limitiMese(anno, 11).max;
  if (!giornataData.value || giornataData.value < min || giornataData.value > max) {
    const oggi = oggiISO();
    giornataData.value = oggi >= min && oggi <= max ? oggi : min;
  }
  aggiornaSuggerimentoTurno();

  if (giornate.length === 0) {
    lista.innerHTML = (m.godF > 0 || m.godP > 0)
      ? `<p class="giornate-vuoto">Il totale di ${MESI_LABEL[i]} è stato registrato senza dettaglio. Aggiungendo una giornata, quel totale resta come voce di riporto.</p>`
      : `<p class="giornate-vuoto">Nessuna giornata registrata in ${MESI_LABEL[i]}.</p>`;
    return;
  }

  const dataIT = (d) => { const [y, mm, dd] = d.split('-'); return `${dd}/${mm}/${y}`; };
  lista.innerHTML = `
    <table class="giornate-table">
      <thead><tr><th>Data</th><th class="num">Ferie</th><th class="num">Permessi</th><th>Nota</th><th></th></tr></thead>
      <tbody></tbody>
    </table>`;
  const tbody = lista.querySelector('tbody');
  const oggi = oggiISO();
  giornate.forEach(g => {
    const tr = document.createElement('tr');
    const pianificata = !g.riporto && g.data > oggi;
    if (g.riporto) tr.className = 'riporto';
    else if (pianificata) tr.className = 'pianificata';
    tr.innerHTML = `
      <td>${g.riporto ? 'Riporto' : dataIT(g.data)}${pianificata ? ' <span class="tag-pianificata">pianificata</span>' : ''}</td>
      <td class="num">${ore(parseFloat(g.ferie_ore), false)}</td>
      <td class="num">${ore(parseFloat(g.permessi_ore), false)}</td>
      <td class="nota"></td>
      <td class="elimina"><button type="button" title="Elimina">✕</button></td>`;
    tr.querySelector('.nota').textContent = g.nota || ''; // testo libero: mai come HTML
    tr.querySelector('button').addEventListener('click', () => eliminaGiornata(g));
    tbody.appendChild(tr);
  });
}

giornataForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const i = MESI.indexOf(mese.value);
  if (!ultimiDati || !ultimiDati.giornate || i < 0) return;
  giornateMsg.textContent = '';

  let piano;
  try {
    const m = ultimiDati.mesi[i];
    piano = pianificaGiornata(
      { data: giornataData.value, ferie: giornataFerie.value, permessi: giornataPermessi.value, nota: giornataNota.value },
      { anno: ultimiDati.anno, i, godF: m.godF, godP: m.godP, numeroGiornate: giornateMeseSelezionato().length }
    );
  } catch (err) {
    segnalaErrore(err, 'Giornata', giornateMsg);
    return;
  }
  if (piano.riporto) {
    const r = piano.riporto;
    const ok = confirm(`${MESI_LABEL[i]} ha già un totale senza dettaglio (ferie ${ore(r.ferie_ore)}, permessi ${ore(r.permessi_ore)}).\n\n` +
      `Lo tengo come voce di riporto e aggiungo la giornata?`);
    if (!ok) return;
  }

  btnAggiungiGiornata.disabled = true;
  try {
    // Prima il riporto, poi la giornata: se la seconda fallisce il totale del mese resta quello di prima
    if (piano.riporto) await query(`Riporto di ${MESI_LABEL[i]}`, sb.from(GIORNATE_TABLE).insert(piano.riporto));
    await query('Aggiunta giornata', sb.from(GIORNATE_TABLE).insert(piano.riga));
    giornataFerie.value = '';
    giornataPermessi.value = '';
    giornataNota.value = '';
    giornataEntrata.value = '';
    giornataUscita.value = '';
    if (await caricaGriglia()) show(`Giornata del ${giornataData.value.split('-').reverse().join('/')} aggiunta.`, 'ok');
  } catch (err) {
    segnalaErrore(err, 'Aggiunta giornata', giornateMsg);
  } finally {
    btnAggiungiGiornata.disabled = false;
  }
});

// --- Permesso dagli orari e pulsanti rapidi ---
const giornataEntrata = $('giornataEntrata');
const giornataUscita = $('giornataUscita');
const turnoInfo = $('turnoInfo');

function turnoCorrente() {
  return { inizio: impostazioni.inizio, fine: impostazioni.fine, pausaInizio: impostazioni.pausaInizio, pausaFine: impostazioni.pausaFine };
}

function aggiornaSuggerimentoTurno() {
  const pausa = impostazioni.pausaInizio ? `, pausa ${impostazioni.pausaInizio}–${impostazioni.pausaFine}` : '';
  turnoInfo.textContent = `Turno ${impostazioni.inizio}–${impostazioni.fine}${pausa} (⏱ per cambiarlo)`;
}

// Entrata o uscita cambiata: calcola i permessi e propone una nota se è vuota
function calcolaDaOrari() {
  giornateMsg.textContent = '';
  if (!giornataEntrata.value && !giornataUscita.value) return;
  try {
    const h = oreDaOrari({ entrata: giornataEntrata.value, uscita: giornataUscita.value }, turnoCorrente());
    giornataPermessi.value = h > 0 ? oreInCampo(h, impostazioni.formato) : '';
    if (!giornataNota.value.trim() || giornataNota.dataset.auto === '1') {
      const parti = [];
      if (giornataEntrata.value) parti.push(`entrato ${giornataEntrata.value}`);
      if (giornataUscita.value) parti.push(`uscito ${giornataUscita.value}`);
      giornataNota.value = parti.join(', ');
      giornataNota.dataset.auto = '1';
    }
    if (h === 0) giornateMsg.textContent = 'Nessun permesso: l\'orario è dentro il turno.';
  } catch (err) {
    segnalaErrore(err, 'Calcolo orari', giornateMsg);
  }
}
// Il pannello giornate sta sopra il selettore del mese: è la data scelta a decidere il mese mostrato
giornataData.addEventListener('change', () => {
  const pos = meseDaData(giornataData.value);
  if (!ultimiDati || !pos || pos.anno !== parseInt(ultimiDati.anno, 10) || MESI[pos.i] === mese.value) return;
  mese.value = MESI[pos.i];
  precompilaMese();
});
giornataEntrata.addEventListener('change', calcolaDaOrari);
giornataUscita.addEventListener('change', calcolaDaOrari);
giornataNota.addEventListener('input', () => { delete giornataNota.dataset.auto; });

// +15 / +30 / +45 / +60 minuti di permesso
document.querySelectorAll('.btn-rapido').forEach(b => b.addEventListener('click', () => {
  let attuale = 0;
  try { attuale = parseOre(giornataPermessi.value, 'Permessi') || 0; } catch (e) { attuale = 0; }
  giornataPermessi.value = oreInCampo(arrotonda2(attuale + parseInt(b.dataset.minuti, 10) / 60), impostazioni.formato);
}));

// Export CSV di tutte le giornate dell'anno a video
$('btnEsportaGiornate').addEventListener('click', () => {
  if (!ultimiDati || !ultimiDati.giornate) return;
  if (ultimiDati.giornate.length === 0) { giornateMsg.textContent = `Nessuna giornata nel ${ultimiDati.anno} da esportare.`; return; }
  // BOM: così Excel riconosce l'UTF-8 (accenti nelle note)
  const blob = new Blob(['﻿' + csvGiornate(ultimiDati.giornate, oggiISO(), impostazioni.formato)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mie-ferie-giornate-${ultimiDati.anno}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  show(`Esportate ${ultimiDati.giornate.length} giornate del ${ultimiDati.anno}.`, 'ok');
});

async function eliminaGiornata(g) {
  const cosa = g.riporto ? 'la voce di riporto' : `la giornata del ${g.data.split('-').reverse().join('/')}`;
  if (!confirm(`Elimino ${cosa} (ferie ${ore(parseFloat(g.ferie_ore))}, permessi ${ore(parseFloat(g.permessi_ore))})?`)) return;
  try {
    await query('Eliminazione giornata', sb.from(GIORNATE_TABLE).delete().eq('id', g.id));
    if (await caricaGriglia()) show('Giornata eliminata.', 'ok');
  } catch (err) {
    segnalaErrore(err, 'Eliminazione giornata', giornateMsg);
  }
}

// Griglia vuota senza numeri: nessun anno, oppure lettura fallita (mai residui parziali)
function svuotaGriglia(messaggio) {
  ultimiDati = null;
  apBar.style.display = 'none';
  $('sogliaAlert').style.display = 'none';
  gridBody.innerHTML = messaggio
    ? `<tr class="row-info"><td colspan="5" class="info-msg">${messaggio}</td></tr>`
    : '';
  $('riepilogo').hidden = true;
  renderPrevisione();
  precompilaMese();
}

let caricamentoId = 0;
async function caricaGriglia() {
  const anno = selAnno.value;
  if (!anno) {
    currentAnno = null;
    svuotaGriglia('Nessun anno: aggiungine uno dal menu, Gestione anni.');
    return true;
  }
  currentAnno = anno;
  // Se si cambia anno prima che il caricamento precedente finisca, vince l'ultimo
  const mioId = ++caricamentoId;
  svuotaGriglia();
  show('Caricamento...', 'info');

  try {
    const dati = await calcolaAnno(anno);
    if (mioId !== caricamentoId) return false;
    ultimiDati = dati;
    render(dati);
    show('', 'info');

    // Popup AP automatico solo se la lettura è riuscita, l'AP manca davvero ed è l'anno in corso
    if (!dati.apConfigurato && anno === String(new Date().getFullYear())) {
      setTimeout(() => apriPopupAP(anno, dati.suggerimentoF, dati.suggerimentoP), 400);
    }
    return true;
  } catch (e) {
    if (mioId !== caricamentoId) return false;
    svuotaGriglia('Dati non disponibili: riprova ricaricando la pagina.');
    segnalaErrore(e, `Caricamento del ${anno}`);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Salvataggio goduti
// ---------------------------------------------------------------------------

function leggiCampoOre(input, nome) {
  // Con type="number" un testo non valido arriva come stringa vuota: non va scambiato per "vuoto"
  if (input.validity && input.validity.badInput) throw new ErroreValidazione(`${nome}: valore non valido.`);
  return parseOre(input.value, nome);
}

async function inviaDati() {
  const anno = selAnno.value;
  const i = MESI.indexOf(mese.value);
  if (!anno || i < 0 || !ultimiDati || ultimiDati.anno !== String(anno)) {
    show('Dati dell\'anno non caricati: attendi o ricarica la pagina prima di salvare.', 'err');
    return;
  }
  if (giornateMeseSelezionato().length > 0) {
    show(`${MESI_LABEL[i]} ha il dettaglio giornaliero: modifica le giornate.`, 'err');
    return;
  }

  let piano;
  try {
    piano = pianificaSalvataggio(ultimiDati.mesi[i], leggiCampoOre(ferie, 'Ferie'), leggiCampoOre(permessi, 'Permessi'));
  } catch (e) {
    segnalaErrore(e, 'Salvataggio');
    return;
  }
  if (piano.cambi.length === 0) {
    show('Nessuna modifica da salvare.', 'info');
    return;
  }
  if (piano.sovrascritti.length > 0) {
    const righe = piano.sovrascritti.map(c => `${c.nome} di ${MESI_LABEL[i]}: ${ore(c.da)} → ${ore(c.a)}`).join('\n');
    if (!confirm(`Modifico i valori già salvati?\n\n${righe}`)) return;
  }

  btnSalva.disabled = true;
  show('Invio in corso...', 'info');
  try {
    await query(`Salvataggio di ${MESI_LABEL[i]}`, sb.from(GODUTI_TABLE).upsert({
      anno: parseInt(anno, 10),
      mese: MESI[i],
      ferie_ore: piano.f,
      permessi_ore: piano.p,
      updated_at: new Date().toISOString()
    }, { onConflict: 'anno,mese' }));
    // Il salvataggio è riuscito anche se poi la rilettura fallisce (caricaGriglia lo segnala da sé)
    if (await caricaGriglia()) show(`Salvato ${MESI_LABEL[i]}.`, 'ok');
  } catch (e) {
    segnalaErrore(e, `Salvataggio di ${MESI_LABEL[i]}`);
  } finally {
    // Riattiva il form, a meno che il mese selezionato abbia il dettaglio giornaliero
    aggiornaBloccoMese(giornateMeseSelezionato().length > 0);
  }
}

// ---------------------------------------------------------------------------
// Popup AP
// ---------------------------------------------------------------------------

function apriPopupAP(anno, suggerimentoF, suggerimentoP) {
  apAnnoSpan.textContent = anno;
  apFerieInput.value = suggerimentoF ?? '';
  apPermessiInput.value = suggerimentoP ?? '';
  apMsg.textContent = '';
  apriFinestra(popupAP);
  apFerieInput.focus();
}

function chiudiPopupAP() {
  chiudiFinestra(popupAP);
  apMsg.textContent = '';
}

$('btnAnnullaAP').addEventListener('click', chiudiPopupAP);
popupAP.addEventListener('click', (e) => { if (e.target === popupAP) chiudiPopupAP(); });

// Bottone "Imposta AP" della barra: popup con il suggerimento calcolato per l'anno a video
btnModificaAP.addEventListener('click', () => {
  if (!currentAnno) return;
  const d = ultimiDati && ultimiDati.anno === String(currentAnno) ? ultimiDati : null;
  apriPopupAP(currentAnno, d ? d.suggerimentoF : '', d ? d.suggerimentoP : '');
});

btnConfermaAP.addEventListener('click', async () => {
  const anno = apAnnoSpan.textContent;
  // L'AP può essere negativo (ore anticipate), quindi niente parseOre qui
  const leggi = (input, nome) => {
    const s = input.value.trim().replace(',', '.');
    if (s === '') return null;
    const n = Number(s);
    if (!isFinite(n) || Math.abs(n) > 1000) throw new ErroreValidazione(`${nome}: valore non valido.`);
    return arrotonda2(n);
  };
  let f, p;
  try {
    f = leggi(apFerieInput, 'Ferie AP');
    p = leggi(apPermessiInput, 'Permessi AP');
    if (f === null && p === null) throw new ErroreValidazione('Inserisci almeno un valore.');
  } catch (e) {
    segnalaErrore(e, 'Salvataggio AP', apMsg);
    return;
  }
  btnConfermaAP.disabled = true;
  try {
    await query(`Salvataggio AP ${anno}`, sb.from(ANNO_AP_TABLE).upsert({
      anno: parseInt(anno, 10),
      ap_ferie: f ?? 0,
      ap_permessi: p ?? 0,
      bloccato: true,
      ap_configurato: true,
      updated_at: new Date().toISOString()
    }, { onConflict: 'anno' }));
    chiudiPopupAP();
    if (await caricaGriglia()) show('AP salvato e bloccato.', 'ok');
  } catch (e) {
    // L'errore resta nel popup, così i valori inseriti non si perdono
    segnalaErrore(e, `Salvataggio AP ${anno}`, apMsg);
  } finally {
    btnConfermaAP.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Gestione anni
// ---------------------------------------------------------------------------

function apriPopupAnni() {
  aggiornaListaAnni();
  anniMsg.textContent = '';
  apriFinestra(popupAnni);
}

function chiudiPopupAnni() {
  chiudiFinestra(popupAnni);
  anniMsg.textContent = '';
}

$('btnChiudiAnni').addEventListener('click', chiudiPopupAnni);
popupAnni.addEventListener('click', (e) => { if (e.target === popupAnni) chiudiPopupAnni(); });

function aggiornaListaAnni() {
  listaAnni.innerHTML = '';
  anni.forEach(a => {
    const row = document.createElement('div');
    row.className = 'anno-row';
    row.innerHTML = `<span>${a}</span><button title="Rimuovi anno">✕</button>`;
    row.querySelector('button').addEventListener('click', () => rimuoviAnnoDaUI(a));
    listaAnni.appendChild(row);
  });
}

function aggiornaSelectAnni() {
  selAnno.innerHTML = '';
  anni.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a;
    opt.textContent = a;
    selAnno.appendChild(opt);
  });
  const annoCorrente = String(new Date().getFullYear());
  selAnno.value = anni.includes(annoCorrente) ? annoCorrente : (anni[anni.length - 1] || '');
  currentAnno = selAnno.value || null;
}

async function aggiungiAnnoDaUI() {
  const anno = nuovoAnnoInput.value.trim();
  if (!/^\d{4}$/.test(anno) || anno < '2000' || anno > '2100') {
    anniMsg.textContent = 'Inserisci un anno valido (2000–2100).';
    return;
  }
  if (anni.includes(anno)) {
    anniMsg.textContent = 'Anno già presente.';
    return;
  }
  btnAggiungiAnno.disabled = true;
  try {
    await query(`Aggiunta del ${anno}`, sb.from(ANNI_TABLE).upsert({ anno: parseInt(anno, 10) }, { onConflict: 'anno' }));
    anni.push(anno);
    anni.sort();
    aggiornaSelectAnni();
    selAnno.value = anno;
    nuovoAnnoInput.value = '';
    chiudiPopupAnni();
    if (await caricaGriglia()) show('Anno ' + anno + ' aggiunto.', 'ok');
  } catch (e) {
    segnalaErrore(e, `Aggiunta del ${anno}`, anniMsg);
  } finally {
    btnAggiungiAnno.disabled = false;
  }
}

async function rimuoviAnnoDaUI(anno) {
  const msg = `Togliere il ${anno} dalla lista degli anni?\n\n` +
    `Goduti, AP e maturazione del ${anno} restano salvati: se riaggiungi l'anno ricompaiono.`;
  if (!confirm(msg)) return;
  try {
    await query(`Rimozione del ${anno}`, sb.from(ANNI_TABLE).delete().eq('anno', parseInt(anno, 10)));
    const eraVisualizzato = currentAnno === anno;
    anni = anni.filter(a => a !== anno);
    aggiornaSelectAnni();
    aggiornaListaAnni();
    show('Anno ' + anno + ' tolto dalla lista.', 'ok');
    // aggiornaSelectAnni ha già scelto un altro anno (o nessuno): ricarica se la griglia mostrava quello tolto
    if (eraVisualizzato) caricaGriglia();
  } catch (e) {
    segnalaErrore(e, `Rimozione del ${anno}`, anniMsg);
  }
}

// ---------------------------------------------------------------------------
// Importazione maturazione da CSV (file scelto dal PC, non più nella repo)
// ---------------------------------------------------------------------------

function apriPopupMaturation() {
  maturationFileInput.value = '';
  maturationMsg.textContent = '';
  // Ore al mese precompilate: quelle dell'anno a video (gennaio) o, se mancano, dell'anno precedente
  const anno = currentAnno;
  $('maturazioneAnno').textContent = anno || '';
  $('maturazioneAnnoBtn').textContent = anno || '';
  let f = '', p = '';
  if (ultimiDati && ultimiDati.maturazioneCaricata) {
    f = ultimiDati.mesi[0].matF; p = ultimiDati.mesi[0].matP;
  } else if (ultimiDati && ultimiDati.maturazionePrecedente) {
    f = ultimiDati.maturazionePrecedente.f; p = ultimiDati.maturazionePrecedente.p;
  }
  $('maturazioneFerie').value = f === '' ? '' : oreInCampo(f, 'decimale');
  $('maturazionePermessi').value = p === '' ? '' : oreInCampo(p, 'decimale');
  apriFinestra(popupMaturation);
}

// Stesse ore maturate in tutti i 12 mesi dell'anno a video (niente più CSV per gli anni nuovi)
$('maturazioneForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const anno = currentAnno;
  if (!anno) return;
  maturationMsg.textContent = '';
  let f, p;
  try {
    f = parseOre($('maturazioneFerie').value, 'Ferie al mese');
    p = parseOre($('maturazionePermessi').value, 'Permessi al mese');
    if (f === null || p === null) throw new ErroreValidazione('Inserisci le ore di ferie e di permessi maturate al mese.');
    if (f > 40 || p > 40) throw new ErroreValidazione('Più di 40 ore maturate al mese? Controlla i valori.');
  } catch (err) {
    segnalaErrore(err, 'Maturazione', maturationMsg);
    return;
  }
  // Se l'anno ha già una maturazione diversa (es. mesi diversi dal CSV) chiede conferma
  if (ultimiDati && ultimiDati.anno === String(anno) && ultimiDati.maturazioneCaricata) {
    const diverso = ultimiDati.mesi.some(m => m.matF !== f || m.matP !== p);
    if (diverso && !confirm(`Il ${anno} ha già una maturazione. La sostituisco con ${fmtIT(f)} ore di ferie e ${fmtIT(p)} di permessi in ogni mese?`)) return;
  }
  const btn = $('btnSalvaMaturazione');
  btn.disabled = true;
  try {
    const adesso = new Date().toISOString();
    await query(`Maturazione ${anno}`, sb.from(MATURAZIONE_TABLE).upsert(
      MESI.map(m => ({ anno: parseInt(anno, 10), mese: m, ferie_maturata: f, permessi_maturati: p, updated_at: adesso })),
      { onConflict: 'anno,mese' }));
    chiudiPopupMaturation();
    if (await caricaGriglia()) show(`Maturazione del ${anno} salvata.`, 'ok');
  } catch (err) {
    segnalaErrore(err, `Maturazione ${anno}`, maturationMsg);
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Impostazioni: orario di lavoro e formato ore
// ---------------------------------------------------------------------------

const popupImpostazioni = $('popupImpostazioni');
const impMsg = $('impMsg');

async function caricaImpostazioni() {
  try {
    const r = await query('Lettura impostazioni', sb.from(IMPOSTAZIONI_TABLE)
      .select('inizio_turno, fine_turno, pausa_inizio, pausa_fine, formato_ore').maybeSingle());
    const hhmm = (t) => t ? String(t).slice(0, 5) : '';
    impostazioni = r ? {
      inizio: hhmm(r.inizio_turno), fine: hhmm(r.fine_turno),
      pausaInizio: hhmm(r.pausa_inizio), pausaFine: hhmm(r.pausa_fine),
      formato: r.formato_ore === 'hhmm' ? 'hhmm' : 'decimale'
    } : { ...IMPOSTAZIONI_PREDEFINITE };
  } catch (e) {
    // Senza impostazioni il sito funziona con i valori predefiniti: lo segnalo solo in console
    if (classificaErrore(e).tipo !== 'tabella-mancante') console.error('[mie-ferie] Impostazioni non lette:', e);
    impostazioni = { ...IMPOSTAZIONI_PREDEFINITE };
  }
}

function apriImpostazioni() {
  $('impInizio').value = impostazioni.inizio;
  $('impFine').value = impostazioni.fine;
  $('impPausaInizio').value = impostazioni.pausaInizio;
  $('impPausaFine').value = impostazioni.pausaFine;
  document.querySelector(`input[name="impFormato"][value="${impostazioni.formato}"]`).checked = true;
  impMsg.textContent = '';
  apriFinestra(popupImpostazioni);
}

function chiudiImpostazioni() {
  chiudiFinestra(popupImpostazioni);
}

$('btnImpostazioni').addEventListener('click', apriImpostazioni);
$('btnAnnullaImpostazioni').addEventListener('click', chiudiImpostazioni);
popupImpostazioni.addEventListener('click', (e) => { if (e.target === popupImpostazioni) chiudiImpostazioni(); });

$('impostazioniForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nuove = {
    inizio: $('impInizio').value, fine: $('impFine').value,
    pausaInizio: $('impPausaInizio').value, pausaFine: $('impPausaFine').value,
    formato: document.querySelector('input[name="impFormato"]:checked').value
  };
  try {
    if (!nuove.inizio || !nuove.fine || nuove.fine <= nuove.inizio) throw new ErroreValidazione('La fine del turno deve essere dopo l\'inizio.');
    if (!!nuove.pausaInizio !== !!nuove.pausaFine) throw new ErroreValidazione('Indica sia l\'inizio sia la fine della pausa (oppure nessuno dei due).');
    if (nuove.pausaInizio && (nuove.pausaFine <= nuove.pausaInizio || nuove.pausaInizio < nuove.inizio || nuove.pausaFine > nuove.fine)) {
      throw new ErroreValidazione('La pausa deve stare dentro il turno.');
    }
  } catch (err) {
    segnalaErrore(err, 'Impostazioni', impMsg);
    return;
  }
  const btn = $('btnSalvaImpostazioni');
  btn.disabled = true;
  try {
    await query('Salvataggio impostazioni', sb.from(IMPOSTAZIONI_TABLE).upsert({
      inizio_turno: nuove.inizio, fine_turno: nuove.fine,
      pausa_inizio: nuove.pausaInizio || null, pausa_fine: nuove.pausaFine || null,
      formato_ore: nuove.formato, updated_at: new Date().toISOString()
    }, { onConflict: 'utente' }));
    impostazioni = nuove;
    chiudiImpostazioni();
    if (ultimiDati) render(ultimiDati); // ridisegna tutto nel nuovo formato
    show('Impostazioni salvate.', 'ok');
  } catch (err) {
    segnalaErrore(err, 'Salvataggio impostazioni', impMsg);
  } finally {
    btn.disabled = false;
  }
});

function chiudiPopupMaturation() {
  maturationMsg.textContent = '';
  chiudiFinestra(popupMaturation);
}

async function importaMaturationDaFile() {
  const file = maturationFileInput.files && maturationFileInput.files[0];
  if (!file) {
    maturationMsg.textContent = 'Seleziona un file CSV.';
    return;
  }
  const match = file.name.match(/Mie Ferie\s*-\s*(\d{4})\.csv$/i);
  if (!match) {
    maturationMsg.textContent = 'Nome file non valido. Usa il formato "Mie Ferie - YYYY.csv".';
    return;
  }
  const anno = parseInt(match[1], 10);

  btnConfermaMaturation.disabled = true;
  try {
    const righe = parseCSV(await file.text());
    // Righe 2 e 3 (indici 1,2): maturazione ferie/permessi, colonne C..N (indici 2..13) = gennaio..dicembre
    const rowFerie = righe[1] || [];
    const rowPermessi = righe[2] || [];
    if (!String(rowFerie[0] || '').toUpperCase().startsWith('FERIE') || !String(rowPermessi[0] || '').toUpperCase().startsWith('PERMESSI')) {
      throw new ErroreValidazione('Il file non ha le righe FERIE e PERMESSI del foglio "Mie Ferie".');
    }
    const adesso = new Date().toISOString();
    const upsertRows = MESI.map((m, i) => ({
      anno, mese: m,
      ferie_maturata: parseIT(rowFerie[i + 2]),
      permessi_maturati: parseIT(rowPermessi[i + 2]),
      updated_at: adesso
    }));
    // Una sola richiesta per i 12 mesi (prima erano 12 in serie)
    await query(`Importazione maturazione ${anno}`, sb.from(MATURAZIONE_TABLE).upsert(upsertRows, { onConflict: 'anno,mese' }));
    chiudiPopupMaturation();
    if (await caricaGriglia()) show('Maturazione importata per il ' + anno + '.', 'ok');
  } catch (e) {
    segnalaErrore(e, 'Importazione', maturationMsg);
  } finally {
    btnConfermaMaturation.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Backup JSON
// ---------------------------------------------------------------------------

async function esportaBackup() {
  const tabelle = [ANNI_TABLE, GODUTI_TABLE, ANNO_AP_TABLE, MATURAZIONE_TABLE];
  try {
    // Passa dal client sb così usa il token della sessione (le regole RLS lo richiedono)
    const dati = await Promise.all(tabelle.map(t => query(`Lettura ${t}`, sb.from(t).select('*'))));
    const backup = Object.fromEntries(tabelle.map((t, i) => [t, dati[i]]));
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mie-ferie-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    show('Backup esportato.', 'ok');
  } catch (e) {
    segnalaErrore(e, 'Backup');
  }
}

// ---------------------------------------------------------------------------
// Report annuale
// ---------------------------------------------------------------------------

function apriReport() {
  if (!currentAnno) return;
  chiudiStorico();
  $('reportSection').style.display = 'block';
  $('reportAnno').textContent = currentAnno;
  caricaReport();
  // Il report sta in fondo alla pagina: aperto dal menu in cima, ci si porta lì
  // (scorrimento istantaneo: quello "smooth" veniva interrotto dal contenuto che si carica)
  $('reportSection').scrollIntoView({ block: 'start' });
}

function chiudiReport() {
  $('reportSection').style.display = 'none';
}

async function caricaReport() {
  const riepilogo = $('reportRiepilogo');
  const confronto = $('reportConfronto');
  riepilogo.innerHTML = '<p class="loading">Calcolo in corso…</p>';
  confronto.innerHTML = '';

  let datiDi;
  try {
    // 3 query per tutti gli anni insieme (prima: 3 query per ogni anno, in serie)
    datiDi = await caricaTuttiIDati();
  } catch (e) {
    riepilogo.innerHTML = '';
    segnalaErrore(e, 'Report', riepilogo);
    return;
  }

  const annoSel = currentAnno;
  const tSel = sommaMesi(datiDi(annoSel));
  riepilogo.innerHTML = `
    <div class="report-cards">
      <div class="report-card">
        <span class="report-card-label">Maturato totale</span>
        <span class="report-card-val">${ore(tSel.matF + tSel.matP)}</span>
        <span class="report-card-sub">ferie ${ore(tSel.matF)}, permessi ${ore(tSel.matP)}</span>
      </div>
      <div class="report-card">
        <span class="report-card-label">Goduti totale</span>
        <span class="report-card-val">${ore(tSel.godF + tSel.godP)}</span>
        <span class="report-card-sub">ferie ${ore(tSel.godF)}, permessi ${ore(tSel.godP)}</span>
      </div>
      <div class="report-card ${tSel.residuoFinale < 20 ? 'report-card-warn' : ''}">
        <span class="report-card-label">Residuo finale</span>
        <span class="report-card-val">${ore(tSel.residuoFinale)}</span>
        <span class="report-card-sub">AP ${ore(tSel.apTot)}</span>
      </div>
    </div>
  `;

  const righe = anni.map(a => ({ anno: a, t: sommaMesi(datiDi(a)), selezionato: a === String(annoSel) }));
  confronto.innerHTML = `
    <table class="report-table">
      <thead>
        <tr><th>Anno</th><th>Maturato</th><th>Goduti</th><th>AP</th><th>Residuo</th></tr>
      </thead>
      <tbody>
        ${righe.map(r => `
          <tr class="${r.selezionato ? 'report-row-sel' : ''}">
            <td data-label="Anno">${r.anno}</td>
            <td data-label="Maturato">${ore(r.t.matF + r.t.matP)}</td>
            <td data-label="Goduti">${ore(r.t.godF + r.t.godP)}</td>
            <td data-label="AP">${ore(r.t.apTot)}</td>
            <td data-label="Residuo" class="${r.t.residuoFinale < 20 ? 'report-res-warn' : ''}">${ore(r.t.residuoFinale)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

// ---------------------------------------------------------------------------
// Storico modifiche goduti (tabella scritta da un trigger, vedi supabase/storico.sql)
// ---------------------------------------------------------------------------

function apriStorico() {
  if (!currentAnno) return;
  chiudiReport();
  $('storicoSection').style.display = 'block';
  $('storicoAnno').textContent = currentAnno;
  caricaStorico(currentAnno);
  $('storicoSection').scrollIntoView({ block: 'start' });
}

function chiudiStorico() {
  $('storicoSection').style.display = 'none';
}

async function caricaStorico(anno) {
  const box = $('storicoLista');
  box.innerHTML = '<p class="loading">Carico lo storico…</p>';
  let righe;
  try {
    righe = await query('Lettura storico', sb.from(STORICO_TABLE)
      .select('mese, operazione, ferie_prima, permessi_prima, ferie_dopo, permessi_dopo, quando')
      .eq('anno', parseInt(anno, 10))
      .order('quando', { ascending: false })
      .limit(200));
  } catch (e) {
    if (classificaErrore(e).tipo === 'tabella-mancante') {
      console.error('[mie-ferie] Storico non attivo:', e);
      box.innerHTML = '<p class="info-msg">Storico non ancora attivo: va lanciato <code>supabase/storico.sql</code> su Supabase.</p>';
      return;
    }
    box.innerHTML = '';
    segnalaErrore(e, 'Storico', box);
    return;
  }
  if (righe.length === 0) {
    box.innerHTML = `<p class="info-msg">Nessuna modifica registrata per il ${anno}.</p>`;
    return;
  }
  const oreStorico = (n) => n === null || n === undefined ? '—' : ore(parseFloat(n), false);
  const cambio = (prima, dopo) => prima === dopo ? oreStorico(dopo) : `${oreStorico(prima)} → ${oreStorico(dopo)}`;
  const nomeOp = { INSERT: 'Nuovo', UPDATE: 'Modifica', DELETE: 'Cancellato' };
  const quando = (t) => new Date(t).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  box.innerHTML = `
    <table class="report-table">
      <thead><tr><th>Quando</th><th>Mese</th><th>Ferie</th><th>Permessi</th><th>Tipo</th></tr></thead>
      <tbody>
        ${righe.map(r => `
          <tr>
            <td data-label="Quando">${quando(r.quando)}</td>
            <td data-label="Mese">${MESI_LABEL[MESI.indexOf(r.mese)] || r.mese}</td>
            <td data-label="Ferie">${cambio(r.ferie_prima, r.ferie_dopo)}</td>
            <td data-label="Permessi">${cambio(r.permessi_prima, r.permessi_dopo)}</td>
            <td data-label="Tipo">${nomeOp[r.operazione] || r.operazione}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

// ---------------------------------------------------------------------------
// Avvio e login (Supabase Auth)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Menu laterale (☰): le voci sono i vecchi pulsanti (stessi id e gestori), qui solo apri/chiudi
// ---------------------------------------------------------------------------

const menuLaterale = $('menuLaterale');
const btnMenu = $('btnMenu');

function apriMenu() {
  document.body.classList.add('menu-aperto');
  menuLaterale.inert = false;
  btnMenu.setAttribute('aria-expanded', 'true');
  menuLaterale.querySelector('.menu-voce').focus();
}

function chiudiMenu(rimettiFuoco = false) {
  if (!document.body.classList.contains('menu-aperto')) return;
  document.body.classList.remove('menu-aperto');
  menuLaterale.inert = true;
  btnMenu.setAttribute('aria-expanded', 'false');
  if (rimettiFuoco) btnMenu.focus();
}

btnMenu.addEventListener('click', apriMenu);
$('btnChiudiMenu').addEventListener('click', () => chiudiMenu(true));
$('menuSfondo').addEventListener('click', () => chiudiMenu(true));
document.addEventListener('keydown', (e) => {
  if (gestisciTastoFinestra(e)) return;
  if (e.key === 'Escape') chiudiMenu(true);
});
// Clic su una voce: il suo gestore apre il popup, poi (in risalita) il menu si chiude
menuLaterale.addEventListener('click', (e) => { if (e.target.closest('.menu-voce')) chiudiMenu(); });

$('btnExportBackup').addEventListener('click', esportaBackup);
$('btnReport').addEventListener('click', apriReport);
$('btnChiudiReport').addEventListener('click', chiudiReport);
$('btnStampaReport').addEventListener('click', () => window.print());
$('btnStorico').addEventListener('click', apriStorico);
$('btnChiudiStorico').addEventListener('click', chiudiStorico);
// Niente onclick/onchange nell'HTML: la Content-Security-Policy li bloccherebbe
selAnno.addEventListener('change', caricaGriglia);
$('btnImportaMaturation').addEventListener('click', apriPopupMaturation);
$('btnGestisciAnni').addEventListener('click', apriPopupAnni);
btnSalva.addEventListener('click', inviaDati);
btnAggiungiAnno.addEventListener('click', aggiungiAnnoDaUI);
btnConfermaMaturation.addEventListener('click', importaMaturationDaFile);
$('btnChiudiMaturation').addEventListener('click', chiudiPopupMaturation);

async function loadAnni() {
  // Gli anni stanno solo nella tabella "anni"; le impostazioni servono prima di disegnare
  try {
    [anni] = await Promise.all([caricaAnniDaSupabase(), caricaImpostazioni()]);
  } catch (e) {
    svuotaGriglia('Dati non disponibili: riprova ricaricando la pagina.');
    segnalaErrore(e, 'Caricamento degli anni');
    return;
  }
  aggiornaSelectAnni();
  mese.value = MESI[new Date().getMonth()];
  caricaGriglia();
}

// Le regole RLS concedono i dati solo all'utente autenticato: senza sessione
// si vede soltanto il riquadro di accesso.
// Dal 21/12/2026 si entra solo con Google (scelta di Gabriele: tutte le sue app con Google).
// Supabase porta a Google e torna qui con la sessione nell'indirizzo: la legge supabase-js da
// solo e onAuthStateChange avvia l'app. L'account con la stessa email resta quello di sempre.
const btnGoogle = $('btnGoogle');
const loginMsg = $('loginMsg');
let appAvviata = false;

function mostraLogin() {
  appAvviata = false;
  document.body.classList.add('non-autenticato');
  svuotaGriglia();
  chiudiReport();
  chiudiStorico();
  chiudiPrevisione();
  chiudiMenu();
  btnGoogle.disabled = false;
  btnGoogle.focus();
}

function avviaApp() {
  document.body.classList.remove('non-autenticato');
  loginMsg.textContent = '';
  // al ritorno da Google l'indirizzo finisce con "#…" (token o il solo "#"): si ripulisce
  if (location.href.includes('#')) history.replaceState(null, '', location.pathname + location.search);
  if (appAvviata) return; // SIGNED_IN può arrivare più volte (es. al ritorno sulla scheda)
  appAvviata = true;
  // Fuori dalla callback di onAuthStateChange: chiamare Supabase lì dentro può bloccarsi
  setTimeout(loadAnni, 0);
}

btnGoogle.addEventListener('click', async () => {
  loginMsg.textContent = '';
  btnGoogle.disabled = true;
  try {
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname }
    });
    if (error) throw error;
    // la pagina passa a Google: il pulsante resta spento finché non si torna
  } catch (err) {
    segnalaErrore(err, 'Accesso', loginMsg);
    btnGoogle.disabled = false;
  }
});

// Ritorno da Google con un errore (es. account non tra quelli ammessi): Supabase lo scrive
// nell'indirizzo. Si spiega e si ripulisce l'indirizzo.
{
  const parametri = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1));
  if (parametri.get('error')) {
    loginMsg.textContent = 'Accesso con Google non riuscito: questo account non è abilitato.';
    history.replaceState(null, '', location.pathname);
  }
}

$('btnLogout').addEventListener('click', () => sb.auth.signOut());

sb.auth.onAuthStateChange((event, session) => {
  if (session) avviaApp();
  else mostraLogin();
});
