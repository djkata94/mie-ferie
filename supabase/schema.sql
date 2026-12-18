-- Schema dedicato a mie-ferie, separato dalle tabelle di travel-OS (stesso progetto
-- Supabase, schema public). Da lanciare PER PRIMO, prima di rls.sql, storico.sql,
-- giornate.sql e impostazioni.sql. Rieseguibile.
--
-- Applicato il 18/12/2026 con le migrazioni "mie_ferie_crea_schema" e
-- "mie_ferie_sposta_tabelle_nello_schema" (le 7 tabelle stavano in public: ALTER TABLE
-- ... SET SCHEMA ha portato con sé indici, sequenze, policy RLS e trigger).
--
-- Passaggio a mano, una volta sola (non si fa con l'SQL): nel pannello di Supabase,
-- impostazioni della Data API → "Exposed schemas" → aggiungere mie_ferie e salvare.
-- Senza, sito, script e feed ricevono "Invalid schema: mie_ferie" (PGRST106).
--
-- Chi legge le tabelle deve chiedere lo schema mie_ferie:
-- - sito e Edge Function: createClient(..., { db: { schema: 'mie_ferie' } });
-- - script (REST): header Accept-Profile / Content-Profile: mie_ferie.

create schema if not exists mie_ferie;
grant usage on schema mie_ferie to anon, authenticated, service_role;

-- Una tabella NUOVA di mie-ferie va creata qui dentro e ha bisogno dei permessi espliciti
-- (lo schema non ha i privilegi predefiniti di public), poi delle sue regole RLS:
--   grant select, insert, update, delete on mie_ferie.<tabella> to authenticated, service_role;
-- Le funzioni SECURITY DEFINER dei trigger restano senza EXECUTE per public, anon e
-- authenticated (revoke), con search_path = mie_ferie.
