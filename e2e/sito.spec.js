// Prove end-to-end del sito: le stesse che prima si facevano a mano con il Supabase finto
// nel Browser pane (accesso, lettura, salvataggio di un mese, giornate con riporto, errori,
// sessione scaduta). Dati inventati, oggi fissato al 18/12/2026.
const { test, expect } = require('@playwright/test');
const { FintoSupabase } = require('./finto-supabase');

const OGGI = new Date('2026-12-18T10:00:00+01:00');

let finto;

test.beforeEach(async ({ page }) => {
  finto = new FintoSupabase();
  await finto.installa(page);
  await page.clock.setFixedTime(OGGI);
  page.on('dialog', d => d.accept()); // conferme del sito (riporto, eliminazione)
  // Sentinella della Content-Security-Policy: ogni cosa che il browser blocca finisce qui
  await page.addInitScript(() => {
    window.__bloccatiCSP = [];
    document.addEventListener('securitypolicyviolation', e =>
      window.__bloccatiCSP.push(`${e.violatedDirective}: ${e.blockedURI || 'inline'} (${e.sourceFile || ''}:${e.lineNumber || ''})`));
  });
});

test.afterEach(async ({ page }) => {
  // Ogni lettura e scrittura deve passare dallo schema mie_ferie, mai da public
  expect(finto.schemaSbagliato, 'richieste fuori dallo schema mie_ferie').toEqual([]);
  // Niente di quello che il sito usa davvero deve essere bloccato dalla CSP
  const bloccati = await page.evaluate(() => window.__bloccatiCSP || []).catch(() => []);
  expect(bloccati, 'cose bloccate dalla Content-Security-Policy').toEqual([]);
});

// Accesso con Google: il finto Supabase rimanda subito al sito con la sessione nell'indirizzo
async function accedi(page) {
  await page.goto('/');
  await page.locator('#btnGoogle').click();
  await expect(page.locator('#riepilogo')).toBeVisible();
}

// Su telefono il form del mese sta più in basso: Playwright scorre da solo fino ai campi
async function scegliMese(page, mese) {
  await page.locator('#mese').selectOption(mese);
}

test('senza accesso si vede solo il riquadro di login, senza email e password', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveClass(/non-autenticato/);
  await expect(page.locator('#riepilogo')).toBeHidden();
  await expect(page.locator('#btnGoogle')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  expect(finto.richieste, 'nessuna lettura di dati senza accesso').toEqual([]);
});

test('Accedi con Google chiede Google e torna sul sito', async ({ page }) => {
  await accedi(page);
  expect(finto.oauth).toEqual({ provider: 'google', redirectTo: 'http://localhost:8799/' });
  await expect(page).toHaveURL('http://localhost:8799/'); // l'indirizzo è ripulito dai token
});

test('un account Google non ammesso torna al login con la spiegazione', async ({ page }) => {
  await page.goto('/#error=access_denied&error_description=Signups+not+allowed');
  await expect(page.locator('#loginMsg')).toHaveText('Accesso con Google non riuscito: questo account non è abilitato.');
  await expect(page.locator('#riepilogo')).toBeHidden();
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

test('la pagina ha la Content-Security-Policy e supabase-js con la sua impronta', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("script-src 'self' https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/");
  expect(csp).toContain('connect-src \'self\' https://esfaugsdnmxhkyozaezm.supabase.co');
  expect(csp).not.toContain('unsafe-inline');
  await expect(page.locator('script[src*="supabase-js"]')).toHaveAttribute('integrity', /^sha384-/);
  // Uno script scritto nella pagina non deve partire
  const eseguito = await page.evaluate(() => new Promise(fine => {
    window.__iniettato = false;
    const s = document.createElement('script');
    s.textContent = 'window.__iniettato = true';
    document.body.appendChild(s);
    setTimeout(() => fine(window.__iniettato), 50);
  }));
  expect(eseguito).toBe(false);
  // Questa prova il blocco lo vuole: lo tolgo dalla sentinella
  await page.evaluate(() => { window.__bloccatiCSP = []; });
});

test('tutte le voci del menu si aprono senza blocchi', async ({ page }) => {
  await accedi(page);
  const voci = [
    ['btnPrevisione', '#popupPrevisione', '#btnChiudiPrevisione'],
    ['btnReport', '#reportSection', '#btnChiudiReport'],
    ['btnStorico', '#storicoSection', '#btnChiudiStorico'],
    ['btnImportaMaturation', '#popupMaturation', '#btnChiudiMaturation'],
    ['btnGestisciAnni', '#popupAnni', '#btnChiudiAnni'],
    ['btnImpostazioni', '#popupImpostazioni', '#btnAnnullaImpostazioni']
  ];
  for (const [voce, finestra, chiudi] of voci) {
    await page.locator('#btnMenu').click();
    await page.locator(`#${voce}`).click();
    await expect(page.locator(finestra), voce).toBeVisible();
    await page.locator(chiudi).click();
    await expect(page.locator(finestra), voce).toBeHidden();
  }
  // Il cambio di anno passa ora da addEventListener e non più da onchange nell'HTML
  await page.locator('#selAnno').selectOption('2026');
  await expect(page.locator('#gridBody tr.row-mese')).toHaveCount(12);
});

test.describe('da tastiera', () => {
  // Il telefono non ha tastiera: queste prove girano solo su PC
  test.skip(({ isMobile }) => isMobile, 'solo con la tastiera');

  test('le finestre si annunciano, tengono il cursore dentro, si chiudono con Esc e lo restituiscono', async ({ page }) => {
    await accedi(page);
    const finestre = [
      ['btnPrevisione', '#popupPrevisione', 'Previsione e simulazione'],
      ['btnImportaMaturation', '#popupMaturation', 'Maturazione 2026'],
      ['btnGestisciAnni', '#popupAnni', 'Gestione anni'],
      ['btnImpostazioni', '#popupImpostazioni', 'Impostazioni']
    ];
    for (const [voce, id, titolo] of finestre) {
      // Menu aperto da tastiera, voce scelta con Invio
      await page.locator('#btnMenu').focus();
      await page.keyboard.press('Enter');
      await page.locator(`#${voce}`).focus();
      await page.keyboard.press('Enter');

      const finestra = page.locator(`${id} [role="dialog"]`);
      await expect(finestra, voce).toBeVisible();
      await expect(finestra, voce).toHaveAttribute('aria-modal', 'true');
      await expect(finestra, voce).toHaveAccessibleName(titolo);
      await expect(finestra, `${voce}: il cursore entra nella finestra`).toBeFocused();

      // Tab e Maiusc+Tab non escono mai dalla finestra
      for (let k = 0; k < 25; k++) {
        await page.keyboard.press(k % 7 === 6 ? 'Shift+Tab' : 'Tab');
        expect(await finestra.evaluate(f => f.contains(document.activeElement)), `${voce}: Tab n. ${k + 1}`).toBe(true);
      }

      await page.keyboard.press('Escape');
      await expect(page.locator(id), voce).toBeHidden();
      await expect(page.locator('#btnMenu'), `${voce}: il cursore torna su Menu`).toBeFocused();
    }
  });

  test('il popup dell\'anno precedente si chiude con Esc e ridà il cursore al pulsante', async ({ page }) => {
    finto.db.anno_ap = []; // AP 2026 non ancora confermato: compare la barra "Imposta AP"
    await accedi(page);
    await page.locator('#popupAP').waitFor({ state: 'visible' }); // si apre da solo per l'anno in corso
    await page.keyboard.press('Escape');
    await expect(page.locator('#popupAP')).toBeHidden();
    await page.locator('#btnModificaAP').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#popupAP [role="dialog"]')).toHaveAccessibleName(/Residuo dell'anno precedente/);
    await expect(page.locator('#apFerie')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#popupAP')).toBeHidden();
    await expect(page.locator('#btnModificaAP')).toBeFocused();
    expect(finto.db.anno_ap, 'Esc non salva niente').toEqual([]);
  });
});

test('con la sessione scaduta torna al login e lo spiega', async ({ page }) => {
  await accedi(page);
  finto.guasto = () => ({ status: 401, body: { code: 'PGRST303', message: 'JWT expired' } });
  await page.locator('#selAnno').dispatchEvent('change'); // rilettura dei dati
  await expect(page.locator('body')).toHaveClass(/non-autenticato/);
  await expect(page.locator('#loginMsg')).toHaveText('Sessione scaduta: accedi di nuovo.');
});
