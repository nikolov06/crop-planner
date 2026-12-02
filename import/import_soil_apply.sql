-- РЕАЛЕН ИМПОРТ (COMMIT): почви по обработваеми полета (почвена карта 1:400 000).
-- Само след успешна суха проба и след като миграцията 20261203120000_soil_types е приложена:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f import/import_soil_apply.sql > /tmp/soil_apply.txt 2>&1
-- Повторно пускане: work_field_soil се заменя изцяло; ръчно коригираните почви в обработваемите полета се пазят.
\set ON_ERROR_STOP on
\pset pager off
begin;

do $$ begin
  if to_regclass('public.work_field_soil') is null then
    raise exception 'Миграцията 20261203120000_soil_types не е приложена – импортът спира.';
  end if;
end $$;

\ir import_soil_load.sql

commit;
\echo ''
\echo 'ИМПОРТЪТ Е ЗАПИСАН (COMMIT).'
