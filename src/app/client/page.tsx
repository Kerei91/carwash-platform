'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  Search, MapPin, Navigation, ChevronRight, LocateFixed, Droplets,
  X, Sparkles, Clock, WifiOff, RefreshCw, Car, Ticket, CheckCircle2,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import {
  simulateQueue, displayMinutes, loadLevel, openState, settingsOf, orderDuration, fetchWashQueue, buildEtaCfg,
  DEFAULT_ETA, type Load, type QueueOrder, type WashSettings, type WashStatsRow, type ServiceStatsRow,
} from '@/lib/queue'
import { DEMO_WASHES } from '@/lib/demoWashes'
import { getTicket, clearTicket, type MyTicket } from '@/lib/myTicket'
import type { RegisteredWash } from '@/components/MapComponent'

// Leaflet работает только в браузере — грузим карту без серверного рендера
const MapComponent = dynamic(() => import('@/components/MapComponent'), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-[#0d1322] animate-pulse" />,
})

type WashItem = {
  id: string
  name: string
  address: string | null
  phone: string | null
  lat: number | null
  lng: number | null
  waiting: number
  inProgress: number
  minPrice: number | null
  etaMinutes: number   // сколько ждать новому клиенту — для крупной цифры
  etaLabel: string     // «~15 мин» — для подписи на карте
  load: Load
  open: boolean        // работает ли мойка прямо сейчас
  hours: string        // «до 22:00» / «откроется в 8:00»
}

type SortMode = 'free' | 'near' | 'cheap'
type Coords = { lat: number; lng: number }

const LOAD: Record<Load, { label: string; text: string; bg: string; ring: string; bar: string }> = {
  free:   { label: 'Свободно',        text: 'text-emerald-400', bg: 'bg-emerald-400/10', ring: 'ring-emerald-400/25', bar: 'bg-emerald-400' },
  medium: { label: 'Средняя загрузка', text: 'text-amber-400',   bg: 'bg-amber-400/10',   ring: 'ring-amber-400/25',   bar: 'bg-amber-400'   },
  busy:   { label: 'Высокая загрузка', text: 'text-rose-400',    bg: 'bg-rose-400/10',    ring: 'ring-rose-400/25',    bar: 'bg-rose-400'    },
}

const CLOSED = { label: 'Закрыто', text: 'text-slate-400', bg: 'bg-white/[0.06]', ring: 'ring-white/10', bar: 'bg-slate-500' }

const QUEUE_SEGMENTS = 6

// Расстояние между двумя точками по прямой, в км
function distanceKm(a: Coords, b: Coords) {
  const R = 6371
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function formatDistance(km: number) {
  return km < 1 ? `${Math.round(km * 1000)} м` : `${km.toFixed(1).replace('.', ',')} км`
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

type RawWash = Omit<WashItem, 'etaMinutes' | 'etaLabel' | 'load' | 'open' | 'hours'>

// Сырые данные мойки → карточка с ETA, загрузкой и часами работы
function toWashItem(raw: RawWash, waitMinutes: number, settings: WashSettings): WashItem {
  const minutes = displayMinutes(waitMinutes)
  const state = openState(settings)
  return { ...raw, etaMinutes: minutes, etaLabel: `~${minutes} мин`, load: loadLevel(waitMinutes), open: state.open, hours: state.text }
}

export default function ClientListPage() {
  const supabase = createClient()
  const [washes, setWashes] = useState<WashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [isDemo, setIsDemo] = useState(false)

  const [search, setSearch] = useState('')
  const [onlyFree, setOnlyFree] = useState(false)
  const [sort, setSort] = useState<SortMode>('free')
  const [activeId, setActiveId] = useState<string | null>(null)

  const [userLocation, setUserLocation] = useState<Coords | null>(null)
  const [locating, setLocating] = useState(false)
  const [locationError, setLocationError] = useState('')

  const load = useCallback(async () => {
    if (new URLSearchParams(window.location.search).has('demo')) {
      setIsDemo(true)
      setWashes(DEMO_WASHES.map(w => toWashItem(
        w, ((w.waiting + w.inProgress) / DEFAULT_ETA.boxes) * DEFAULT_ETA.defaultDuration, settingsOf(null),
      )))
      setLoading(false)
      return
    }

    try {
      // Всё для всех моек сразу — семью запросами, а не по несколько на каждую
      const [cwsRes, ordersRes, servicesRes, boxesRes, cfgRes, washStatsRes, serviceStatsRes] = await Promise.all([
        supabase.from('car_washes').select('*').eq('is_active', true),
        supabase.from('orders')
          .select('id, car_wash_id, status, position, created_at, started_at, order_services(service_id, duration_minutes)')
          .in('status', ['waiting', 'in_progress']),
        supabase.from('services').select('car_wash_id, price'),
        supabase.from('boxes').select('car_wash_id').eq('is_active', true),
        supabase.from('eta_config').select('car_wash_id, k_coefficient, default_duration_minutes'),
        // Выученная статистика (04_eta_learning.sql); если ещё нет — прогноз по прайсу
        supabase.from('eta_wash_stats').select('*'),
        supabase.from('eta_service_stats').select('*'),
      ])

      if (cwsRes.error || !cwsRes.data) throw cwsRes.error

      const orders   = ordersRes.data   ?? []
      const services = servicesRes.data ?? []
      const boxes    = boxesRes.data    ?? []
      const cfgs     = cfgRes.data      ?? []
      const washStats    = (washStatsRes.data ?? []) as NonNullable<WashStatsRow>[]
      const serviceStats = (serviceStatsRes.data ?? []) as ServiceStatsRow[]

      setWashes(cwsRes.data.map((cw) => {
        const cfg = buildEtaCfg(
          boxes.filter(b => b.car_wash_id === cw.id).length,
          cfgs.find(x => x.car_wash_id === cw.id),
          washStats.find(x => x.car_wash_id === cw.id),
          serviceStats.filter(x => x.car_wash_id === cw.id),
        )
        const own: QueueOrder[] = orders.filter(o => o.car_wash_id === cw.id).map(o => ({
          id: o.id, status: o.status, position: o.position, created_at: o.created_at, started_at: o.started_at,
          duration: orderDuration(o.order_services, cfg),
        }))
        const prices = services.filter(s => s.car_wash_id === cw.id).map(s => s.price)
        return toWashItem({
          id: cw.id, name: cw.name, address: cw.address, phone: cw.phone,
          lat: cw.lat ?? null, lng: cw.lng ?? null,
          waiting:    own.filter(o => o.status === 'waiting').length,
          inProgress: own.filter(o => o.status === 'in_progress').length,
          minPrice:   prices.length ? Math.min(...prices) : null,
        }, simulateQueue(own, cfg).newcomer, settingsOf(cw))
      }))
      setLoadError(false)
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [supabase])

  // Живое обновление: любое изменение в orders → перезагружаем список.
  // Небольшая задержка, чтобы не дёргать базу 10 раз при пачке изменений.
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    void Promise.resolve().then(load)

    const channel = supabase
      .channel('client-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        if (reloadTimer.current) clearTimeout(reloadTimer.current)
        reloadTimer.current = setTimeout(load, 500)
      })
      .subscribe()

    // Запасной вариант на случай обрыва соединения
    const fallback = setInterval(load, 60000)

    return () => {
      supabase.removeChannel(channel)
      clearInterval(fallback)
      if (reloadTimer.current) clearTimeout(reloadTimer.current)
    }
  }, [load, supabase])

  function requestLocation() {
    if (!navigator.geolocation) {
      setLocationError('Браузер не поддерживает геолокацию')
      return
    }
    setLocating(true)
    setLocationError('')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setSort('near')
        setLocating(false)
      },
      () => {
        setLocationError('Не удалось определить местоположение. Разрешите доступ к геолокации в браузере.')
        setLocating(false)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  // Поиск + фильтр + сортировка
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()

    const withDistance = washes.map(w => ({
      ...w,
      distance: userLocation && w.lat != null && w.lng != null
        ? distanceKm(userLocation, { lat: w.lat, lng: w.lng })
        : null,
    }))

    const filtered = withDistance.filter(w => {
      if (onlyFree && (w.load !== 'free' || !w.open)) return false
      if (!q) return true
      return w.name.toLowerCase().includes(q) || (w.address ?? '').toLowerCase().includes(q)
    })

    return filtered.sort((a, b) => {
      if (a.open !== b.open) return a.open ? -1 : 1   // закрытые — в конец
      if (sort === 'near') return (a.distance ?? Infinity) - (b.distance ?? Infinity)
      if (sort === 'cheap') return (a.minPrice ?? Infinity) - (b.minPrice ?? Infinity)
      return a.etaMinutes - b.etaMinutes || a.waiting - b.waiting
    })
  }, [washes, search, onlyFree, sort, userLocation])

  // Подсказка «куда ехать»: самое короткое ожидание, при равенстве — ближе
  const best = useMemo(() => {
    const open = visible.filter(w => w.open)
    if (open.length < 2) return null
    return [...open].sort((a, b) =>
      a.etaMinutes - b.etaMinutes || (a.distance ?? Infinity) - (b.distance ?? Infinity)
    )[0]
  }, [visible])

  const freeCount = washes.filter(w => w.load === 'free' && w.open).length

  const mapWashes: RegisteredWash[] = visible
    .filter(w => w.lat != null && w.lng != null)
    .map(w => ({
      id: w.id, name: w.name, address: w.address, waiting: w.waiting, inProgress: w.inProgress,
      eta: w.etaLabel, lat: w.lat!, lng: w.lng!, load: w.load, etaMinutes: w.etaMinutes,
    }))

  const openWash = (id: string) => {
    if (isDemo) return
    window.location.href = `/client/${id}`
  }

  return (
    <div className="min-h-screen bg-[#070b14] text-white lg:flex lg:h-screen lg:overflow-hidden">
      {/* ── Карта: сверху на телефоне (как в Яндекс Go), справа на компьютере (как в Airbnb) ── */}
      <div className="sticky top-0 z-0 isolate h-[42vh] lg:order-last lg:flex-1 lg:h-screen">
        {!loading && !loadError && (
          <MapComponent registeredWashes={mapWashes} userLocation={userLocation} activeId={activeId} showStatus={false} fill />
        )}
        {(loading || loadError) && <div className="h-full w-full bg-[#0d1322]" />}

        {/* Плавающая шапка поверх карты (телефон) */}
        <div className="absolute top-0 inset-x-0 z-[1100] p-3 flex items-center justify-between lg:hidden pointer-events-none">
          <Logo className="pointer-events-auto bg-[#070b14]/85 backdrop-blur-md rounded-2xl pl-1.5 pr-3 py-1.5 shadow-lg" />
          <LiveBadge demo={isDemo} className="pointer-events-auto shadow-lg" />
        </div>

        {/* Кнопка «моё местоположение» — как в любых картах */}
        <button
          onClick={requestLocation}
          aria-label="Моё местоположение"
          className="absolute right-3 bottom-10 lg:bottom-6 lg:right-6 z-[1100] w-11 h-11 rounded-full bg-white text-slate-900 shadow-xl flex items-center justify-center active:scale-95 transition"
        >
          <LocateFixed className={`w-5 h-5 ${locating ? 'animate-spin' : ''} ${userLocation ? 'text-blue-600' : ''}`} />
        </button>
      </div>

      {/* ── Шторка со списком ── */}
      <div className="relative z-10 -mt-6 rounded-t-[28px] bg-[#070b14] shadow-[0_-12px_40px_rgba(0,0,0,0.5)] lg:mt-0 lg:rounded-none lg:shadow-none lg:w-[480px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-white/[0.06]">
        {/* Ручка шторки */}
        <div className="pt-2.5 pb-1 flex justify-center lg:hidden">
          <div className="w-10 h-1 rounded-full bg-white/20" />
        </div>

        {/* Шапка (компьютер) */}
        <div className="hidden lg:flex items-center justify-between px-6 h-16 border-b border-white/[0.06] sticky top-0 z-20 bg-[#070b14]/90 backdrop-blur-xl">
          <Logo />
          <LiveBadge demo={isDemo} />
        </div>

        <div className="px-4 lg:px-6 pb-32">
          {/* Заголовок */}
          <section className="pt-3 lg:pt-6 pb-4">
            <h1 className="text-2xl lg:text-[28px] font-extrabold tracking-tight leading-tight">
              Помыть машину{' '}
              <span className="bg-gradient-to-r from-blue-400 to-cyan-300 bg-clip-text text-transparent">без очереди</span>
            </h1>
            <p className="mt-1.5 text-slate-400 text-sm">
              {loading ? 'Смотрим загрузку моек…' : washes.length === 0 ? 'Загрузка моек в реальном времени' : (
                <>
                  Сейчас свободно <span className="text-white font-semibold">{freeCount} из {washes.length}</span>{' '}
                  {plural(washes.length, 'мойки', 'моек', 'моек')}
                </>
              )}
            </p>
          </section>

          {/* Поиск */}
          <div className="relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Найти мойку или адрес"
              className="w-full h-12 pl-11 pr-11 rounded-2xl bg-white/[0.06] text-[15px] text-white placeholder-slate-500 outline-none transition focus:bg-white/[0.08] focus:ring-2 focus:ring-blue-500"
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                aria-label="Очистить поиск"
                className="absolute right-3 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Фильтры — горизонтальная лента, как в Wolt */}
          <div
            className="mt-3 flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 lg:-mx-6 lg:px-6"
            style={{ maskImage: 'linear-gradient(to right, black calc(100% - 24px), transparent)' }}
          >
            <Chip active={sort === 'free'} onClick={() => setSort('free')}>
              <Clock className="w-3.5 h-3.5" /> Быстрее
            </Chip>
            <Chip active={!!userLocation && sort === 'near'} onClick={userLocation ? () => setSort('near') : requestLocation}>
              <Navigation className="w-3.5 h-3.5" /> {locating ? 'Ищем вас…' : 'Ближе'}
            </Chip>
            <Chip active={sort === 'cheap'} onClick={() => setSort('cheap')}>
              ₸ Дешевле
            </Chip>
            <Chip active={onlyFree} onClick={() => setOnlyFree(v => !v)} tone="emerald">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Только свободные
            </Chip>
          </div>

          {locationError && (
            <p className="mt-3 text-xs text-rose-300 bg-rose-500/10 ring-1 ring-rose-500/20 rounded-xl px-3 py-2">{locationError}</p>
          )}

          {/* Содержимое */}
          <div className="mt-5">
            {loading ? (
              <div className="space-y-3">
                {[0, 1, 2].map(i => <div key={i} className="h-[132px] rounded-3xl bg-white/[0.04] animate-pulse" />)}
              </div>
            ) : loadError ? (
              <EmptyState
                icon={<WifiOff className="w-6 h-6 text-rose-300" />}
                title="Не удалось загрузить мойки"
                text="Проверьте интернет и попробуйте ещё раз"
                action={<button onClick={() => { setLoading(true); load() }} className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-white text-slate-900 text-sm font-bold"><RefreshCw className="w-4 h-4" /> Обновить</button>}
              />
            ) : visible.length === 0 ? (
              <EmptyState
                icon={<Car className="w-6 h-6 text-slate-400" />}
                title={washes.length === 0 ? 'Пока нет моек' : 'Ничего не нашлось'}
                text={washes.length === 0 ? 'Скоро здесь появятся автомойки' : 'Попробуйте изменить поиск или фильтры'}
                action={washes.length > 0 && (
                  <button onClick={() => { setSearch(''); setOnlyFree(false) }} className="h-10 px-4 rounded-xl bg-white/10 text-sm font-semibold hover:bg-white/15">
                    Сбросить фильтры
                  </button>
                )}
              />
            ) : (
              <>
                {/* Лучший вариант */}
                {best && !search && (
                  <button
                    onClick={() => openWash(best.id)}
                    onMouseEnter={() => setActiveId(best.id)}
                    onMouseLeave={() => setActiveId(null)}
                    className="relative w-full text-left mb-5 rounded-3xl p-5 overflow-hidden bg-gradient-to-br from-blue-600 to-cyan-500 shadow-xl shadow-blue-900/40 transition active:scale-[0.99]"
                  >
                    <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
                    <div className="relative flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-100">
                          <Sparkles className="w-3.5 h-3.5" /> Быстрее всего сейчас
                        </p>
                        <p className="mt-1.5 text-xl font-extrabold truncate">{best.name}</p>
                        <p className="text-sm text-blue-100/80 truncate">
                          {best.distance != null ? `${formatDistance(best.distance)} · ` : ''}{best.address}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-4xl font-extrabold leading-none tabular-nums">{best.etaMinutes}</p>
                        <p className="text-xs text-blue-100 mt-1">мин ожидания</p>
                      </div>
                    </div>
                  </button>
                )}

                <div className="flex items-baseline justify-between mb-3 px-1">
                  <h2 className="text-sm font-bold text-slate-300">
                    {visible.length} {plural(visible.length, 'мойка', 'мойки', 'моек')} рядом
                  </h2>
                  <p className="text-xs text-slate-500">
                    {sort === 'near' ? 'сначала ближайшие' : sort === 'cheap' ? 'сначала дешевле' : 'сначала быстрее'}
                  </p>
                </div>

                <div className="space-y-3">
                  {visible.map(w => (
                    <WashCard
                      key={w.id}
                      wash={w}
                      active={activeId === w.id}
                      onOpen={() => openWash(w.id)}
                      onHover={setActiveId}
                    />
                  ))}
                </div>
              </>
            )}
          </div>

          {isDemo && (
            <p className="mt-8 text-center text-xs text-slate-600">Демо-режим: тестовые данные, без подключения к базе</p>
          )}
        </div>
      </div>

      <ActiveTicket />
    </div>
  )
}

function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-400 flex items-center justify-center shadow-lg shadow-blue-600/30">
        <Droplets className="w-5 h-5 text-white" strokeWidth={2.5} />
      </div>
      <div className="leading-tight">
        <p className="font-extrabold tracking-tight text-white">WashQueue</p>
        <p className="text-[11px] text-slate-400 flex items-center gap-1">
          <MapPin className="w-3 h-3" /> Астана
        </p>
      </div>
    </div>
  )
}

function LiveBadge({ demo, className = '' }: { demo: boolean; className?: string }) {
  return (
    <div className={`flex items-center gap-1.5 rounded-full bg-[#070b14]/85 backdrop-blur-md ring-1 ring-emerald-400/25 px-2.5 py-1.5 ${className}`}>
      <span className="relative flex w-2 h-2">
        <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-60" />
        <span className="relative w-2 h-2 rounded-full bg-emerald-400" />
      </span>
      <span className="text-[11px] font-semibold text-emerald-300">{demo ? 'Демо' : 'Онлайн'}</span>
    </div>
  )
}

function Chip({ active, onClick, tone = 'white', children }: {
  active: boolean
  onClick: () => void
  tone?: 'white' | 'emerald'
  children: React.ReactNode
}) {
  const activeCls = tone === 'emerald'
    ? 'bg-emerald-400/15 text-emerald-200 ring-emerald-400/40'
    : 'bg-white text-slate-900 ring-white'
  return (
    <button
      onClick={onClick}
      className={`shrink-0 h-9 px-3.5 rounded-full text-[13px] font-semibold ring-1 flex items-center gap-1.5 transition ${
        active ? activeCls : 'bg-white/[0.04] text-slate-300 ring-white/[0.08] hover:bg-white/[0.08]'
      }`}
    >
      {children}
    </button>
  )
}

function WashCard({ wash: w, active, onOpen, onHover }: {
  wash: WashItem & { distance: number | null }
  active: boolean
  onOpen: () => void
  onHover: (id: string | null) => void
}) {
  const cfg = w.open ? LOAD[w.load] : CLOSED
  const filled = Math.min(w.waiting, QUEUE_SEGMENTS)

  return (
    <button
      onClick={onOpen}
      onMouseEnter={() => onHover(w.id)}
      onMouseLeave={() => onHover(null)}
      className={`group w-full text-left rounded-3xl p-4 ring-1 transition active:scale-[0.99] ${
        active ? 'bg-white/[0.07] ring-white/20' : 'bg-white/[0.035] ring-white/[0.07] hover:bg-white/[0.06]'
      } ${w.open ? '' : 'opacity-60'}`}
    >
      <div className="flex gap-3.5">
        {/* Аватар мойки */}
        <div className="shrink-0 w-14 h-14 rounded-2xl bg-gradient-to-br from-slate-700 to-slate-800 ring-1 ring-white/10 flex items-center justify-center text-lg font-extrabold text-slate-200">
          {w.name.replace(/[^A-Za-zА-Яа-яЁё0-9]/g, '').slice(0, 1).toUpperCase() || <Car className="w-6 h-6" />}
        </div>

        {/* Название, адрес, мета */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[16px] font-bold leading-snug truncate">{w.name}</p>
            <span className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${cfg.bg} ${cfg.text}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${cfg.bar}`} />
              {cfg.label}
            </span>
          </div>
          {w.address && (
            <p className="mt-0.5 text-[13px] text-slate-400 truncate">{w.address}</p>
          )}

          {/* Мета-строка как в Wolt: время · расстояние · цена */}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-300">
            {w.open ? (
              <span className={`flex items-center gap-1 font-bold ${cfg.text}`}>
                <Clock className="w-3.5 h-3.5" /> {w.etaMinutes} мин
              </span>
            ) : (
              <span className="flex items-center gap-1 font-semibold text-slate-400">
                <Clock className="w-3.5 h-3.5" /> {w.hours}
              </span>
            )}
            {w.distance != null && (
              <>
                <Dot />
                <span className="flex items-center gap-1">
                  <Navigation className="w-3.5 h-3.5 text-slate-500" /> {formatDistance(w.distance)}
                </span>
              </>
            )}
            {w.minPrice != null && (
              <>
                <Dot />
                <span>от <span className="font-semibold text-white">{w.minPrice.toLocaleString('ru-RU')} ₸</span></span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Очередь */}
      <div className="mt-3.5 flex items-center gap-3">
        <div className="flex gap-1 flex-1">
          {Array.from({ length: QUEUE_SEGMENTS }).map((_, i) => (
            <div key={i} className={`h-1.5 flex-1 rounded-full ${i < filled ? cfg.bar : 'bg-white/[0.08]'}`} />
          ))}
        </div>
        <p className="shrink-0 text-xs text-slate-400">
          {w.waiting === 0
            ? 'очереди нет'
            : <><span className="font-semibold text-white">{w.waiting}</span> {plural(w.waiting, 'машина', 'машины', 'машин')} в очереди</>}
        </p>
        <ChevronRight className="w-4 h-4 text-slate-600 transition group-hover:translate-x-0.5 group-hover:text-slate-300" />
      </div>
    </button>
  )
}

function Dot() {
  return <span className="w-0.5 h-0.5 rounded-full bg-slate-500" />
}

// Плашка «Вы в очереди» внизу экрана — как отслеживание заказа в Яндекс Go / Wolt
function ActiveTicket() {
  const supabase = createClient()
  const [ticket, setTicket] = useState<MyTicket | null>(null)
  const [state, setState] = useState<{
    status: 'waiting' | 'in_progress' | 'done' | 'no_show'
    position: number
    eta: number
    needCheckin: boolean   // очередь подошла, а «Я на месте» не нажато
  } | null>(null)

  const refresh = useCallback(async (t: MyTicket) => {
    const { orders, cfg } = await fetchWashQueue(supabase, t.carWashId)
    const me = orders.find(o => o.id === t.orderId)

    if (!me) {
      // В очереди нет — помыли, не дождались подтверждения или запись отменили
      const { data: own } = await supabase.from('orders').select('status').eq('id', t.orderId).maybeSingle()
      if (own?.status === 'done' || own?.status === 'no_show') setState({ status: own.status, position: 0, eta: 0, needCheckin: false })
      else { clearTicket(); setTicket(null) }
      return
    }

    // orders уже отсортированы по месту в очереди
    const waitingBefore = orders.slice(0, orders.indexOf(me)).filter(o => o.status === 'waiting').length
    setState({
      status: me.status,
      position: waitingBefore + 1,
      eta: displayMinutes(simulateQueue(orders, cfg).startIn[me.id] ?? 0),
      needCheckin: me.status === 'waiting' && !me.arrived_at && !!me.turn_at,
    })
  }, [supabase])

  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null
    void Promise.resolve().then(() => {
      const t = getTicket()
      if (!t) return
      setTicket(t)
      refresh(t)
      channel = supabase
        .channel(`ticket-${t.orderId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `car_wash_id=eq.${t.carWashId}` }, () => refresh(t))
        .subscribe()
    })
    return () => { if (channel) supabase.removeChannel(channel) }
  }, [refresh, supabase])

  if (!ticket || !state) return null

  const done = state.status === 'done'
  const noShow = state.status === 'no_show'
  const washing = state.status === 'in_progress'

  if (noShow) {
    return (
      <div className="fixed bottom-0 inset-x-0 lg:left-0 lg:right-auto lg:w-[480px] z-[1200] p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-3 rounded-2xl p-3 pr-2 shadow-2xl bg-rose-500">
          <div className="flex-1 min-w-0 pl-1">
            <p className="text-[15px] font-extrabold leading-tight">Запись отменена</p>
            <p className="text-xs text-rose-50">Вы не подтвердили, что на месте. Можно записаться снова</p>
          </div>
          <button onClick={() => { clearTicket(); setTicket(null) }} aria-label="Скрыть" className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/15">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed bottom-0 inset-x-0 lg:left-0 lg:right-auto lg:w-[480px] z-[1200] p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
      <div className={`flex items-center gap-3 rounded-2xl p-3 pr-2 shadow-2xl ring-1 ${
        done ? 'bg-emerald-500 ring-emerald-300/40' : state.needCheckin ? 'bg-amber-300 ring-amber-200' : 'bg-white ring-black/5'
      }`}>
        <div className={`shrink-0 w-11 h-11 rounded-xl flex items-center justify-center ${
          done ? 'bg-white/20 text-white' : washing ? 'bg-blue-600 text-white' : 'bg-slate-900 text-white'
        }`}>
          {done ? <CheckCircle2 className="w-6 h-6" /> : washing ? <Droplets className="w-5 h-5" /> : <span className="text-lg font-extrabold">{state.position}</span>}
        </div>

        <a href={`/client/${ticket.carWashId}`} className="flex-1 min-w-0">
          <p className={`text-[15px] font-extrabold leading-tight ${done ? 'text-white' : 'text-slate-900'}`}>
            {done ? 'Машина готова!' : washing ? 'Ваша машина моется' : state.needCheckin ? 'Ваша очередь! Вы на месте?' : `Вы ${state.position}-й в очереди`}
          </p>
          <p className={`text-xs truncate ${done ? 'text-emerald-50' : 'text-slate-500'}`}>
            {ticket.carWashName} · {ticket.carNumber}{!done && !washing ? ` · ~${state.eta} мин` : ''}
          </p>
        </a>

        {done ? (
          <button
            onClick={() => { clearTicket(); setTicket(null) }}
            aria-label="Скрыть"
            className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-white hover:bg-white/15"
          >
            <X className="w-5 h-5" />
          </button>
        ) : (
          <a href={`/client/${ticket.carWashId}`} className="shrink-0 h-9 px-3 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center gap-1">
            <Ticket className="w-3.5 h-3.5" /> Открыть
          </a>
        )}
      </div>
    </div>
  )
}

function EmptyState({ icon, title, text, action }: { icon: React.ReactNode; title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="text-center py-14 px-6 rounded-3xl bg-white/[0.03] ring-1 ring-white/[0.06]">
      <div className="mx-auto w-14 h-14 rounded-2xl bg-white/[0.05] flex items-center justify-center">{icon}</div>
      <p className="mt-4 font-bold">{title}</p>
      <p className="mt-1 text-sm text-slate-400">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
