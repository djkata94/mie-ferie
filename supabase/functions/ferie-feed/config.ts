/**
 * Configurazione del feed per la Dashboard personale. Questo repository è pubblico: qui non
 * c'è nessun segreto.
 * - OWNER_USER_ID: il proprietario (lo stesso delle regole RLS di mie-ferie). Serve solo per
 *   leggere le sue impostazioni (formato delle ore): le altre tabelle sono già solo sue.
 * - FEED_TOKEN_SHA256: impronta SHA-256 del token che la Dashboard manda nell'header
 *   `X-Feed-Token`. Il token vero sta solo tra i segreti del Worker Cloudflare
 *   (FEED_TOKEN_FERIE); dall'impronta non si può risalire al token.
 * Per cambiare token: nella cartella di personal-life-manager `pnpm.cmd feed:token ferie`,
 * poi scrivere qui la nuova impronta e ripubblicare la funzione.
 */
export const OWNER_USER_ID = '23839773-79af-4262-aaa5-c91fe42e5991';
export const FEED_TOKEN_SHA256 = 'fad1672523d34612012feb5e1546a9460874e04a38048344cb98d075b425cabc';

/** Indirizzo di mie-ferie, per i collegamenti dal riquadro. */
export const APP_URL = 'https://djkata94.github.io/mie-ferie/';
