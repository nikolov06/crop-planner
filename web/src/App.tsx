import { Suspense, lazy, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, configured } from './lib/supabase'
import Login from './Login'
import Rotation from './pages/Rotation'
import Nomenclatures from './pages/Nomenclatures'
import SeedPlanning from './pages/SeedPlanning'
import PrzPlanning from './pages/PrzPlanning'
import FertPlanning from './pages/FertPlanning'
import Offers from './pages/Offers'
import Recap from './pages/Recap'
import RotationRecap from './pages/RotationRecap'
import SeedRecap from './pages/SeedRecap'
import Archive from './pages/Archive'
import { Archive as ArchiveIcon, BookOpen, FlaskConical, MapIcon, Repeat2, ShieldCheck, Sprout } from 'lucide-react'
import { Sidebar, type NavEntry } from './Sidebar'
import { TouchTitles } from './lib/Tip'
// Картите (Leaflet, shpjs) се зареждат отделно, само при отваряне.
const MapPage = lazy(() => import('./pages/MapPage'))
const Geometries = lazy(() => import('./pages/Geometries'))

type PageKey = 'rotation' | 'rotation-recap' | 'seeds' | 'seeds-offers' | 'seeds-recap' | 'fert' | 'fert-offers' | 'fert-recap' | 'prz' | 'prz-offers' | 'prz-recap' | 'map' | 'geometries' | 'nomenclatures' | 'archive'

// Менюто е на две нива: модул → екрани.
// Модулите с покупки (семена, торове, ПРЗ) имат еднакво второ ниво: Планиране | Оферти | Рекапитулация.
const planningModule = (group: string, label: string, icon: NavEntry['icon'], plan: PageKey, offers: PageKey, recap: PageKey): NavEntry => ({
  group, label, icon, children: [{ key: plan, label: 'Планиране' }, { key: offers, label: 'Оферти' }, { key: recap, label: 'Рекапитулация' }],
})
const NAV: NavEntry[] = [
  { group: 'rotation', label: 'Сеитбооборот', icon: Repeat2, children: [{ key: 'rotation', label: 'Списък БЗС' }, { key: 'rotation-recap', label: 'Рекапитулация' }] },
  planningModule('seeds', 'Планиране семена', Sprout, 'seeds', 'seeds-offers', 'seeds-recap'),
  planningModule('fert', 'Торове', FlaskConical, 'fert', 'fert-offers', 'fert-recap'),
  planningModule('prz', 'Растителна защита', ShieldCheck, 'prz', 'prz-offers', 'prz-recap'),
  { group: 'map', label: 'Карта', icon: MapIcon, children: [{ key: 'map', label: 'Карта' }, { key: 'geometries', label: 'Геометрии' }] },
  { key: 'nomenclatures', label: 'Номенклатури', icon: BookOpen, sepBefore: true },
  { key: 'archive', label: 'Архив', icon: ArchiveIcon },
]

const PAGES = NAV.flatMap((n) => ('children' in n ? n.children.map((c) => c.key) : [n.key])) as PageKey[]

function pageFromHash(): PageKey {
  // #/rotation?q=… — след „?“ са параметри на страницата (напр. търсене), не част от ключа
  const k = window.location.hash.replace('#/', '').split('?')[0] as PageKey
  return PAGES.includes(k) ? k : 'rotation'
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [page, setPage] = useState<PageKey>(pageFromHash())
  // Права на потребителя (app_user_role): null = зарежда се; [] = няма присвоени права
  const [roles, setRoles] = useState<string[] | null>(null)
  const [isSuper, setIsSuper] = useState(false)
  const [accessErr, setAccessErr] = useState<string | null>(null)
  const [accessReload, setAccessReload] = useState(0)
  const userId = session?.user.id ?? null

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setReady(true)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  // Само по user id – обновяването на токена не презарежда правата.
  useEffect(() => {
    if (!userId) { setRoles(null); setIsSuper(false); setAccessErr(null); return }
    let cancelled = false
    setRoles(null)
    setAccessErr(null)
    Promise.all([
      supabase.from('app_user_role').select('role').eq('user_id', userId),
      supabase.rpc('my_is_super_admin'),
    ]).then(([r, s]) => {
      if (cancelled) return
      // my_is_super_admin липсва преди миграцията 20261207120000 – тогава просто не е super admin
      setIsSuper(!s.error && s.data === true)
      if (r.error) setAccessErr(r.error.message)
      else setRoles((r.data ?? []).map((x: { role: string }) => x.role))
    })
    return () => { cancelled = true }
  }, [userId, accessReload])

  useEffect(() => {
    const onHash = () => setPage(pageFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  if (!configured) {
    return (
      <div className="login">
        <div className="login-card">
          <h1>Crop Planner</h1>
          <div className="banner err">
            Липсват или са невалидни настройките за връзка с базата (<code>VITE_SUPABASE_URL</code> и{' '}
            <code>VITE_SUPABASE_ANON_KEY</code>). Локално ги задай в <code>web/.env.local</code> по образеца{' '}
            <code>.env.example</code>; във Vercel — в Environment Variables и направи Redeploy.
          </div>
        </div>
      </div>
    )
  }
  if (!ready) return null
  if (!session) return <Login />
  if (accessErr || (roles && roles.length === 0 && !isSuper)) {
    return (
      <div className="login">
        <div className="login-card">
          <h1>Crop Planner</h1>
          {accessErr ? (
            <div className="banner err" role="alert">Правата не можаха да се заредят: {accessErr}</div>
          ) : (
            <div className="banner" role="alert">
              <strong>Нямаш присвоени права, свържи се с администратор.</strong>
              <div style={{ marginTop: 6 }}>Влязъл си като {session.user.email}. След като администраторът ти даде роля, натисни „Провери отново“.</div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn" onClick={() => setAccessReload((x) => x + 1)}>Провери отново</button>
            <button className="btn outline" onClick={() => supabase.auth.signOut()}>Изход</button>
          </div>
        </div>
      </div>
    )
  }
  if (!roles) return null
  const isAdmin = isSuper || roles.includes('admin')

  const go = (k: PageKey) => {
    window.location.hash = `#/${k}`
  }

  return (
    <div className="shell">
      <TouchTitles />
      <Sidebar nav={NAV} page={page} go={(k) => go(k as PageKey)} userId={session.user.id} email={session.user.email} onSignOut={() => void supabase.auth.signOut()} />
      <main className="content">
        {page === 'rotation' && <Rotation />}
        {page === 'rotation-recap' && <RotationRecap />}
        {page === 'seeds' && <SeedPlanning />}
        {page === 'seeds-offers' && <Offers module="seed" />}
        {page === 'seeds-recap' && <SeedRecap />}
        {page === 'fert' && <FertPlanning />}
        {page === 'prz' && <PrzPlanning />}
        {page === 'fert-offers' && <Offers module="fert" />}
        {page === 'prz-offers' && <Offers module="prz" />}
        {page === 'fert-recap' && <Recap module="fert" />}
        {page === 'prz-recap' && <Recap module="prz" />}
        {(page === 'map' || page === 'geometries') && (
          <Suspense fallback={<span className="muted">Зареждане на картата…</span>}>
            {page === 'map' ? <MapPage /> : <Geometries />}
          </Suspense>
        )}
        {page === 'nomenclatures' && <Nomenclatures isAdmin={isAdmin} isSuper={isSuper} myUserId={session.user.id} />}
        {page === 'archive' && <Archive />}
      </main>
    </div>
  )
}
