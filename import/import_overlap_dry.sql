-- СУХА ПРОБА (ROLLBACK): презастъпване по обработваеми полета от попълнения Excel шаблон.
-- Пуска се от корена на проекта (след: python3 -I scripts/gen_overlap_import.py <попълнен.xlsx> import/import_overlap_load.sql):
--   psql -X -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f import/import_overlap_dry.sql > <scratch>/overlap_dry.txt 2>&1
-- Ако миграцията 20261208120000_work_field_overlap още не е приложена, зарежда се временно в същата транзакция.
-- Отчет: съвпаднали полета, непознати имена, невалидни стойности, полета за промяна, „Попълнен само единият %“, ефект върху семената.
\set ON_ERROR_STOP on
\pset pager off
begin;

select not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_field'
                    and column_name = 'overlap_solid_pct') as need_mig \gset
\if :need_mig
\echo '== Миграцията 20261208120000_work_field_overlap не е приложена – зарежда се временно (ROLLBACK накрая).'
\ir ../supabase/migrations/20261208120000_work_field_overlap.sql
\endif

\ir import_overlap_load.sql
\ir ../scripts/overlap_import_logic.sql
\ir ../scripts/overlap_import_update.sql

\echo
select case when :problems = 0 then 'OK: няма проблеми – apply може да се пусне (след изрично „да“).'
            else 'ВНИМАНИЕ: ' || :problems || ' реда с проблем (непознато/двусмислено/повторено име или невалидна стойност) – apply ще откаже, докато не се оправят.' end as "резултат";
\echo 'СУХАТА ПРОБА Е ГОТОВА – връщам всичко (ROLLBACK)'
rollback;
