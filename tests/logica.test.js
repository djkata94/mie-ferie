// Test della logica pura, senza dipendenze: npm test  (oppure: node --test "tests/**/*.test.js")
// Riferimento: il foglio Google "Mie Ferie" 2026 (riga RESIDUO AL MESE e celle O9/O10).

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logica.js');

const MAT_2026 = L.MESI.map(mese => ({ mese, ferie_maturata: 13.33, permessi_maturati: 8.67 }));
const GODUTI_2026 = [[16, 8.5], [0, 6.5], [0, 7.5], [8, 6], [0, 5], [8, 5.5], [40, 3.75], [40, 1.5], [5, 0], [0, 6.75]]
  .map(([f, p], i) => ({ mese: L.MESI[i], ferie_ore: f, permessi_ore: p }));
const AP_2026 = { ap_ferie: -19.33, ap_permessi: -12.41, bloccato: true, ap_configurato: true };
const RESIDUI_FOGLIO_2026 = [-34.24, -18.74, -4.24, 3.76, 20.76, 29.26, 7.51, -11.99, 5.01, 20.26, 42.26, 64.26];

const anno2026 = () => L.costruisciAnno(2026, { maturazione: MAT_2026, ap: AP_2026, goduti: GODUTI_2026 });

test('2026: residui mese per mese identici al foglio Google', () => {
  const dati = anno2026();
  assert.deepEqual(dati.mesi.map(m => L.arrotonda2(m.totale)), RESIDUI_FOGLIO_2026);
});

test('2026: dicembre ferie 23,63 e permessi 40,63 (celle O9 e O10)', () => {
  const dic = anno2026().mesi[11];
  assert.equal(L.fmtIT(dic.resF), '23,63');
  assert.equal(L.fmtIT(dic.resP), '40,63');
});

test('i mesi senza goduti salvati contano 0 (novembre e dicembre 2026)', () => {
  const dati = anno2026();
  assert.equal(dati.mesi[10].godF, 0);
  assert.equal(dati.mesi[11].godP, 0);
});

test('AP non confermato (bloccato ma senza ap_configurato) = si parte da 0', () => {
  const dati = L.costruisciAnno(2027, {
    maturazione: MAT_2026, goduti: [],
    ap: { ap_ferie: 50, ap_permessi: 50, bloccato: true, ap_configurato: false }
  });
  assert.equal(dati.apConfigurato, false);
  assert.equal(dati.apFerie, 0);
  assert.equal(L.arrotonda2(dati.mesi[0].totale), 22);
  assert.equal(L.arrotonda2(dati.mesi[11].totale), 264);
});

test('anno senza maturazione: segnalato e residui solo da AP e goduti', () => {
  const dati = L.costruisciAnno(2031, { maturazione: [], ap: null, goduti: [] });
  assert.equal(dati.maturazioneCaricata, false);
  assert.equal(dati.mesi[11].totale, 0);
});

test('suggerimento AP 2027 = residuo di dicembre 2026', () => {
  assert.deepEqual(L.suggerimentoAP(anno2026()), { ferie: 23.63, permessi: 40.63 });
  assert.deepEqual(L.suggerimentoAP(null), { ferie: 0, permessi: 0 });
});

test('sommaMesi 2026: totali maturati, goduti e residuo finale', () => {
  const t = L.sommaMesi(anno2026());
  assert.equal(L.arrotonda2(t.godF), 117);
  assert.equal(L.arrotonda2(t.godP), 51);
  assert.equal(L.arrotonda2(t.residuoFinale), 64.26);
  assert.equal(L.arrotonda2(t.apTot), -31.74);
});

test('parseOre: vuoto = null, virgola decimale, limiti', () => {
  assert.equal(L.parseOre('', 'Ferie'), null);
  assert.equal(L.parseOre('  ', 'Ferie'), null);
  assert.equal(L.parseOre('7,5', 'Ferie'), 7.5);
  assert.equal(L.parseOre('0', 'Ferie'), 0);
  assert.equal(L.parseOre('3.333', 'Ferie'), 3.33);
  assert.throws(() => L.parseOre('-1', 'Ferie'), L.ErroreValidazione);
  assert.throws(() => L.parseOre('201', 'Ferie'), /troppe/);
  assert.throws(() => L.parseOre('abc', 'Ferie'), L.ErroreValidazione);
});

test('pianificaSalvataggio: campo vuoto non azzera il valore salvato (bug TODO 4)', () => {
  const piano = L.pianificaSalvataggio({ godF: 8, godP: 6 }, 10, null);
  assert.equal(piano.f, 10);
  assert.equal(piano.p, 6);
  assert.deepEqual(piano.cambi.map(c => c.nome), ['Ferie']);
  assert.equal(piano.sovrascritti.length, 1);
});

test('pianificaSalvataggio: 0 esplicito azzera, conferma solo se c\'era un valore', () => {
  const azzera = L.pianificaSalvataggio({ godF: 8, godP: 6 }, null, 0);
  assert.equal(azzera.p, 0);
  assert.equal(azzera.sovrascritti.length, 1);
  const nuovo = L.pianificaSalvataggio({ godF: 0, godP: 0 }, 8, null);
  assert.equal(nuovo.sovrascritti.length, 0);
  assert.equal(L.pianificaSalvataggio({ godF: 8, godP: 6 }, 8, 6).cambi.length, 0);
  assert.throws(() => L.pianificaSalvataggio({ godF: 0, godP: 0 }, null, null), L.ErroreValidazione);
});

test('classificaErrore: rete, sessione, permessi, tabella mancante, validazione', () => {
  assert.equal(L.classificaErrore({ message: 'TypeError: Failed to fetch', code: '' }).tipo, 'rete');
  assert.equal(L.classificaErrore({ name: 'TimeoutError', message: 'signal timed out' }).tipo, 'rete');
  assert.equal(L.classificaErrore({ code: 'PGRST301', message: 'JWT expired' }).tipo, 'sessione');
  assert.equal(L.classificaErrore({ code: '42501', message: 'new row violates row-level security policy' }).tipo, 'permesso');
  assert.equal(L.classificaErrore({ code: 'PGRST205', message: "Could not find the table 'public.storico_goduti' in the schema cache" }).tipo, 'tabella-mancante');
  assert.equal(L.classificaErrore(new L.ErroreValidazione('Ferie: no')).tipo, 'validazione');
  // l'errore originale passato come cause viene riconosciuto
  assert.equal(L.classificaErrore(new Error('lettura anni', { cause: { code: 'PGRST301', message: 'JWT expired' } })).tipo, 'sessione');
  assert.equal(L.classificaErrore({ message: 'boh' }).tipo, 'altro');
});

test('parseCSV: virgole decimali tra virgolette e celle vuote', () => {
  const righe = L.parseCSV('FERIE,"-19,33","13,33",,\r\nPERM. GOD,,"8,5",6\n\n');
  assert.equal(righe.length, 2);
  assert.deepEqual(righe[0], ['FERIE', '-19,33', '13,33', '']);
  assert.equal(L.parseIT(righe[0][1]), -19.33);
  assert.equal(L.parseIT(righe[1][1]), 0);
  assert.equal(L.parseIT('-'), 0);
});

// --- Goduti per giorno ---

test('meseDaData e limitiMese: date valide, anni bisestili, date impossibili', () => {
  assert.deepEqual(L.meseDaData('2026-03-15'), { anno: 2026, i: 2 });
  assert.equal(L.meseDaData('2026-02-29'), null);
  assert.deepEqual(L.meseDaData('2028-02-29'), { anno: 2028, i: 1 });
  assert.equal(L.meseDaData('2026-13-01'), null);
  assert.equal(L.meseDaData(''), null);
  assert.deepEqual(L.limitiMese(2026, 1), { min: '2026-02-01', max: '2026-02-28' });
  assert.deepEqual(L.limitiMese(2026, 11), { min: '2026-12-01', max: '2026-12-31' });
});

test('giornateDelMese: filtra per anno e mese e ordina per data', () => {
  const g = [
    { id: 3, data: '2026-03-20' }, { id: 1, data: '2026-03-02' },
    { id: 2, data: '2026-04-01' }, { id: 4, data: '2027-03-05' }
  ];
  assert.deepEqual(L.giornateDelMese(g, 2026, 2).map(x => x.id), [1, 3]);
  assert.deepEqual(L.giornateDelMese(g, '2027', 2).map(x => x.id), [4]);
});

test('pianificaGiornata: mese con totale e senza giornate → voce di riporto col totale', () => {
  const piano = L.pianificaGiornata(
    { data: '2026-03-16', ferie: '', permessi: '2', nota: ' dentista ' },
    { anno: 2026, i: 2, godF: 0, godP: 7.5, numeroGiornate: 0 }
  );
  assert.deepEqual(piano.riga, { data: '2026-03-16', ferie_ore: 0, permessi_ore: 2, nota: 'dentista', riporto: false });
  assert.deepEqual(piano.riporto, { data: '2026-03-01', ferie_ore: 0, permessi_ore: 7.5, nota: L.NOTA_RIPORTO, riporto: true });
});

test('pianificaGiornata: niente riporto se il mese è vuoto o ha già giornate', () => {
  assert.equal(L.pianificaGiornata({ data: '2026-11-03', ferie: '8' }, { anno: 2026, i: 10, godF: 0, godP: 0, numeroGiornate: 0 }).riporto, null);
  assert.equal(L.pianificaGiornata({ data: '2026-03-03', ferie: '8' }, { anno: 2026, i: 2, godF: 8, godP: 7.5, numeroGiornate: 2 }).riporto, null);
});

test('pianificaGiornata: validazioni', () => {
  const mese = { anno: 2026, i: 2, godF: 0, godP: 0, numeroGiornate: 0 };
  assert.throws(() => L.pianificaGiornata({ data: '2026-04-01', ferie: '8' }, mese), /Marzo 2026/);
  assert.throws(() => L.pianificaGiornata({ data: '2026-03-01', ferie: '', permessi: '0' }, mese), L.ErroreValidazione);
  assert.throws(() => L.pianificaGiornata({ data: '2026-03-01', ferie: '25' }, mese), /24 ore/);
  assert.throws(() => L.pianificaGiornata({ data: '2026-03-01', ferie: '8', nota: 'x'.repeat(201) }, mese), /troppo lunga/);
  assert.throws(() => L.pianificaGiornata({ data: 'boh', ferie: '8' }, mese), /Data non valida/);
});

// --- Formato h:mm, orari, previsione, CSV ---

test('parseOre accetta anche ore:minuti', () => {
  assert.equal(L.parseOre('0:30', 'Permessi'), 0.5);
  assert.equal(L.parseOre('1:45', 'Permessi'), 1.75);
  assert.equal(L.parseOre('0:10', 'Permessi'), 0.17);
  assert.throws(() => L.parseOre('1:75', 'Permessi'), /1:30 oppure 1,5/);
  assert.throws(() => L.parseOre('1:2:3', 'Permessi'), L.ErroreValidazione);
});

test('formattaOre e oreInCampo: decimale e h:mm, anche negativi', () => {
  assert.equal(L.formattaOre(7.5, 'decimale'), '7,50h');
  assert.equal(L.formattaOre(7.5, 'decimale', false), '7,50');
  assert.equal(L.formattaOre(7.5, 'hhmm'), '7:30');
  assert.equal(L.formattaOre(0.25, 'hhmm'), '0:15');
  assert.equal(L.formattaOre(-34.24, 'hhmm'), '-34:14');
  assert.equal(L.formattaOre(-0.001, 'hhmm'), '0:00');
  assert.equal(L.oreInCampo(1.75, 'decimale'), '1,75');
  assert.equal(L.oreInCampo(1.75, 'hhmm'), '1:45');
  // quello che finisce nel campo si rilegge uguale
  assert.equal(L.parseOre(L.oreInCampo(6.75, 'hhmm'), 'x'), 6.75);
  assert.equal(L.parseOre(L.oreInCampo(6.75, 'decimale'), 'x'), 6.75);
});

test('oreDaOrari: uscita anticipata, entrata in ritardo, pausa esclusa', () => {
  const turno = { inizio: '09:00', fine: '18:30', pausaInizio: '13:00', pausaFine: '14:00' };
  assert.equal(L.oreDaOrari({ uscita: '18:00' }, turno), 0.5);   // l'esempio di Gabriele
  assert.equal(L.oreDaOrari({ uscita: '18:15' }, turno), 0.25);
  assert.equal(L.oreDaOrari({ entrata: '09:30' }, turno), 0.5);
  assert.equal(L.oreDaOrari({ entrata: '09:15', uscita: '18:00' }, turno), 0.75);
  assert.equal(L.oreDaOrari({ uscita: '13:00' }, turno), 4.5);   // pausa non conteggiata
  assert.equal(L.oreDaOrari({ uscita: '13:30' }, turno), 4.5);   // uscire durante la pausa
  assert.equal(L.oreDaOrari({ entrata: '14:00' }, turno), 4);    // mattina intera
  assert.equal(L.oreDaOrari({ uscita: '19:00' }, turno), 0);     // dopo la fine turno: niente permesso
  assert.equal(L.oreDaOrari({ uscita: '18:00' }, { inizio: '09:00', fine: '18:30' }), 0.5); // senza pausa
  assert.throws(() => L.oreDaOrari({ entrata: '18:00', uscita: '10:00' }, turno), /dopo l'entrata/);
  assert.throws(() => L.oreDaOrari({ uscita: '25:00' }, turno), /uscita non valido/);
});

test('oreTurno: giornata intera meno la pausa', () => {
  assert.equal(L.oreTurno({ inizio: '09:00', fine: '18:30', pausaInizio: '13:00', pausaFine: '14:30' }), 8);
  assert.equal(L.oreTurno({ inizio: '09:00', fine: '18:30', pausaInizio: '', pausaFine: '' }), 9.5);
  assert.throws(() => L.oreTurno({ inizio: '18:00', fine: '09:00' }), /non valido/);
});

test('festività: Pasqua, Pasquetta e giorni lavorativi', () => {
  assert.equal(L.pasqua(2026), '2026-04-05');
  assert.equal(L.pasqua(2027), '2027-03-28');
  assert.equal(L.pasqua(2025), '2025-04-20');
  assert.ok(L.festivita(2027).has('2027-03-29'));   // Pasquetta
  assert.ok(L.festivita(2027).has('2027-12-08'));
  // Giappone 2027: dal 6 al 18 aprile = 9 giorni lavorativi
  assert.equal(L.giorniLavorativi('2027-04-06', '2027-04-18').length, 9);
  // dicembre 2026: 23 feriali meno l'8 e il 25
  assert.equal(L.giorniLavorativi('2026-12-01', '2026-12-31').length, 21);
  assert.deepEqual(L.giorniLavorativi('2026-12-25', '2026-12-27'), []);
  assert.deepEqual(L.giorniLavorativi('2026-12-10', '2026-12-01'), []);
});

// Dati veri al 30/11/2026: 2026 con ottobre 6h e novembre 8,25h di permessi, 2027 senza goduti né AP
const GODUTI_2026_NOV = [[16, 8.5], [0, 6.5], [0, 7.5], [8, 6], [0, 5], [8, 5.5], [40, 3.75], [40, 1.5], [5, 0], [0, 6], [0, 8.25]]
  .map(([f, p], i) => ({ mese: L.MESI[i], ferie_ore: f, permessi_ore: p }));
const datiDiVeri = (anno) => anno === 2026
  ? L.costruisciAnno(2026, { maturazione: MAT_2026, ap: AP_2026, goduti: GODUTI_2026_NOV })
  : L.costruisciAnno(anno, { maturazione: anno === 2027 ? MAT_2026 : [], ap: null, goduti: [] });

test('simulaPeriodo: Giappone ad aprile 2027 e uscite alle 18:00', () => {
  const s = L.simulaPeriodo(datiDiVeri, '2026-11-30', {
    fino: { anno: 2027, i: 3 }, ferie: [{ dal: '2027-04-06', al: '2027-04-18' }], oreGiorno: 8, oreUscita: 0.5
  });
  assert.equal(s.giorniFerie, 9);
  assert.equal(s.oreFerie, 72);
  assert.equal(s.giorniUtili, 95);
  assert.equal(s.dal, '2026-12-01');
  assert.equal(L.arrotonda2(s.finale.totale), 72.76);
  assert.equal(L.arrotonda2(s.finale.resF), 4.95);
  assert.equal(L.arrotonda2(s.finale.resP), 67.81);
  assert.deepEqual(s.mesi.map(m => L.arrotonda2(m.totale)), [34.76, 56.76, 78.76, 100.76, 122.76, 72.76]);
  assert.equal(s.uscite.max, 95);                                   // tutti i giorni utili
  assert.equal(L.arrotonda2(s.uscite.tuttiIGiorni.finale), 25.26);
  assert.equal(Math.floor(s.mediaMax * 60), 45);                      // circa 45 minuti al giorno
  assert.deepEqual(s.senzaMaturazione, []);
});

test('simulaPeriodo: più periodi (chiusure del 7 e 24 dicembre + Giappone) e giornate già segnate', () => {
  const ferie = [{ dal: '2026-12-07', al: '2026-12-07' }, { dal: '2026-12-24', al: '2026-12-24' }, { dal: '2027-04-06', al: '2027-04-18' }];
  const s = L.simulaPeriodo(datiDiVeri, '2026-11-30', { fino: { anno: 2027, i: 3 }, ferie, oreGiorno: 8, oreUscita: 0.5 });
  assert.equal(s.giorniFerie, 11);
  assert.equal(s.giorniUtili, 93);
  assert.deepEqual(s.mesi.map(m => L.arrotonda2(m.totale)), [34.76, 40.76, 62.76, 84.76, 106.76, 56.76]);
  assert.equal(L.arrotonda2(s.finale.resF), -11.05);                  // le sole ferie vanno sotto
  assert.equal(L.arrotonda2(s.minimoFerie.valore), -11.05);
  assert.equal(s.uscite.max, 93);
  assert.equal(L.arrotonda2(s.uscite.tuttiIGiorni.finale), 10.26);
  assert.equal(Math.floor(s.mediaMax * 60), 36);
  // stesso giorno in due periodi: contato una volta
  const doppio = L.simulaPeriodo(datiDiVeri, '2026-11-30', { fino: { anno: 2026, i: 11 }, oreGiorno: 8,
    ferie: [{ dal: '2026-12-21', al: '2026-12-23' }, { dal: '2026-12-23', al: '2026-12-24' }] });
  assert.equal(doppio.giorniFerie, 4);
  // il 24 è già segnato nelle giornate (e quindi già nel totale di dicembre): non si conta di nuovo
  const g = L.simulaPeriodo(datiDiVeri, '2026-11-30', { fino: { anno: 2026, i: 11 }, oreGiorno: 8, oreUscita: 0.5,
    ferie: [{ dal: '2026-12-24', al: '2026-12-24' }, { dal: '2026-12-07', al: '2026-12-07' }], giorniPianificati: ['2026-12-24', '2026-12-28'] });
  assert.equal(g.giorniFerie, 1);
  assert.equal(g.giaSegnati, 1);
  assert.equal(g.giorniUtili, 21 - 1 - 2);                            // né il 7 (ferie) né il 24 e 28 (già segnati)
  // periodo vuoto ignorato, periodo a metà segnalato col suo numero
  assert.equal(L.simulaPeriodo(datiDiVeri, '2026-11-30', { fino: { anno: 2026, i: 11 }, ferie: [{ dal: '', al: '' }] }).giorniFerie, 0);
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { fino: { anno: 2026, i: 11 }, oreGiorno: 8,
    ferie: [{ dal: '2026-12-07', al: '2026-12-07' }, { dal: '2026-12-24' }] }), /periodo 2/);
});

test('simulaPeriodo: il limite delle uscite lo dà il mese più stretto', () => {
  // 2 ore al giorno: ad aprile restano 72,76h su 95 giorni → al massimo 36 uscite
  const s = L.simulaPeriodo(datiDiVeri, '2026-11-30', {
    fino: { anno: 2027, i: 3 }, ferie: [{ dal: '2027-04-06', al: '2027-04-18' }], oreGiorno: 8, oreUscita: 2
  });
  assert.equal(s.uscite.max, 36);
  assert.ok(s.uscite.tuttiIGiorni.minimo.valore < 0);
  // altre ferie contate subito: possono portare sotto zero già il primo mese
  const t = L.simulaPeriodo(datiDiVeri, '2026-11-30', { fino: { anno: 2026, i: 11 }, extraF: 40, oreUscita: 0.25 });
  assert.equal(L.arrotonda2(t.minimo.valore), -5.24);
  assert.equal(t.uscite.max, 0);
});

test('simulaPeriodo: controlli sui dati inseriti', () => {
  const base = { fino: { anno: 2027, i: 3 }, oreGiorno: 8 };
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { ...base, fino: { anno: 2026, i: 9 } }), /da oggi in avanti/);
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { ...base, fino: { anno: 2029, i: 0 } }), /24 mesi/);
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { ...base, ferie: [{ dal: '2027-04-06' }] }), /sia il primo sia l'ultimo/);
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { ...base, ferie: [{ dal: '2027-04-18', al: '2027-04-06' }] }), /dopo il primo/);
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { ...base, ferie: [{ dal: '2026-11-30', al: '2026-12-02' }] }), /da domani/);
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { ...base, ferie: [{ dal: '2027-05-03', al: '2027-05-04' }] }), /dopo il mese scelto/);
  assert.throws(() => L.simulaPeriodo(datiDiVeri, '2026-11-30', { ...base, ferie: [{ dal: '2027-04-10', al: '2027-04-11' }] }), /Nessun giorno lavorativo/);
  // anno senza maturazione: segnalato
  const s = L.simulaPeriodo(datiDiVeri, '2027-11-15', { fino: { anno: 2028, i: 1 } });
  assert.deepEqual(s.senzaMaturazione, [2028]);
});

test('riepilogoPrevisione: mese corrente, finale e giornate pianificate', () => {
  const giornate = [
    { data: '2026-11-06', ferie_ore: 0, permessi_ore: 0.5 },
    { data: '2026-12-24', ferie_ore: 8, permessi_ore: 0 },
    { data: '2026-12-01', ferie_ore: 3, permessi_ore: 0, riporto: true }
  ];
  const r = L.riepilogoPrevisione(anno2026(), giornate, '2026-11-07');
  assert.equal(r.iCorrente, 10);
  assert.equal(L.arrotonda2(r.residuoOggi), 42.26);
  assert.equal(L.arrotonda2(r.residuoFinale), 64.26);
  assert.deepEqual(r.pianificate, { f: 8, p: 0, giorni: 1 });
  assert.equal(L.riepilogoPrevisione(anno2026(), [], '2025-06-01').iCorrente, null); // anno futuro
  assert.equal(L.riepilogoPrevisione(anno2026(), [], '2027-02-01').iCorrente, 11);   // anno passato
});

test('logica.js caricato come modulo ES (Edge Function ferie-feed) espone le formule', async () => {
  // In Deno il file è un modulo ES: niente `module`, le formule arrivano su globalThis.
  // Qui si simula copiandolo in un .mjs temporaneo e importandolo.
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { pathToFileURL } = require('node:url');
  const cartella = fs.mkdtempSync(path.join(os.tmpdir(), 'mie-ferie-'));
  const copia = path.join(cartella, 'logica.mjs');
  fs.copyFileSync(path.join(__dirname, '..', 'logica.js'), copia);
  try {
    delete globalThis.MieFerieLogica;
    await import(pathToFileURL(copia).href);
    const M = globalThis.MieFerieLogica;
    assert.equal(typeof M.costruisciAnno, 'function');
    assert.equal(typeof M.riepilogoPrevisione, 'function');
    // Stessi numeri della versione CommonJS
    const dati = M.costruisciAnno(2026, { maturazione: MAT_2026, ap: AP_2026, goduti: GODUTI_2026 });
    assert.deepEqual(dati.mesi.map(m => L.arrotonda2(m.totale)), RESIDUI_FOGLIO_2026);
  } finally {
    delete globalThis.MieFerieLogica;
    fs.rmSync(cartella, { recursive: true, force: true });
  }
});

test('csvGiornate: separatore ;, virgola decimale, note protette', () => {
  const csv = L.csvGiornate([
    { data: '2026-11-06', ferie_ore: 0, permessi_ore: 0.5, nota: 'uscito 18:00' },
    { data: '2026-11-01', ferie_ore: 0, permessi_ore: 7.5, nota: L.NOTA_RIPORTO, riporto: true },
    { data: '2026-12-24', ferie_ore: 8, permessi_ore: 0, nota: '=HYPERLINK("x");"a"' }
  ], '2026-11-07', 'decimale');
  const righe = csv.trim().split('\r\n');
  assert.equal(righe[0], 'Data;Ferie (ore);Permessi (ore);Nota;Tipo');
  assert.equal(righe[1], `01/11/2026;0,00;7,50;${L.NOTA_RIPORTO};Riporto`);
  assert.equal(righe[2], '06/11/2026;0,00;0,50;uscito 18:00;Goduta');
  assert.equal(righe[3], '24/12/2026;8,00;0,00;"\'=HYPERLINK(""x"");""a""";Pianificata');
  assert.match(L.csvGiornate([{ data: '2026-11-06', ferie_ore: 0, permessi_ore: 0.5 }], '2026-11-07', 'hhmm'), /0:00;0:30/);
});
