-- СУХА ПРОБА (ROLLBACK): почвени данни от картите на Пушкаров → обработваеми полета.
-- Ако миграцията 20261202120000_work_field_soil още не е приложена, зарежда се временно в същата транзакция.
-- Пуска се от корена на проекта:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f import/import_soil_pushkarov_dry.sql
\set ON_ERROR_STOP on
\pset pager off
begin;

select to_regclass('public.work_field_soil_source') is null as need_mig \gset
\if :need_mig
\echo '== Миграцията 20261202120000_work_field_soil не е приложена – зарежда се временно (ROLLBACK накрая).'
\ir ../supabase/pending/20261202120000_work_field_soil.sql
\endif

\ir import_soil_pushkarov_load.sql

rollback;
\echo ''
\echo 'ПРОБАТА Е ЗАВЪРШЕНА (ROLLBACK) – нищо не е записано.'
