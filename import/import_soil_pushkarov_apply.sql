-- РЕАЛЕН ИМПОРТ (COMMIT): почвени данни от картите на Пушкаров → обработваеми полета.
-- Пуска се само след успешна суха проба и след като миграцията 20261202120000_work_field_soil е приложена:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f import/import_soil_pushkarov_apply.sql
-- Повторно пускане: източникът ('Пушкаров') се заменя изцяло; ръчно коригираните работни стойности се пазят.
\set ON_ERROR_STOP on
\pset pager off
begin;

do $$ begin
  if to_regclass('public.work_field_soil_source') is null then
    raise exception 'Миграцията 20261202120000_work_field_soil не е приложена – импортът спира.';
  end if;
end $$;

\ir import_soil_pushkarov_load.sql

-- спира, ако някое ръчно съответствие не намира обработваемо поле
do $$ begin
  if exists (select 1 from _manual x
              where not exists (select 1 from _link k where k.base = x.base and k.field_latin = x.field_latin and k.how = 'ръчно съответствие')) then
    raise exception 'Има ръчни съответствия без обработваемо поле – виж отчета (т. 2б).';
  end if;
end $$;

commit;
\echo ''
\echo 'ИМПОРТЪТ Е ЗАПИСАН (COMMIT).'
