-- Импорт на презастъпването по обработваеми полета: мачване, проверка и отчет (без запис).
-- Вход: временна таблица _overlap_in (row_no, name, solid_raw, row_raw) от import/import_overlap_load.sql.
-- Ползва се от import/import_overlap_dry.sql и import/import_overlap_apply.sql (\ir).
-- Ключ: името на обработваемото поле (work_field.name), без разлика в малки/главни букви и излишни интервали; без fuzzy.
-- Стойност: празно = без промяна; число 0–50, десетична запетая или точка, по желание със знак %; 0 е валидна стойност.
-- Резултат: _overlap_chk (всеки ред от файла) и _overlap_plan (полетата за промяна) + psql променлива :problems.

create temp table _overlap_chk on commit drop as
with p as (
  select i.*,
         lower(regexp_replace(btrim(coalesce(i.name, '')), '\s+', ' ', 'g')) as key,
         nullif(replace(regexp_replace(btrim(coalesce(i.solid_raw, '')), '\s*%$', ''), ',', '.'), '') as s_txt,
         nullif(replace(regexp_replace(btrim(coalesce(i.row_raw, '')), '\s*%$', ''), ',', '.'), '') as r_txt
    from _overlap_in i
), n as (
  select p.*,
         case when s_txt ~ '^[0-9]+(\.[0-9]+)?$' and s_txt::numeric between 0 and 50 then round(s_txt::numeric, 2) end as s_num,
         case when r_txt ~ '^[0-9]+(\.[0-9]+)?$' and r_txt::numeric between 0 and 50 then round(r_txt::numeric, 2) end as r_num,
         count(*) over (partition by key) as n_in_file
    from p
), wf as (
  select lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) as key, work_field_id, name, overlap_solid_pct, overlap_row_pct
    from public.work_field
)
select n.row_no, n.name, n.solid_raw, n.row_raw, n.s_txt, n.r_txt, n.s_num, n.r_num, n.n_in_file,
       (n.s_txt is not null and n.s_num is null) as s_bad,
       (n.r_txt is not null and n.r_num is null) as r_bad,
       (select count(*) from wf where wf.key = n.key) as n_match,
       (select wf.work_field_id from wf where wf.key = n.key and (select count(*) from wf w2 where w2.key = n.key) = 1) as work_field_id
  from n;

create temp table _overlap_plan on commit drop as
select c.row_no, w.work_field_id, w.name,
       w.overlap_solid_pct as old_solid, w.overlap_row_pct as old_row,
       coalesce(c.s_num, w.overlap_solid_pct) as new_solid,
       coalesce(c.r_num, w.overlap_row_pct) as new_row,
       c.s_num is not null as s_given, c.r_num is not null as r_given
  from _overlap_chk c
  join public.work_field w on w.work_field_id = c.work_field_id
 where c.n_in_file = 1 and not c.s_bad and not c.r_bad;

\echo
\echo '================ ОТЧЕТ: презастъпване по обработваеми полета ================'
select
  (select count(*) from _overlap_in)                                                     as "редове във файла",
  (select count(distinct work_field_id) from _overlap_chk)                              as "съвпаднали полета",
  (select count(*) from _overlap_chk where n_match = 0)                                  as "непознати имена",
  (select count(*) from _overlap_chk where n_match > 1)                                  as "двусмислени имена",
  (select count(*) from _overlap_chk where n_in_file > 1)                                as "повторени във файла",
  (select count(*) from _overlap_chk where s_bad or r_bad)                               as "невалидни стойности",
  (select count(*) from _overlap_plan where new_solid is distinct from old_solid
                                         or new_row is distinct from old_row)            as "полета за промяна",
  (select count(*) from _overlap_plan where new_solid is not distinct from old_solid
                                         and new_row is not distinct from old_row)       as "без промяна",
  (select count(*) from public.work_field w
    where not exists (select 1 from _overlap_chk c where c.work_field_id = w.work_field_id)) as "полета в базата, липсващи във файла";

\echo
\echo '== Непознати имена (няма такова обработваемо поле) =='
select row_no as "ред", name as "име във файла", solid_raw as "слети", row_raw as "редови"
  from _overlap_chk where n_match = 0 order by row_no;

\echo
\echo '== Двусмислени имена (няколко полета със същото име) и повторени във файла =='
select row_no as "ред", name as "име във файла", n_match as "полета в базата", n_in_file as "пъти във файла"
  from _overlap_chk where n_match > 1 or n_in_file > 1 order by lower(name), row_no;

\echo
\echo '== Невалидни стойности (трябва число 0–50, десетична запетая) =='
select row_no as "ред", name as "име", case when s_bad then solid_raw end as "слети (невалидно)", case when r_bad then row_raw end as "редови (невалидно)"
  from _overlap_chk where s_bad or r_bad order by row_no;

\echo
\echo '== Попълнен само единият % (другият остава празен и след импорта) – за допълване преди apply =='
select p.row_no as "ред", p.name as "обработваемо поле",
       replace(p.new_solid::text, '.', ',') as "слети след импорта", replace(p.new_row::text, '.', ',') as "редови след импорта",
       case when p.new_solid is null then 'липсва слети' else 'липсва редови' end as "липсва"
  from _overlap_plan p
 where (p.s_given or p.r_given) and ((p.new_solid is null) <> (p.new_row is null))
 order by p.name;

\echo
\echo '== Промени (старо → ново) =='
select p.row_no as "ред", p.name as "обработваемо поле",
       coalesce(replace(p.old_solid::text, '.', ','), '—') || ' → ' || coalesce(replace(p.new_solid::text, '.', ','), '—') as "слети, %",
       coalesce(replace(p.old_row::text, '.', ','), '—') || ' → ' || coalesce(replace(p.new_row::text, '.', ','), '—') as "редови, %"
  from _overlap_plan p
 where p.new_solid is distinct from p.old_solid or p.new_row is distinct from p.old_row
 order by p.name;

select (select count(*) from _overlap_chk where n_match <> 1 or n_in_file > 1 or s_bad or r_bad) as problems \gset
