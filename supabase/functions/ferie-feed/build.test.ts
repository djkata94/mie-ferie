// Test del feed per la Dashboard, con le formule VERE di logica.js. Si lanciano con Node 22.6+
// (che esegue i .ts) dalla cartella di mie-ferie:
//   node --test supabase/functions/ferie-feed/build.test.ts
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { buildFerieFeed, romeToday, type Logica } from './build.ts';

const require = createRequire(import.meta.url);
const L = require('../../../logica.js') as Logica & { MESI: string[] };

// Stessi dati di riferimento di tests/logica.test.js (foglio "Mie Ferie" 2026).
const MAT_2026 = L.MESI.map((mese) => ({ mese, ferie_maturata: 13.33, permessi_maturati: 8.67 }));
const GODUTI_2026 = [[16, 8.5], [0, 6.5], [0, 7.5], [8, 6], [0, 5], [8, 5.5], [40, 3.75], [40, 1.5], [5, 0], [0, 6.75]]
  .map(([f, p], i) => ({ mese: L.MESI[i], ferie_ore: f, permessi_ore: p }));
const AP_2026 = { ap_ferie: -19.33, ap_permessi: -12.41, bloccato: true, ap_configurato: true };

const base = {
  appUrl: 'https://djkata94.github.io/mie-ferie/',
  maturazione: MAT_2026,
  ap: AP_2026,
  goduti: GODUTI_2026,
  formato: 'decimale',
};

describe('buildFerieFeed', () => {
  it('dà gli stessi residui della card Previsione di mie-ferie', () => {
    const giornate = [
      { data: '2026-11-06', ferie_ore: 0, permessi_ore: 0.5 },
      { data: '2026-12-24', ferie_ore: 8, permessi_ore: 0 },
      { data: '2026-12-01', ferie_ore: 3, permessi_ore: 0, riporto: true },
    ];
    const feed = buildFerieFeed(L, { ...base, today: '2026-11-07', giornate });
    assert.equal(feed.year, 2026);
    assert.equal(feed.residual_now?.totale, 42.26); // come nel foglio e nel sito
    assert.equal(feed.residual_now?.month, 'Novembre');
    assert.equal(feed.residual_year_end.totale, 64.26);
    assert.deepEqual(feed.planned, { ferie: 8, permessi: 0, days: 1 });
    // Solo assenze future e non di riporto, dalla più vicina
    assert.deepEqual(feed.next_absences, [{ date: '2026-12-24', ferie: 8, permessi: 0 }]);
    assert.equal(feed.ap_configured, true);
    assert.equal(feed.maturation_loaded, true);
    assert.equal(feed.format, 'decimale');
  });

  it('somma le ore godute e rispetta il formato scelto', () => {
    const feed = buildFerieFeed(L, { ...base, today: '2026-11-07', giornate: [], formato: 'hhmm' });
    assert.deepEqual(feed.used, { ferie: 117, permessi: 51 });
    assert.equal(feed.format, 'hhmm');
  });

  it('senza AP confermato i residui partono da zero, come nel sito', () => {
    const feed = buildFerieFeed(L, {
      ...base,
      ap: { ...AP_2026, bloccato: false },
      today: '2026-11-07',
      giornate: [],
    });
    assert.equal(feed.ap_configured, false);
    assert.equal(feed.residual_year_end.totale, 64.26 + 19.33 + 12.41);
  });

  it('limita le prossime assenze a 5', () => {
    const giornate = Array.from({ length: 8 }, (_, i) => ({
      data: `2026-12-${String(10 + i).padStart(2, '0')}`,
      ferie_ore: '8',
      permessi_ore: '0',
    }));
    const feed = buildFerieFeed(L, { ...base, today: '2026-11-07', giornate });
    assert.equal(feed.next_absences.length, 5);
    assert.equal(feed.next_absences[0]?.date, '2026-12-10');
    assert.equal(feed.planned.days, 8);
  });

  it('oggi è in ora italiana', () => {
    assert.equal(romeToday(new Date('2026-12-31T23:30:00Z')), '2027-01-01');
  });
});
