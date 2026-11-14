/**
 * Logica del feed per la Dashboard personale (personal-life-manager). I conti NON sono rifatti
 * qui: si usano le funzioni di logica.js del sito (costruisciAnno, riepilogoPrevisione,
 * sommaMesi), passate come parametro `L`. Così i numeri sono per costruzione quelli di
 * mie-ferie. Nessuna dipendenza da Deno o Supabase: si prova con `node --test`.
 *
 * La forma dell'uscita è il contratto `ferieFeedData` (versione 1) in
 * personal-life-manager/packages/shared/src/feeds/ferie.ts: se cambia qui, va cambiata là.
 */

interface MeseCalcolato {
  resF: number;
  resP: number;
  totale: number;
}

interface DatiAnno {
  anno: string;
  apConfigurato: boolean;
  maturazioneCaricata: boolean;
  mesi: MeseCalcolato[];
}

interface Giornata {
  data: string;
  ferie_ore: number | string;
  permessi_ore: number | string;
  riporto?: boolean | null;
}

/** Le funzioni di logica.js usate qui. */
export interface Logica {
  MESI_LABEL: string[];
  arrotonda2(n: number): number;
  costruisciAnno(anno: string | number, righe: { maturazione: unknown[]; ap: unknown; goduti: unknown[] }): DatiAnno;
  sommaMesi(dati: DatiAnno): { godF: number; godP: number };
  riepilogoPrevisione(
    dati: DatiAnno,
    giornate: Giornata[],
    oggiISO: string,
  ): {
    iCorrente: number | null;
    residuoOggi: number | null;
    residuoFinale: number;
    pianificate: { f: number; p: number; giorni: number };
  };
}

export interface FerieFeedData {
  app_url: string;
  year: number;
  today: string;
  format: 'decimale' | 'hhmm';
  ap_configured: boolean;
  maturation_loaded: boolean;
  residual_now: { ferie: number; permessi: number; totale: number; month: string } | null;
  residual_year_end: { ferie: number; permessi: number; totale: number };
  used: { ferie: number; permessi: number };
  planned: { ferie: number; permessi: number; days: number };
  next_absences: Array<{ date: string; ferie: number; permessi: number }>;
}

const MAX_ABSENCES = 5;

/** Data di oggi (AAAA-MM-GG) in ora italiana, come la vede chi usa mie-ferie. */
export function romeToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

const num = (v: number | string | null | undefined) => parseFloat(String(v ?? 0)) || 0;

export function buildFerieFeed(
  L: Logica,
  input: {
    appUrl: string;
    today: string;
    maturazione: unknown[];
    ap: unknown;
    goduti: unknown[];
    giornate: Giornata[];
    formato: string | null;
  },
): FerieFeedData {
  const year = parseInt(input.today.slice(0, 4), 10);
  const dati = L.costruisciAnno(year, {
    maturazione: input.maturazione,
    ap: input.ap,
    goduti: input.goduti,
  });
  const r = L.riepilogoPrevisione(dati, input.giornate, input.today);
  const somma = L.sommaMesi(dati);
  const round = L.arrotonda2;
  const dicembre = dati.mesi[11]!;
  const corrente = r.iCorrente === null ? null : dati.mesi[r.iCorrente]!;

  const next = input.giornate
    .filter((g) => !g.riporto && g.data > input.today)
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0))
    .slice(0, MAX_ABSENCES)
    .map((g) => ({ date: g.data, ferie: round(num(g.ferie_ore)), permessi: round(num(g.permessi_ore)) }));

  return {
    app_url: input.appUrl,
    year,
    today: input.today,
    format: input.formato === 'hhmm' ? 'hhmm' : 'decimale',
    ap_configured: dati.apConfigurato,
    maturation_loaded: dati.maturazioneCaricata,
    residual_now:
      corrente === null
        ? null
        : {
            ferie: round(corrente.resF),
            permessi: round(corrente.resP),
            totale: round(corrente.totale),
            month: L.MESI_LABEL[r.iCorrente!]!,
          },
    residual_year_end: {
      ferie: round(dicembre.resF),
      permessi: round(dicembre.resP),
      totale: round(r.residuoFinale),
    },
    used: { ferie: round(somma.godF), permessi: round(somma.godP) },
    planned: {
      ferie: round(r.pianificate.f),
      permessi: round(r.pianificate.p),
      days: r.pianificate.giorni,
    },
    next_absences: next,
  };
}
