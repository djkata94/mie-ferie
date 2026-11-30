// Logica pura di mie-ferie: niente DOM, niente Supabase.
// Usata dal sito (caricata prima di app.js) e dai test Node (tests/logica.test.js)
// e dagli script di importazione (scripts/lib.js).

const MESI = ["GENNAIO","FEBBRAIO","MARZO","APRILE","MAGGIO","GIUGNO","LUGLIO","AGOSTO","SETTEMBRE","OTTOBRE","NOVEMBRE","DICEMBRE"];
const MESI_LABEL = ["Gennaio","Febbraio","Marzo","Aprile","Maggio","Giugno","Luglio","Agosto","Settembre","Ottobre","Novembre","Dicembre"];
const MAX_ORE_MESE = 200;

function arrotonda2(n) {
  return Math.round(n * 100) / 100;
}

// Numero all'italiana dal CSV del foglio: "13,33" → 13.33; vuoto o "-" → 0
function parseIT(s) {
  if (s === null || s === undefined) return 0;
  const t = String(s).trim();
  if (t === '' || t === '-') return 0;
  return parseFloat(t.replace(',', '.')) || 0;
}

function fmtIT(n) {
  return n.toFixed(2).replace('.', ',');
}

// Parser CSV minimo: campi tra virgolette (con la virgola decimale dentro), righe vuote saltate
function parseCSV(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const row = [];
    let i = 0;
    while (i < line.length) {
      let field = '';
      if (line[i] === '"') {
        i++;
        while (i < line.length && line[i] !== '"') field += line[i++];
        i++;
      } else {
        while (i < line.length && line[i] !== ',') field += line[i++];
      }
      row.push(field);
      if (i < line.length && line[i] === ',') i++;
    }
    rows.push(row);
  }
  return rows;
}

// Residui mese per mese, come le celle C7…N7 del foglio:
// residuo = residuo precedente + maturazione − goduti, ferie e permessi separati, partendo dall'AP.
// maturazione e goduti: 12 elementi { f, p } (gennaio … dicembre).
function calcolaResidui(apFerie, apPermessi, maturazione, goduti) {
  const mesi = [];
  let resF = apFerie;
  let resP = apPermessi;
  for (let i = 0; i < 12; i++) {
    const mat = maturazione[i] || { f: 0, p: 0 };
    const god = goduti[i] || { f: 0, p: 0 };
    resF += mat.f - god.f;
    resP += mat.p - god.p;
    mesi.push({
      nome: MESI_LABEL[i],
      matF: mat.f, matP: mat.p, godF: god.f, godP: god.p,
      resF, resP, totale: resF + resP
    });
  }
  return mesi;
}

// Righe Supabase di UN anno → dati pronti per griglia e report.
// righe = { maturazione: [{mese, ferie_maturata, permessi_maturati}], ap: {…} | null, goduti: [{mese, ferie_ore, permessi_ore}] }
function costruisciAnno(anno, righe) {
  const perMese = (lista, campoF, campoP) => MESI.map(m => {
    const r = (lista || []).find(x => x.mese === m);
    return r ? { f: parseFloat(r[campoF]) || 0, p: parseFloat(r[campoP]) || 0 } : { f: 0, p: 0 };
  });
  const ap = righe.ap || null;
  // AP valido solo se confermato dal popup (bloccato + ap_configurato)
  const apConfigurato = !!ap && ap.bloccato === true && ap.ap_configurato === true;
  const apFerie = apConfigurato ? (parseFloat(ap.ap_ferie) || 0) : 0;
  const apPermessi = apConfigurato ? (parseFloat(ap.ap_permessi) || 0) : 0;
  return {
    anno: String(anno),
    apFerie, apPermessi, apConfigurato,
    maturazioneCaricata: (righe.maturazione || []).length > 0,
    mesi: calcolaResidui(
      apFerie, apPermessi,
      perMese(righe.maturazione, 'ferie_maturata', 'permessi_maturati'),
      perMese(righe.goduti, 'ferie_ore', 'permessi_ore')
    )
  };
}

// Suggerimento AP di un anno = residuo di dicembre dell'anno precedente
function suggerimentoAP(datiAnnoPrecedente) {
  if (!datiAnnoPrecedente) return { ferie: 0, permessi: 0 };
  const dic = datiAnnoPrecedente.mesi[11];
  return { ferie: arrotonda2(dic.resF), permessi: arrotonda2(dic.resP) };
}

function sommaMesi(dati) {
  let matF = 0, matP = 0, godF = 0, godP = 0;
  dati.mesi.forEach(m => { matF += m.matF; matP += m.matP; godF += m.godF; godP += m.godP; });
  const residuoFinale = dati.mesi.length ? dati.mesi[dati.mesi.length - 1].totale : 0;
  return { matF, matP, godF, godP, residuoFinale, apTot: dati.apFerie + dati.apPermessi };
}

class ErroreValidazione extends Error {
  constructor(messaggio) {
    super(messaggio);
    this.name = 'ErroreValidazione';
  }
}

// Campo ore del form: '' = "non modificare" (null), altrimenti ore tra 0 e MAX_ORE_MESE.
// Accetta decimali ("1,5", "1.5") e ore:minuti ("1:30").
function parseOre(testo, nome) {
  const s = String(testo === undefined || testo === null ? '' : testo).trim();
  if (s === '') return null;
  let n;
  const hm = /^(\d{1,3}):([0-5]\d)$/.exec(s);
  if (hm) n = parseInt(hm[1], 10) + parseInt(hm[2], 10) / 60;
  else if (s.includes(':')) throw new ErroreValidazione(`${nome}: scrivi le ore come 1:30 oppure 1,5.`);
  else n = Number(s.replace(',', '.'));
  if (!isFinite(n) || n < 0) throw new ErroreValidazione(`${nome}: inserisci un numero di ore maggiore o uguale a 0.`);
  if (n > MAX_ORE_MESE) throw new ErroreValidazione(`${nome}: ${fmtIT(n)} ore in un mese sono troppe (massimo ${MAX_ORE_MESE}).`);
  return arrotonda2(n);
}

// Cosa salvare per un mese. attuale = { godF, godP }; nuovaF/nuovaP = numero o null (campo vuoto).
// Campo vuoto = mantieni il valore attuale (un tempo veniva salvato 0, cancellando il dato).
function pianificaSalvataggio(attuale, nuovaF, nuovaP) {
  if (nuovaF === null && nuovaP === null) {
    throw new ErroreValidazione('Inserisci le ore di ferie o di permessi (0 per azzerare).');
  }
  const f = nuovaF === null ? attuale.godF : nuovaF;
  const p = nuovaP === null ? attuale.godP : nuovaP;
  const cambi = [];
  if (f !== attuale.godF) cambi.push({ nome: 'Ferie', da: attuale.godF, a: f });
  if (p !== attuale.godP) cambi.push({ nome: 'Permessi', da: attuale.godP, a: p });
  // Da confermare solo se si sovrascrive un valore già registrato (diverso da 0)
  return { f, p, cambi, sovrascritti: cambi.filter(c => c.da !== 0) };
}

// --- Goduti per giorno (tabella goduti_giornalieri) ---
const MAX_ORE_GIORNO = 24;
const MAX_NOTA = 200;
const NOTA_RIPORTO = 'Totale registrato prima del dettaglio giornaliero';

// "2026-03-15" → { anno: 2026, i: 2 } (i = indice del mese 0..11)
function meseDaData(dataISO) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dataISO || ''));
  if (!m) return null;
  const i = parseInt(m[2], 10) - 1;
  const giorno = parseInt(m[3], 10);
  const giorniNelMese = new Date(Date.UTC(parseInt(m[1], 10), i + 1, 0)).getUTCDate();
  if (i < 0 || i > 11 || giorno < 1 || giorno > giorniNelMese) return null;
  return { anno: parseInt(m[1], 10), i };
}

// Primo e ultimo giorno del mese, in formato ISO (per i limiti del campo data)
function limitiMese(anno, i) {
  const mm = String(i + 1).padStart(2, '0');
  const ultimo = new Date(Date.UTC(anno, i + 1, 0)).getUTCDate();
  return { min: `${anno}-${mm}-01`, max: `${anno}-${mm}-${String(ultimo).padStart(2, '0')}` };
}

function giornateDelMese(giornate, anno, i) {
  return (giornate || [])
    .filter(g => { const m = meseDaData(g.data); return m && m.anno === parseInt(anno, 10) && m.i === i; })
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : (a.id || 0) - (b.id || 0)));
}

// Valida una nuova giornata e dice se prima serve la voce di riporto.
// input: { data, ferie, permessi, nota } (ferie/permessi come testo del form)
// mese: { anno, i, godF, godP, numeroGiornate } = stato attuale del mese selezionato
function pianificaGiornata(input, mese) {
  const pos = meseDaData(input.data);
  if (!pos) throw new ErroreValidazione('Data non valida.');
  if (pos.anno !== parseInt(mese.anno, 10) || pos.i !== mese.i) {
    throw new ErroreValidazione(`La data deve essere in ${MESI_LABEL[mese.i]} ${mese.anno}.`);
  }
  const f = parseOre(input.ferie, 'Ferie') || 0;
  const p = parseOre(input.permessi, 'Permessi') || 0;
  if (f === 0 && p === 0) throw new ErroreValidazione('Inserisci le ore di ferie o di permessi della giornata.');
  if (f > MAX_ORE_GIORNO || p > MAX_ORE_GIORNO) throw new ErroreValidazione(`In un giorno al massimo ${MAX_ORE_GIORNO} ore.`);
  const nota = String(input.nota || '').trim();
  if (nota.length > MAX_NOTA) throw new ErroreValidazione(`Nota troppo lunga (massimo ${MAX_NOTA} caratteri).`);

  // Il mese ha già un totale ma nessuna giornata: quel totale diventa una voce di riporto,
  // altrimenti il ricalcolo (somma delle giornate) lo cancellerebbe.
  const serveRiporto = mese.numeroGiornate === 0 && (mese.godF > 0 || mese.godP > 0);
  return {
    riga: { data: input.data, ferie_ore: f, permessi_ore: p, nota: nota || null, riporto: false },
    riporto: serveRiporto
      ? { data: limitiMese(pos.anno, pos.i).min, ferie_ore: mese.godF, permessi_ore: mese.godP, nota: NOTA_RIPORTO, riporto: true }
      : null
  };
}

// --- Formato delle ore: 'decimale' (7,50h) oppure 'hhmm' (7:30) ---

// Testo da mostrare. unita = aggiunge "h" in formato decimale (in h:mm i due punti bastano).
function formattaOre(n, formato, unita = true) {
  if (formato === 'hhmm') {
    const minuti = Math.round(Math.abs(n) * 60);
    const segno = n < 0 && minuti > 0 ? '-' : '';
    return `${segno}${Math.floor(minuti / 60)}:${String(minuti % 60).padStart(2, '0')}`;
  }
  return fmtIT(n) + (unita ? 'h' : '');
}

// Valore da mettere in un campo del form (rileggibile da parseOre)
function oreInCampo(n, formato) {
  if (formato === 'hhmm') return formattaOre(n, 'hhmm');
  return String(arrotonda2(n)).replace('.', ',');
}

// --- Permesso calcolato dagli orari di entrata/uscita ---

// "18:30" → 1110 minuti; null se non valido
function minutiDaOrario(hhmm) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  const h = parseInt(m[1], 10), min = parseInt(m[2], 10);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

// Ore di permesso per un'entrata in ritardo e/o un'uscita anticipata, rispetto al turno.
// turno = { inizio, fine, pausaInizio, pausaFine } come "HH:MM" (pausa facoltativa):
// la pausa non conta, quindi uscire alle 13:00 con pausa 13-14 e fine 18:30 = 4,5 ore.
function oreDaOrari({ entrata, uscita }, turno) {
  const inizio = minutiDaOrario(turno.inizio);
  const fine = minutiDaOrario(turno.fine);
  if (inizio === null || fine === null || fine <= inizio) throw new ErroreValidazione('Orario di lavoro non valido nelle impostazioni.');
  const pi = minutiDaOrario(turno.pausaInizio);
  const pf = minutiDaOrario(turno.pausaFine);
  const lavorato = (a, b) => {
    if (b <= a) return 0;
    const sovrapposizione = pi !== null && pf !== null ? Math.max(0, Math.min(b, pf) - Math.max(a, pi)) : 0;
    return (b - a) - sovrapposizione;
  };
  const e = entrata ? minutiDaOrario(entrata) : inizio;
  const u = uscita ? minutiDaOrario(uscita) : fine;
  if (e === null) throw new ErroreValidazione('Orario di entrata non valido.');
  if (u === null) throw new ErroreValidazione('Orario di uscita non valido.');
  if (u <= e) throw new ErroreValidazione('L\'uscita deve essere dopo l\'entrata.');
  const previsto = lavorato(inizio, fine);
  const effettivo = lavorato(Math.max(inizio, e), Math.min(fine, u));
  return arrotonda2((previsto - effettivo) / 60);
}

// Ore di una giornata intera: turno meno pausa (es. 09:00-18:30 con pausa 13:00-14:30 = 8)
function oreTurno(turno) {
  const inizio = minutiDaOrario(turno.inizio);
  const fine = minutiDaOrario(turno.fine);
  if (inizio === null || fine === null || fine <= inizio) throw new ErroreValidazione('Orario di lavoro non valido nelle impostazioni.');
  const pi = minutiDaOrario(turno.pausaInizio);
  const pf = minutiDaOrario(turno.pausaFine);
  const pausa = pi !== null && pf !== null ? Math.max(0, Math.min(fine, pf) - Math.max(inizio, pi)) : 0;
  return arrotonda2((fine - inizio - pausa) / 60);
}

// --- Calendario lavorativo: lunedì-venerdì, escluse le festività nazionali italiane ---
// (il santo patrono della città non è incluso: varia da comune a comune)

const FESTE_FISSE = ['01-01', '01-06', '04-25', '05-01', '06-02', '08-15', '11-01', '12-08', '12-25', '12-26'];

function utcDaISO(s) {
  const [a, m, g] = s.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, g));
}
const isoDaUTC = (d) => d.toISOString().slice(0, 10);

// Domenica di Pasqua, calendario gregoriano (algoritmo di Meeus/Jones/Butcher) → "AAAA-MM-GG"
function pasqua(anno) {
  const a = anno % 19, b = Math.floor(anno / 100), c = anno % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mese = Math.floor((h + l - 7 * m + 114) / 31), giorno = ((h + l - 7 * m + 114) % 31) + 1;
  return `${anno}-${String(mese).padStart(2, '0')}-${String(giorno).padStart(2, '0')}`;
}

// Festività nazionali di un anno, Pasquetta compresa
function festivita(anno) {
  const feste = new Set(FESTE_FISSE.map(md => `${anno}-${md}`));
  const pasquetta = utcDaISO(pasqua(anno));
  pasquetta.setUTCDate(pasquetta.getUTCDate() + 1);
  feste.add(isoDaUTC(pasquetta));
  return feste;
}

// Giorni lavorativi tra due date comprese ("AAAA-MM-GG") → elenco di date ISO
function giorniLavorativi(dalISO, alISO) {
  if (!meseDaData(dalISO) || !meseDaData(alISO) || dalISO > alISO) return [];
  const feste = {};
  const giorni = [];
  for (const d = utcDaISO(dalISO); isoDaUTC(d) <= alISO; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = isoDaUTC(d);
    const anno = d.getUTCFullYear();
    if (!feste[anno]) feste[anno] = festivita(anno);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !feste[anno].has(iso)) giorni.push(iso);
  }
  return giorni;
}

// --- Simulazione: "fino a fine <mese>, se prendo queste ferie, quante uscite anticipate posso fare?" ---

const MAX_MESI_SIMULAZIONE = 24;

// datiDi(anno) → dati dell'anno come costruisciAnno. oggiISO = "AAAA-MM-GG".
// piano = {
//   fino: { anno, i }            ultimo mese del periodo (il residuo si guarda a fine mese)
//   ferie: [{ dal, al }]         facoltativi: periodi di ferie (contano i giorni lavorativi;
//                                un giorno solo = dal e al uguali)
//   giorniPianificati: [ISO]     date con una giornata già segnata (goduti_giornalieri): le sue
//                                ore sono già nei totali, quindi non si contano due volte
//   oreGiorno                    ore di un giorno di ferie (turno meno pausa)
//   extraF, extraP               facoltative: altre ore, contate subito (ipotesi prudente)
//   oreUscita                    facoltativa: ore di permesso di un'uscita anticipata
// }
// Si parte dal residuo di fine mese scorso; i goduti già registrati (anche pianificati) restano.
// Tra un anno e l'altro il residuo prosegue: il conto non dipende dall'AP del nuovo anno.
// Le uscite valgono da domani, nei giorni lavorativi senza ferie e senza giornate già segnate.
function simulaPeriodo(datiDi, oggiISO, piano) {
  const oggi = meseDaData(oggiISO);
  if (!oggi) throw new ErroreValidazione('Data di oggi non valida.');
  const fino = piano.fino;
  const quantiMesi = fino ? (fino.anno - oggi.anno) * 12 + (fino.i - oggi.i) + 1 : 0;
  if (!fino || quantiMesi < 1) throw new ErroreValidazione('Scegli un mese da oggi in avanti.');
  if (quantiMesi > MAX_MESI_SIMULAZIONE) throw new ErroreValidazione(`Al massimo ${MAX_MESI_SIMULAZIONE} mesi in avanti.`);
  const fineISO = limitiMese(fino.anno, fino.i).max;
  const domani = utcDaISO(oggiISO);
  domani.setUTCDate(domani.getUTCDate() + 1);
  const domaniISO = isoDaUTC(domani);

  // Giorni di ferie del piano: più periodi, senza contare due volte un giorno né una giornata già segnata
  const pianificati = new Set(piano.giorniPianificati || []);
  const periodi = (piano.ferie || []).filter(p => p && (p.dal || p.al));
  const setFerie = new Set();
  const giaSegnati = new Set();
  periodi.forEach((p, k) => {
    const quale = periodi.length > 1 ? ` (periodo ${k + 1})` : '';
    if (!meseDaData(p.dal) || !meseDaData(p.al)) throw new ErroreValidazione(`Indica sia il primo sia l'ultimo giorno di ferie${quale}.`);
    if (p.al < p.dal) throw new ErroreValidazione(`L'ultimo giorno di ferie deve venire dopo il primo${quale}.`);
    if (p.dal <= oggiISO) throw new ErroreValidazione(`Le ferie da simulare devono cominciare da domani in poi${quale}.`);
    if (p.al > fineISO) throw new ErroreValidazione(`Le ferie finiscono dopo il mese scelto${quale}: sposta "Fino a fine" più avanti.`);
    const giorni = giorniLavorativi(p.dal, p.al);
    if (giorni.length === 0) throw new ErroreValidazione(`Nessun giorno lavorativo${quale}: è un weekend o una festività.`);
    giorni.forEach(g => {
      if (pianificati.has(g)) { giaSegnati.add(g); return; }
      setFerie.add(g);
    });
  });
  const giorniFerie = [...setFerie].sort();
  const oreGiorno = piano.oreGiorno || 0;
  if (giorniFerie.length && oreGiorno <= 0) throw new ErroreValidazione('Orario di lavoro non valido nelle impostazioni.');
  const utili = giorniLavorativi(domaniISO, fineISO).filter(g => !setFerie.has(g) && !pianificati.has(g));

  // Residuo di partenza: fine del mese scorso
  const datiOggi = datiDi(oggi.anno);
  let resF = oggi.i === 0 ? datiOggi.apFerie : datiOggi.mesi[oggi.i - 1].resF;
  let resP = oggi.i === 0 ? datiOggi.apPermessi : datiOggi.mesi[oggi.i - 1].resP;

  const mesi = [];
  const senzaMaturazione = [];
  let utiliCumulati = 0;
  for (let n = 0; n < quantiMesi; n++) {
    const anno = oggi.anno + Math.floor((oggi.i + n) / 12);
    const i = (oggi.i + n) % 12;
    const dati = datiDi(anno);
    if (!dati.maturazioneCaricata && !senzaMaturazione.includes(anno)) senzaMaturazione.push(anno);
    const m = dati.mesi[i];
    const pref = `${anno}-${String(i + 1).padStart(2, '0')}-`;
    const ferieMese = giorniFerie.filter(g => g.startsWith(pref)).length * oreGiorno;
    resF += m.matF - m.godF - ferieMese - (n === 0 ? (piano.extraF || 0) : 0);
    resP += m.matP - m.godP - (n === 0 ? (piano.extraP || 0) : 0);
    utiliCumulati += utili.filter(g => g.startsWith(pref)).length;
    mesi.push({ anno, i, resF, resP, totale: resF + resP, utiliCumulati });
  }

  const piuBasso = (valore) => mesi.reduce((min, m) => {
    const v = valore(m);
    return v < min.valore ? { valore: v, anno: m.anno, i: m.i } : min;
  }, { valore: Infinity });
  const ultimo = mesi[mesi.length - 1];

  // Uscite anticipate: le ore escono dal totale (ferie + permessi), mese per mese.
  // max = quante se ne possono fare anche concentrandole all'inizio, senza mai andare sotto zero.
  let uscite = null;
  const c = piano.oreUscita || 0;
  if (c > 0) {
    let max = utili.length;
    mesi.forEach(m => {
      if (c * m.utiliCumulati > m.totale) max = Math.min(max, Math.max(0, Math.floor(m.totale / c + 1e-9)));
    });
    const conUscite = (m) => m.totale - c * m.utiliCumulati;
    uscite = {
      ore: c,
      max,
      tuttiIGiorni: { finale: conUscite(ultimo), finaleP: ultimo.resP - c * ultimo.utiliCumulati, minimo: piuBasso(conUscite) }
    };
  }
  // Permesso medio al giorno sostenibile (in ore), spalmato su tutti i giorni utili
  let mediaMax = null;
  mesi.forEach(m => {
    if (m.utiliCumulati > 0) {
      const v = Math.max(0, m.totale) / m.utiliCumulati;
      if (mediaMax === null || v < mediaMax) mediaMax = v;
    }
  });

  return {
    mesi,
    finale: { resF: ultimo.resF, resP: ultimo.resP, totale: ultimo.totale },
    minimo: piuBasso(m => m.totale),
    minimoFerie: piuBasso(m => m.resF),
    giorniFerie: giorniFerie.length,
    oreFerie: giorniFerie.length * oreGiorno,
    giaSegnati: giaSegnati.size,
    giorniUtili: utili.length,
    dal: domaniISO,
    uscite,
    mediaMax,
    senzaMaturazione
  };
}

// Riepilogo per la card Previsione. oggiISO = "AAAA-MM-GG".
// Le giornate con data dopo oggi sono "pianificate" (già nei totali dei mesi futuri).
function riepilogoPrevisione(dati, giornate, oggiISO) {
  const oggi = meseDaData(oggiISO);
  const annoDati = parseInt(dati.anno, 10);
  let iCorrente = null;
  if (oggi && oggi.anno === annoDati) iCorrente = oggi.i;
  else if (oggi && oggi.anno > annoDati) iCorrente = 11;
  const pianificate = { f: 0, p: 0, giorni: 0 };
  (giornate || []).forEach(g => {
    if (!g.riporto && g.data > oggiISO) {
      pianificate.f += parseFloat(g.ferie_ore) || 0;
      pianificate.p += parseFloat(g.permessi_ore) || 0;
      pianificate.giorni++;
    }
  });
  return {
    iCorrente,
    residuoOggi: iCorrente === null ? null : dati.mesi[iCorrente].totale,
    residuoFinale: dati.mesi[11].totale,
    pianificate
  };
}

// --- Export CSV delle giornate (Excel italiano: ";" e virgola decimale) ---
function csvGiornate(giornate, oggiISO, formato) {
  const cella = (v) => {
    let s = String(v === null || v === undefined ? '' : v);
    // Niente formule eseguite all'apertura in Excel (CSV injection)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const ore = (n) => formato === 'hhmm' ? formattaOre(n, 'hhmm') : fmtIT(n);
  const righe = [['Data', 'Ferie (ore)', 'Permessi (ore)', 'Nota', 'Tipo'].join(';')];
  [...(giornate || [])].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0)).forEach(g => {
    const tipo = g.riporto ? 'Riporto' : (g.data > oggiISO ? 'Pianificata' : 'Goduta');
    righe.push([
      g.data.split('-').reverse().join('/'),
      ore(parseFloat(g.ferie_ore) || 0),
      ore(parseFloat(g.permessi_ore) || 0),
      cella(g.nota || ''),
      tipo
    ].join(';'));
  });
  return righe.join('\r\n') + '\r\n';
}

// Classifica un errore (di Supabase, di rete o di validazione) per decidere cosa dire all'utente.
// tipi: validazione | rete | sessione | permesso | tabella-mancante | altro
function classificaErrore(e) {
  const err = e && e.cause ? e.cause : e;
  if (!err) return { tipo: 'altro', messaggio: 'errore sconosciuto.' };
  if (err.name === 'ErroreValidazione' || (e && e.name === 'ErroreValidazione')) {
    return { tipo: 'validazione', messaggio: (e.message || err.message) };
  }
  const codice = String(err.code || '');
  const testo = String(err.message || err) + ' ' + String(err.details || '');
  if (/Failed to fetch|NetworkError|Load failed|AbortError|TimeoutError|timed out|network/i.test(testo) ||
      err.name === 'AbortError' || err.name === 'TimeoutError') {
    return { tipo: 'rete', messaggio: 'connessione a Supabase non riuscita (rete assente o troppo lenta). Riprova tra poco.' };
  }
  if (codice === 'PGRST301' || codice === 'PGRST303' || /JWT|jwt expired|refresh token|not authenticated/i.test(testo)) {
    return { tipo: 'sessione', messaggio: 'sessione scaduta: accedi di nuovo.' };
  }
  if (codice === '42501' || /row-level security|permission denied/i.test(testo)) {
    return { tipo: 'permesso', messaggio: 'Supabase ha rifiutato l\'operazione (permessi). Esci e rientra; se continua controlla le regole RLS.' };
  }
  if (codice === 'PGRST205' || codice === '42P01' || /does not exist|schema cache/i.test(testo)) {
    return { tipo: 'tabella-mancante', messaggio: 'tabella non trovata su Supabase.' };
  }
  return { tipo: 'altro', messaggio: String(err.message || err) };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    MESI, MESI_LABEL, MAX_ORE_MESE,
    arrotonda2, parseIT, fmtIT, parseCSV,
    calcolaResidui, costruisciAnno, suggerimentoAP, sommaMesi,
    ErroreValidazione, parseOre, pianificaSalvataggio, classificaErrore,
    MAX_ORE_GIORNO, NOTA_RIPORTO, meseDaData, limitiMese, giornateDelMese, pianificaGiornata,
    formattaOre, oreInCampo, minutiDaOrario, oreDaOrari, riepilogoPrevisione, csvGiornate,
    pasqua, festivita, giorniLavorativi, simulaPeriodo, MAX_MESI_SIMULAZIONE, oreTurno
  };
} else if (typeof globalThis !== 'undefined') {
  // Caricato come modulo ES (Edge Function supabase/functions/ferie-feed, in Deno): le stesse
  // formule del sito, senza copiarle. Nel browser questo oggetto è in più e non viene usato.
  globalThis.MieFerieLogica = {
    MESI, MESI_LABEL, arrotonda2, calcolaResidui, costruisciAnno, sommaMesi, meseDaData, riepilogoPrevisione
  };
}
