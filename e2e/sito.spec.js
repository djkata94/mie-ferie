// Prove end-to-end del sito: le stesse che prima si facevano a mano con il Supabase finto
// nel Browser pane (accesso, lettura, salvataggio di un mese, giornate con riporto, errori,
// sessione scaduta). Dati inventati, oggi fissato al 18/12/2026.
const { test, expect } = require('@playwright/test');
const { FintoSupabase, UTENTE, PASSWORD } = require('./finto-supabase');

const OGGI = new Date('2026-12-18T10:00:00+01:00');

let finto;

test.beforeEach(async ({ page }) => {
  finto = new FintoSupabase();
  await finto.installa(page);
  await page.clock.setFixedTime(OGGI);
  page.on('dialog', d => d.accept()); // conferme del sito (riporto, eliminazione)
});

test.afterEach(() => {
  // Ogni lettura e scrittura deve passare dallo schema mie_ferie, mai da public
  expect(finto.schemaSbagliato, 'richieste fuori dallo schema mie_ferie').toEqual([]);
});

async function accedi(page) {
  await page.goto('/');
  await page.locator('#loginEmail').fill(UTENTE.email);
  await page.locator('#loginPassword').fill(PASSWORD);
  await page.locator('#btnLogin').click();
  await expect(page.locator('#riepilogo')).toBeVisible();
}

// Su telefono il form del mese sta più in basso: Playwright scorre da solo fino ai campi
async function scegliMese(page, mese) {
  await page.locator('#mese').selectOption(mese);
}

test('senza accesso si vede solo il riquadro di login, e la password sbagliata è segnalata', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveClass(/non-autenticato/);
  await expect(page.locator('#riepilogo')).toBeHidden();
  await page.locator('#loginEmail').fill(UTENTE.email);
  await page.locator('#loginPassword').fill('sbagliata');
  await page.locator('#btnLogin').click();
  await expect(page.locator('#loginMsg')).toHaveText('Email o password errate.');
  expect(finto.richieste, 'nessuna lettura di dati senza accesso').toEqual([]);
});

test('dopo l\'accesso mostra residuo, grafico e i 12 mesi con i conti giusti', async ({ page }) => {
  await accedi(page);
  // AP 10 + 5, maturazione 13,33 + 8,67 al mese, goduti: gennaio 8/2, marzo 16/4, dicembre 0/2
  await expect(page.locator('#riepilogoEtichetta')).toHaveText('Residuo a fine dicembre');
  await expect(page.locator('#riepilogoTotale')).toHaveText('247,00');
  await expect(page.locator('#riepilogoFerie')).toHaveText('145,96h');
  await expect(page.locator('#riepilogoPermessi')).toHaveText('101,04h');
  await expect(page.locator('#gridBody tr.row-mese')).toHaveCount(12);
  await expect(page.locator('#graficoAnno .barra-mese')).toHaveCount(12);
  // AP confermato: niente barra "Imposta AP", la riga dell'anno precedente ha i suoi valori
  await expect(page.locator('#apBar')).toBeHidden();
  await expect(page.locator('#gridBody tr.row-ap')).toContainText('Anno precedente');
  await expect(page.locator('#gridBody tr.row-ap')).toContainText('15,00');
});

test('salvare il totale di un mese lo scrive e aggiorna il residuo', async ({ page }) => {
  await accedi(page);
  await scegliMese(page, 'FEBBRAIO');
  await page.locator('#ferie').fill('8');
  await page.locator('#btnSalva').click();
  await expect(page.locator('#status')).toHaveText('Salvato Febbraio.');
  expect(finto.mese('FEBBRAIO')).toMatchObject({ ferie_ore: 8, permessi_ore: 0 });
  await expect(page.locator('#riepilogoTotale')).toHaveText('239,00');
});

test('una giornata in un mese con il solo totale crea prima il riporto, e si può eliminare', async ({ page }) => {
  await accedi(page);
  await scegliMese(page, 'MARZO');
  await page.locator('#giornateCard summary').click();
  await page.locator('#giornataData').fill('2026-03-10');
  await page.locator('#giornataPermessi').fill('1');
  await page.locator('#btnAggiungiGiornata').click();

  await expect(page.locator('#status')).toHaveText('Giornata del 10/03/2026 aggiunta.');
  const marzo = finto.db.goduti_giornalieri.filter(g => g.data.startsWith('2026-03-'));
  expect(marzo).toEqual([
    expect.objectContaining({ data: '2026-03-01', ferie_ore: 16, permessi_ore: 4, riporto: true }),
    expect.objectContaining({ data: '2026-03-10', ferie_ore: 0, permessi_ore: 1, riporto: false })
  ]);
  expect(finto.mese('MARZO')).toMatchObject({ ferie_ore: 16, permessi_ore: 5 });
  await expect(page.locator('#giornateLista tr.riporto')).toHaveCount(1);
  await expect(page.locator('#riepilogoTotale')).toHaveText('246,00');

  // Il form del totale è bloccato: il mese ora ha il dettaglio giornaliero
  await expect(page.locator('#btnSalva')).toBeDisabled();

  await page.locator('#giornateLista tbody tr:not(.riporto) .elimina button').click();
  await expect(page.locator('#status')).toHaveText('Giornata eliminata.');
  expect(finto.mese('MARZO')).toMatchObject({ ferie_ore: 16, permessi_ore: 4 });
  await expect(page.locator('#riepilogoTotale')).toHaveText('247,00');
});

test('un errore del database al salvataggio è spiegato e non cambia i numeri', async ({ page }) => {
  await accedi(page);
  finto.guasto = (req, tabella, metodo) =>
    tabella === 'ferie_mensili' && metodo === 'POST' ? { status: 500, body: { code: 'XX000', message: 'guasto finto' } } : null;
  await scegliMese(page, 'FEBBRAIO');
  await page.locator('#ferie').fill('8');
  await page.locator('#btnSalva').click();
  await expect(page.locator('#status')).toHaveText('Salvataggio di Febbraio non riuscito: guasto finto');
  expect(finto.mese('FEBBRAIO')).toBeUndefined();
  await expect(page.locator('#riepilogoTotale')).toHaveText('247,00');
});

test('senza rete il salvataggio dice di riprovare', async ({ page }) => {
  await accedi(page);
  finto.guasto = (req, tabella, metodo) => (metodo === 'POST' ? 'rete' : null);
  await scegliMese(page, 'FEBBRAIO');
  await page.locator('#ferie').fill('8');
  await page.locator('#btnSalva').click();
  await expect(page.locator('#status')).toContainText('connessione a Supabase non riuscita');
});

test('con la sessione scaduta torna al login e lo spiega', async ({ page }) => {
  await accedi(page);
  finto.guasto = () => ({ status: 401, body: { code: 'PGRST303', message: 'JWT expired' } });
  await page.locator('#selAnno').dispatchEvent('change'); // rilettura dei dati
  await expect(page.locator('body')).toHaveClass(/non-autenticato/);
  await expect(page.locator('#loginMsg')).toHaveText('Sessione scaduta: accedi di nuovo.');
});
