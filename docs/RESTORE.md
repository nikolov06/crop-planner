# Възстановяване на базата от backup

Backup-ите се правят всяка нощ от `.github/workflows/db-backup.yml` и се пазят като
**Releases** в частното хранилище `nikolov06/crop-planner-backups` (последните 30).
Всеки release `backup-ГГГГ-ММ-ДД` съдържа:

| Файл | Съдържание |
|---|---|
| `crop-planner_<дата>_roles.sql.gz` | роли (потребители на Postgres) |
| `crop-planner_<дата>_schema.sql.gz` | схема: таблици, изгледи, функции, тригери, RLS, разширения (вкл. `postgis` в схема `extensions`) |
| `crop-planner_<дата>_data.sql.gz` | данни от `public`, `auth` (потребители и пароли), `storage`, `app` … вкл. геометриите в `work_field.geom` |
| `crop-planner_<дата>_SHA256SUMS` | контролни суми |

Не са включени: данните в схема `extensions` (`spatial_ref_sys` се създава от PostGIS),
историята на миграциите (`supabase_migrations`) и файловете в Storage (самите обекти).

> Внимание: `data.sql` съдържа хешове на паролите и имейлите на потребителите. Не го слагай
> в публично хранилище и изтрий локалните копия след възстановяването.

## Какво трябва

- Supabase CLI и `psql` (Postgres клиент 17 или по-нов). На Mac: `brew install supabase/tap/supabase libpq`.
- `gh` (GitHub CLI) с достъп до `crop-planner-backups`.

## 1. Изтегли backup-а

```sh
mkdir -p ~/restore && cd ~/restore
gh release list -R nikolov06/crop-planner-backups          # избери дата
gh release download backup-2026-12-04 -R nikolov06/crop-planner-backups
shasum -a 256 -c crop-planner_2026-12-04_SHA256SUMS
gunzip crop-planner_2026-12-04_*.sql.gz
mv crop-planner_2026-12-04_roles.sql  roles.sql
mv crop-planner_2026-12-04_schema.sql schema.sql
mv crop-planner_2026-12-04_data.sql   data.sql
```

## 2. Създай нов проект в Supabase

1. supabase.com → **New project**. Регион: същият като стария (eu-west-1, Ирландия), за да е еднаква латентността.
2. Запиши паролата на базата.
3. **Database → Extensions** → включи **postgis** в схема **extensions**.
   (Схемата и без това съдържа `CREATE EXTENSION IF NOT EXISTS "postgis" WITH SCHEMA "extensions"`,
   но така се избягва грешка, ако разширението вече е в друга схема.)
4. Вземи низа за връзка: бутон **Connect** (горе) → **Session pooler** → копирай URI-то и
   замени `[YOUR-PASSWORD]`. Ако паролата има специални символи (`@ : / ? # %`), кодирай ги
   (напр. `@` → `%40`).

```sh
export NEW_DB_URL='postgresql://postgres.<нов-ref>:<парола>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres'
```

## 3. Възстанови

Всичко в една транзакция: при грешка не остава нищо наполовина.

```sh
psql "$NEW_DB_URL" \
  --single-transaction \
  --variable ON_ERROR_STOP=1 \
  --file roles.sql \
  --file schema.sql \
  --command 'SET session_replication_role = replica' \
  --file data.sql
```

`session_replication_role = replica` изключва тригерите и проверките на външните ключове
по време на зареждането (има кръгови връзки, напр. `cnp`, и тригери за архив/одит,
които не трябва да се задействат при внос).

Чести грешки:
- `role "..." already exists` в `roles.sql` – ролята вече е създадена от Supabase; изтрий
  съответния ред от `roles.sql` и пусни отново (транзакцията е отменена, базата е празна).
- `extension "postgis" is not available in schema ...` – виж точка 2.3.

## 4. Историята на миграциите

Данните от `supabase_migrations` не са в backup-а. Маркирай всички миграции от хранилището
като приложени, за да не се опита `db push` да ги пусне отново:

```sh
cd crop-planner
supabase link --project-ref <нов-ref>
supabase migration repair --status applied $(ls supabase/migrations | sed -E 's/_.*//' | tr '\n' ' ')
supabase migration list        # колоните Local и Remote трябва да съвпадат
```

## 5. Провери

```sh
psql "$NEW_DB_URL" -c "select count(*) from public.work_field;" \
                   -c "select count(*) from public.work_field where geom is not null;" \
                   -c "select count(*) from public.field_crop_year;" \
                   -c "select count(*) from auth.users;" \
                   -c "select postgis_full_version();"
```

Сравни бройките с тези от стария проект (ако е достъпен) или с последните известни.

## 6. Насочи приложението към новия проект

1. В новия проект: **Project Settings → API** – вземи **Project URL** и **anon public** ключа.
2. Хостинг (Vercel или Cloudflare): смени `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY` и
   направи нов build/deploy (Vite вгражда стойностите при build).
3. Локално: обнови `web/.env.local`.
4. **Authentication → Sign In / Providers**: изключи „Allow new users to sign up“.
5. **Authentication → URL Configuration**: Site URL = адресът на приложението.
6. GitHub secrets (`SUPABASE_DB_URL`, по желание `SUPABASE_URL`, `SUPABASE_ANON_KEY`) –
   обнови ги, за да продължат backup-ът и keepalive към новия проект.
7. Влез в приложението и провери Сеитбооборот, картата и Планиране семена.

## 7. Почисти

```sh
rm -rf ~/restore
```
