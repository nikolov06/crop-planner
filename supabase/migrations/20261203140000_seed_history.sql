-- История на сортовете и добивите (минали сезони, напр. 2025/26 от AgroVIR).
--
-- 1. planting_seed.reproduction_id – репродукция на реда (за минали сезони партиди няма; в плана репродукцията остава в партидата).
-- 2. planting_seed.source – 'plan' (планиране, както досега) | 'agrovir' (история от AgroVIR „Управление на блокове“).
--    target_rate става незадължителна само за 'agrovir': в AgroVIR нормата е в m.e./ha (семена или кг), не в кълняеми семена/м².
--    planting_seed.agrovir_rate_ha – сеитбената норма от AgroVIR както е записана (m.e./ha), само за информация.
-- 3. planting_yield.revenue_eur / margin_eur – приход и маржинален доход от AgroVIR „Доходност по блокове“.
-- Данните се внасят отделно (scripts/gen_seed_history.py → import/import_seed_history_*.sql).

-- ---------- 1. Репродукция на реда ----------
alter table public.planting_seed add column reproduction_id smallint references public.reproduction(reproduction_id);
comment on column public.planting_seed.reproduction_id is 'Репродукция на реда (Б, C1, C2), когато няма партида – история от AgroVIR. В плана репродукцията е в партидата (seed_batch).';

-- ---------- 2. Източник и норма ----------
alter table public.planting_seed add column source text not null default 'plan' check (source in ('plan', 'agrovir'));
comment on column public.planting_seed.source is 'plan = планиране в Crop Planner; agrovir = история (факт) от AgroVIR „Управление на блокове“.';

alter table public.planting_seed alter column target_rate drop not null;
alter table public.planting_seed add constraint planting_seed_rate_required check (target_rate is not null or source <> 'plan');

alter table public.planting_seed add column agrovir_rate_ha numeric(12,2) check (agrovir_rate_ha > 0);
comment on column public.planting_seed.agrovir_rate_ha is 'Сеитбена норма от AgroVIR (m.e./ha – семена/ha за редовите, кг/ha за слетите), както е записана; само за информация.';

-- ---------- 3. Приход и маржинален доход ----------
alter table public.planting_yield add column revenue_eur numeric(14,2);
alter table public.planting_yield add column margin_eur  numeric(14,2);
comment on column public.planting_yield.revenue_eur is 'Приход (EUR) от AgroVIR „Доходност по блокове“.';
comment on column public.planting_yield.margin_eur  is 'Маржинален доход (EUR) от AgroVIR „Доходност по блокове“ (може да е отрицателен).';
