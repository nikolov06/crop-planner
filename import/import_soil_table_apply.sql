-- РЕАЛЕН ИМПОРТ (COMMIT): почва от таблицата „Почви по полета“ (v11) → обработваеми полета.
-- Само след успешна суха проба и след като миграцията 20261202160000_work_field_soil е приложена:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f import/import_soil_table_apply.sql
-- Повторно пускане: източникът („Пушкаров…“) се заменя изцяло; ръчно коригираните работни стойности се пазят.
\set ON_ERROR_STOP on
\pset pager off
begin;

do $$ begin
  if to_regclass('public.work_field_soil_source') is null then
    raise exception 'Миграцията 20261202160000_work_field_soil не е приложена – импортът спира.';
  end if;
end $$;

\ir import_soil_table_load.sql

commit;
\echo ''
\echo 'ИМПОРТЪТ Е ЗАПИСАН (COMMIT).'
