# Crop Planner

## Проект

Crop Planner е уеб приложение за планиране на земеделските дейности на Kristera Agro, която обработва приблизително 131 000 дка. Приложението и интерфейсът са на български.

## Технологии

- Supabase за Postgres, Row Level Security (RLS) и Auth; проектът в Supabase се казва „Crop-planner“.
- Vite, React и TypeScript в `web/`.
- Хостинг във Vercel.

## Структура и важни файлове

- `web/src/App.tsx` — менюто (модул → екрани) и правата; `web/src/Sidebar.tsx` — страничното меню; `web/src/Login.tsx` — вход; `web/src/styles.css` — стиловете.
- `web/src/pages/` — по един файл за екран. Модулите Семена, Торове и ПРЗ имат еднакво второ ниво: Планиране | Оферти (`Offers.tsx`) | Рекапитулация. Други екрани: Сеитбооборот (Списък БЗС, Рекапитулация), Карта и Геометрии, Номенклатури, Архив. Части от по-голям екран: `Rotation*.tsx` (Списък БЗС), `SeedImport.tsx` (Планиране семена), `FertRecapPivot.tsx` (Рекапитулация торове), `Users.tsx` (Номенклатури).
- Номенклатурите са групирани в категории (`NOM_GROUPS` в `Nomenclatures.tsx`): Земя и стопанства, Растителна база, Почви, Технологична карта, Продукти (материални запаси), Субсидии, Права и потребители (само администратор). Номенклатура без категория отива в „Други“.
- `web/src/lib/` — общи компоненти, сметките (с тестове `*.test.ts`) и връзката със Supabase.
- `supabase/migrations/` — миграциите на схемата и данните.
- `supabase/pending/` — сухи проби `*_dry.sql` на миграциите (BEGIN … ROLLBACK, пускат се с `psql`), не миграции.
- `import/` — локални файлове за внос (SQL, xlsx); цялата папка е в `.gitignore` и не се комитва.
- `supabase/tests/` — SQL тестове за базата.

## Състояние на базата

Приложените миграции са:

- `20261029120100_helpers.sql`
- `20261029120200_lookups.sql`
- `20261029120300_tenancy.sql`
- `20261029120400_fields.sql`
- `20261029120500_seeds.sql`
- `20261029120600_fertilization.sql`
- `20261029120700_soil_audit.sql`
- `20261029120800_logic.sql`
- `20261029120900_rls.sql`
- `20261029121000_views.sql`
- `20261029121100_seed_data.sql`
- `20261030120000_planting_yield.sql`
- `20261031120000_field_code_alias.sql`
- `20261108115000_planting_seed_origin.sql`
- `20261108120000_v_rotation_list.sql`
- `20261109120000_variety_seeds_per_pack.sql`
- `20261114180000_prz_catalog_and_fertilizer_ext.sql`
- `20261116120000_planting_prz.sql`
- `20261116130000_planting_tillage2.sql`
- `20261117120000_product_prices.sql`
- `20261118120000_postgis.sql` (разширение PostGIS в схема `extensions`)
- `20261118130000_work_field_geom.sql` (`work_field.geom`, `jd_field_id`, `geom_updated_at`; махнати `field.geom` и `field_crop_year.isak_geom`)
- `20261118140000_map_views.sql` (изгледи `v_work_field_geojson`, `v_work_field_season`; функция `set_work_field_geom`)
- `20261118150000_bzs_legal_area.sql` (`field_crop_year.legal_area_dka`, `buffer_strip_dka` – преименувана от `buffer_area_da`, `area_wo_buffer_dka` GENERATED; `v_rotation_list` с площите; функция `set_bzs_legal_areas`)
- `20261118160000_company_name_cyrillic.sql` (латински букви в имената на фирмите → кирилица)
- `20261118170000_recap_eco_schemes.sql` (`company.in_holding`; номенклатури `recap_crop_group` и `eco_scheme_rule` с RLS като `crop`/`season`; изгледи `v_recap_company_crop`, `v_recap_base_crop`)
- `20261124120000_seed_import.sql` (импорт на сортове: `planting_seed.addon`, `variety.default_rate`, `variety_alias`, лог `seed_import`/`seed_import_item`, RPC `apply_seed_import` и `undo_seed_import`)
- `20261125120000_seed_quality_offers.sql` (МХЗ и кълняемост в `variety` и `planting_seed`; `planting_seed.rate_kg_da_manual`; `v_seed_calc` с нови колони накрая – `need_t_base`, `packs_base`, `rate_kg_da_info` и др.; `supplier.is_own_production` с „Собствено производство“; оферти за семена – `offer.module = 'seed'`, `offer_line.variety_id`, `min_qty`, мерна единица `pack`; изглед `v_seed_price_selected`)
- `20261125130000_seed_import_update.sql` (повторният импорт обновява реда в `planting_seed` – пази МХЗ, кълняемост, ръчна норма; партидата се маха само при смяна на сорта; `seed_import_item.new_updated_at` за отмяната; рапица във `v_seed_calc` – торби без МХЗ и без CEILING)
- `20261130120000_crop_change_archive.sql` (приложена на 02.12.2026; `crop_change_event`, `plan_archive` – RLS четене по организация, запис само през тригери/RPC; тригери BEFORE DELETE на `planting_seed` / `fert_plan_line` / `planting_prz` → архив, причина от `app.archive_reason`, `'skip'` за смяна на сорт/импорт/отмяна; `needs_review` / `review_reason`; `fertilization_stage.keep_on_crop_change`; RPC `get_crop_change_impact`, `change_planting_crop`, `restore_from_archive`, `delete_plan_rows`, `org_users`; `purge_plan_archive()` при смяна на сезона; CNP се деактивира при смяна на културата)
- `20261202140000_variety_technology.sql` (приложена на 02.12.2026; `variety.oil_type` Lin/HO и `herbicide_tech` CLP/CL/SX/CONV, `app.guess_variety_tech` + тригер при нов сорт, еднократно попълване на слънчогледа; `field_planting.planned_oil_type`; `apply_seed_import` / `undo_seed_import` с планираната технология; „СУБЕЛИО“ деактивиран)
- `20261202150000_variety_breeder.sql` (приложена на 02.12.2026; номенклатура `seed_breeder` (Limagrain, Corteva / Pioneer, Syngenta, Bayer / Dekalb, Lidea), `variety.breeder_id` + `app.guess_breeder` (стар текст → префикс → празно) и тригер; технологията само по ясни правила – изчистени подразбиращите се Lin / Конвенционален и префиксите на Pioneer)
- `20261203120000_soil_types.sql` (приложена на 03.12.2026; почви по обработваеми полета: `soil_texture_class`, `soil_depth_class`, `soil_type`, `work_field_soil`; в `work_field` – `soil_type_id`, `mechanical_composition_id`, `soil_depth_id`, `soil_is_mixed`, `soil_edited_*`; `v_work_field_soil`, `set_work_field_soil` / `reset_work_field_soil` с `app.can_edit_work_field_soil`; `v_rotation_list` + `work_field_id`; махнати `field.horizon_depth_cm` / `mechanical_composition` / `soil_type`)
- `20261203130000_hybrid_catalog.sql` (приложена на 03.12.2026; `seed_hybrid_catalog` (18 хибрида слънчоглед от SQLite: масло, херб. технология, селекционер, източник) и `seed_hybrid_alias` (58 проверени изписвания); `variety.catalog_hybrid_id`, `app.catalog_hybrid_for`; нов сорт: каталог → правила → празно; херб. технология + `AIR` (A.I.R.))
- `20261203140000_seed_history.sql` (приложена на 03.12.2026; `planting_seed.reproduction_id`, `source` ('plan' | 'agrovir'), `agrovir_rate_ha`; `target_rate` задължителна само за `source = 'plan'`; `planting_yield.revenue_eur` / `margin_eur`)
- `20261204120000_user_access.sql` (приложена на 04.12.2026; `user_profile` + тригери `on_auth_user_created` / `on_auth_user_email_changed` върху `auth.users` – нов потребител е без права, „Чака одобрение“; RPC `admin_list_users`, `admin_set_user_access` (последният админ е защитен; агроном без бази = всички бази); одит на `app_user_role`; `create_organization` само за администратор)
- `20261207120000_super_admin.sql` (приложена на 07.12.2026; `app.super_admin` – глобален super admin, само със SQL, без достъп от API; `app.is_any_admin()` включва super admin; `public.my_is_super_admin()`, `admin_list_orgs()`; `admin_list_users` + `is_super_admin`; `admin_set_user_access` – super admin във всички организации, обикновен admin не пипа super admin; `create_organization` само за super admin; `app_user_role` се пише само през RPC + тригер `app_user_role_guard_super`; първоначален super admin `nikolov06@gmail.com`)
- `20261208120000_work_field_overlap.sql` (приложена на 08.12.2026; `work_field.overlap_solid_pct` / `overlap_row_pct` numeric(5,2), 0–50 – преразход (презастъпване) за слети / редови култури; `v_seed_calc` – ефективен преразход ръчен → поле → култура, нови колони накрая `overage_source` ('manual' | 'work_field' | 'crop'), `work_field_id`, `work_field_name`; шаблон и импорт – `scripts/gen_overlap_template.py`, `scripts/gen_overlap_import.py`, `import/import_overlap_dry.sql` / `_apply.sql`)
- `20261210120000_seed_overage_mode.sql` (приложена на 10.12.2026; `season_org_setting` (организация × сезон, `overage_mode` 'work_field' | 'crop', default 'crop'; RLS само четене, запис през RPC `set_seed_overage_mode` с `app.can_edit`); `v_seed_calc` – процентът на полето само в режим 'work_field', без запис → 'crop', нова последна колона `overage_mode`)

Super admin се задава и маха само със SQL: `insert into app.super_admin (user_id, note) select id, '…' from auth.users where lower(email) = '…';` / `delete from app.super_admin where user_id = …;`. Данните на организациите super admin вижда според ролята си в `app_user_role`.

Правата са в `app_user_role` (организация, роля `admin` / `agronomist` / `viewer`, база само за агроном – празно = всички бази). Базата стеснява само редакцията; четенето е за цялата организация. Задават се от Номенклатури → Потребители (`web/src/pages/Users.tsx`); без роля приложението показва „Нямаш присвоени права, свържи се с администратор“.

Типът за геометрия е `extensions.geometry`.

Почвите са внесени на 03.12.2026 от `import/Kristera_soil_types_FAO_Mehanichen_sastav.xlsx` (почвена карта 1:400 000; генератор `scripts/gen_soil_fao.py`, внос `import/import_soil_dry.sql` / `_apply.sql`): 19 типа почви, 548 от 586 обработваеми полета (163 смесени), 616 от 648 БЗС. Почвата е на ниво обработваемо поле; БЗС я взима оттам. 32 БЗС (обработваеми полета без карта) се попълват ръчно. SQLite базата за анализи не се ползва за почвите.

Историята на сортовете и добивите за 2025/26 е внесена на 03.12.2026 от AgroVIR („Управление на блокове (БЗС-та) (6)“ и „Доходност по блокове (6)“; генератор `scripts/gen_seed_history.py`, логика `scripts/seed_history_logic.sql`, внос `import/import_seed_history_dry.sql` / `_apply.sql`): 469 реда сортове (`source = 'agrovir'`, без норма), 450 добива (`agrovir_export`, заменят стария файл; 39 стари остават), 4 засаждания „втора култура“ [2К], 4 нови неактивни сорта. Без Търговище, угарите и отпадналите земи; части „X 1-1“ → „X 1“ само при площ ±5 % от БЗС. „Планиране семена“ показва само `source = 'plan'`.

Сортовете за 2022/23–2024/25 са внесени на 03.12.2026 от SQLite базата за анализи (`field_history`; генератор `scripts/gen_seed_history_sqlite.py`, логика `scripts/seed_history_sqlite_logic.sql`, внос `import/import_seed_history_sqlite_dry.sql` / `_apply.sql`): 407 / 420 / 471 реда (`source = 'agrovir'`, без норма), 21 нови неактивни сорта, репродукция C3. Сортът се записва само при същата култура като в базата (25 реда с различна култура са пропуснати); добивите за тези сезони не са пипани.

Границите на обработваемите полета са импортирани от John Deere Operations Center на 18.11.2026 в `work_field.geom` (заедно с `jd_field_id`): 548 от 559 полета имат граница, 11 са без. Изходните файлове са в `geom/` (не се комитва).

Площите по правно основание и буферните ивици за 2026/2027 са импортирани на 18.11.2026 от `supabase/imports/plosht_pravno_osnovanie_2026-2027.csv` (не се комитва): 647 от 648 БЗС, 130 693 дка правно основание, 265 дка буфер. Части на БЗС от файла (разширени имена в `field_alias`) се сумират към БЗС.

Не изпълнявай `supabase db push` без изрично съгласие на собственика на проекта.

- `supabase db push` – само след изричното „да, push“ на собственика в чата за конкретната миграция (с името ѝ). Друго „да“, „go“ или „ок“ не стига; при съмнение питай.
- Преди питането покажи резултата от BEGIN/ROLLBACK пробата, `supabase migration list` и `db push --dry-run`; backup с `pg_dump`. Ако backup не е възможен, кажи го и чакай решение – не го заменяй сам с нещо друго.
- Backup преди push: `pg_dump -Fc` през Session pooler-а (`supabase/.temp/pooler-url`, порт 5432, паролата `SUPABASE_DB_PASSWORD` от `.env.local` като `PGPASSWORD`) → `backups/before_<миграция>.dump` (в `.gitignore`). `supabase db dump` локално не работи (иска Docker). Проверка: размер > 0, `pg_restore -l` с данни (`TABLE DATA public …`) и последната миграция в `supabase_migrations.schema_migrations` = последната приложена. При въпрос „има ли backup“ – гледай `backups/`, не `backup_*.sql` в корена.

## Git: клонове и main

- Никога push или merge в `main` без изричното „да, merge“ на собственика в чата. Друго „да“ (за commit, push на клон, db push) не важи за `main`.
- Работи се само в клонове. Към `main` се стига само през Pull Request; PR-ът не се мърджва без „да, merge“.

Рекапитулацията (Сеитбооборот → Рекапитулация) смята ДЗЕС/ЕКОРОК в `web/src/lib/recap.ts`; тестовете са в `recap.test.ts` (`npm test` от `web/`). Старите `diversification_rule` / `v_diversification` не се ползват от рекапитулацията; таблицата още се редактира в Номенклатури → Субсидии → „Правила за диверсификация“.

Планиране семена (Планиране | Оферти | Рекапитулация): формулите са в `web/src/lib/seedcalc.ts` (МХЗ и кълняемост БЗС → партида → сорт; ръчна норма; нужда и с преразход; рапица в торби през кълняемостта, без МХЗ и без CEILING; липсващи данни – празно + червен маркер, никога 0), групирането и закръглянето на заявката – в `seedrecap.ts` (торби нагоре до цяла торба за Сорт × База, фирмата е само филтър), зареждането – в `seeddata.ts`; тестове в `seedcalc.test.ts`. Цените на семената са само от избраната оферта (`v_seed_price_selected`), без резервна най-ниска цена. Технологията на хибрида и планираната технология на БЗС са в `web/src/lib/seedtech.ts` (тестове в `seedtech.test.ts`); рекапитулацията подсумира Lin/HO по технологията на хибрида. Групирането в Планиране семена е в `seedgroup.ts` (тестове в `seedgroup.test.ts`); изгледът се помни в localStorage. Преразходът (презастъпване) на ред е: ръчен (`planting_seed.overage_pct`) → обработваемото поле според типа на културата (`work_field.overlap_solid_pct` за слети, вкл. рапица / `overlap_row_pct` за редови, 0–50) → `crop.seed_overage_pct` → 0; полето се ползва само в режим „По поле“ на сезона (`season_org_setting`, превключвател в Планиране семена; по подразбиране „По култура“); логиката е в `effectiveOverage` (`seedcalc.ts`) и във `v_seed_calc` (`overage_source`), маркер Р / П / К в Планиране семена.

## Локална разработка

От директория `web/` (настройките за връзка – в `web/.env.local` по образеца `web/.env.example`):

```sh
npm run dev
npm run typecheck
npm run build
npm test
```

## Деплой

- GitHub хранилище: частно.
- Vercel проект: `crop-planner`.
- Root Directory: `web`.
- Build Command: `npm run build`.
- Output Directory: `dist`.
- Имена на променливите за средата: `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY`. Не записвай тук стойности от `.env`.

- Продукционен адрес: `crop-planner-eta.vercel.app` (работи, входът и данните са потвърдени).
- Vite вгражда променливите при build, затова след промяна във Vercel е нужен Redeploy.
- При липсващи или невалидни променливи `web/src/lib/supabase.ts` не създава реална връзка и приложението показва обяснение вместо бял екран.

## Supabase Auth

- Регистрацията на нови потребители („Allow new users to sign up“) е изключена. Потребителите се добавят ръчно.

## Отворени неща

- Липсва кълняемост за рапица (МХЗ не е нужна – рапицата се смята в торби през кълняемостта), както и сортове за слънчоглед, царевица и сорго.
- „Планиране“ остава отворена тема.
