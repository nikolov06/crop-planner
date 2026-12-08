-- РЕАЛЕН ИМПОРТ (COMMIT): презастъпване по обработваеми полета от попълнения Excel шаблон.
-- Само след успешна суха проба (import/import_overlap_dry.sql), изрично „да“ и приложена миграция 20261208120000_work_field_overlap:
--   psql -X -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f import/import_overlap_apply.sql > <scratch>/overlap_apply.txt 2>&1
-- Отказва (без запис), ако има непознати, двусмислени или повторени имена или невалидни стойности.
-- Празна клетка = без промяна; повторното пускане със същия файл не променя нищо.
\set ON_ERROR_STOP on
\pset pager off
begin;

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'work_field'
                  and column_name = 'overlap_solid_pct') then
    raise exception 'Миграцията 20261208120000_work_field_overlap не е приложена – импортът спира.';
  end if;
end $$;

\ir import_overlap_load.sql
\ir ../scripts/overlap_import_logic.sql

select set_config('overlap.problems', :'problems', true);
do $$ begin
  if current_setting('overlap.problems')::int > 0 then
    raise exception 'Има % реда с проблем (виж отчета) – нищо не е записано.', current_setting('overlap.problems');
  end if;
end $$;

\ir ../scripts/overlap_import_update.sql

commit;
\echo ''
\echo 'ИМПОРТЪТ Е ЗАПИСАН (COMMIT).'
