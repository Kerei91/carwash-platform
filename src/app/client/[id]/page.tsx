'use client'

import { useEffect, useState, useCallback } from 'react'
import { useParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import {
  ArrowLeft, Share2, Phone, Navigation, Clock, Check, Droplets, Users,
  ChevronRight, X, Loader2, CheckCircle2, MapPin,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { getTicket, saveTicket, clearTicket } from '@/lib/myTicket'
import {
  fetchWashQueue, simulateQueue, displayMinutes, loadLevel, openState, hoursText, settingsOf,
  priceFor, durationFor, joinErrorText, predictionFields, waitRange, insertOrder, CAR_TYPES, DEFAULT_ETA,
  type CarType, type QueueOrder, type EtaCfg, type WashSettings,
} from '@/lib/queue'

const MapComponent = dynamic(() => import('@/components/MapComponent'), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-[#0d1322]" />,
})

type CarWash = { id: string; name: string; address: string | null; phone: string | null; lat: number | null; lng: number | null } & Partial<WashSettings>
type Service = { id: string; name: string; duration_minutes: number; price: number }

// Номер чужой машины показываем не полностью: 313APM01 → 313 *** 01
function maskPlate(plate: string | null | undefined) {
  const p = (plate ?? '').replace(/\s/g, '')
  if (p.length < 5) return 'Клиент'
  return `${p.slice(0, 3)} *** ${p.slice(-2)}`
}

function formatDuration(min: number) {
  if (min < 60) return `${min} мин`
  const h = Math.floor(min / 60), m = min % 60
  return m ? `${h} ч ${m} мин` : `${h} ч`
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

export default function CarWashDetailPage() {
  const params    = useParams()
  const carWashId = params.id as string
  const supabase  = createClient()

  const [carWash,  setCarWash]  = useState<CarWash | null>(null)
  const [orders,   setOrders]   = useState<QueueOrder[]>([])
  const [cfg,      setCfg]      = useState<EtaCfg>(DEFAULT_ETA)
  const [services, setServices] = useState<Service[]>([])
  const [loading,  setLoading]  = useState(true)
  const [nowMs,    setNowMs]    = useState(0)

  // Выбор клиента (как корзина в Booksy)
  const [carType,  setCarType]  = useState<CarType>('sedan')
  const [selected, setSelected] = useState<string[]>([])

  // Запись в очередь
  const [showSheet,   setShowSheet]   = useState(false)
  const [clientName,  setClientName]  = useState('')
  const [clientPhone, setClientPhone] = useState('')
  const [carNumber,   setCarNumber]   = useState('')
  const [joining,     setJoining]     = useState(false)
  const [joinError,   setJoinError]   = useState('')
  const [showNavMenu, setShowNavMenu] = useState(false)
  const [copied,      setCopied]      = useState(false)

  // Моя запись
  const [myReg,      setMyReg]      = useState<{ id: string; carNumber: string } | null>(null)
  const [myOutcome,  setMyOutcome]  = useState<'done' | 'no_show' | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [checkingIn, setCheckingIn] = useState(false)

  // Восстанавливаем запись после обновления страницы; часы — для таймера «Я на месте»
  useEffect(() => {
    void Promise.resolve().then(() => {
      setNowMs(Date.now())
      const t = getTicket()
      if (t && t.carWashId === carWashId) setMyReg({ id: t.orderId, carNumber: t.carNumber })
    })
    const clock = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(clock)
  }, [carWashId])

  const load = useCallback(async () => {
    const q = await fetchWashQueue(supabase, carWashId)
    setOrders(q.orders)
    setCfg(q.cfg)
    setLoading(false)
  }, [supabase, carWashId])

  useEffect(() => {
    supabase.from('car_washes').select('*').eq('id', carWashId).single()
      .then(({ data }) => { if (data) setCarWash(data as CarWash) })

    supabase.from('services').select('*').eq('car_wash_id', carWashId).eq('is_active', true).order('price', { ascending: true })
      .then(({ data }) => { if (data) setServices(data as Service[]) })

    void Promise.resolve().then(load)

    const channel = supabase
      .channel(`detail-${carWashId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `car_wash_id=eq.${carWashId}` }, () => load())
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [load, supabase, carWashId])

  // Моей записи больше нет в очереди → помыли, неявка или отменили
  useEffect(() => {
    if (!myReg || loading || orders.some(o => o.id === myReg.id)) return
    supabase.from('orders').select('status').eq('id', myReg.id).maybeSingle().then(({ data }) => {
      if (data?.status === 'done' || data?.status === 'no_show') setMyOutcome(data.status)
      else { clearTicket(); setMyReg(null) }
    })
  }, [orders, myReg, loading, supabase])

  const settings   = settingsOf(carWash)
  const open       = openState(settings)
  const waiting    = orders.filter(o => o.status === 'waiting')
  const inProgress = orders.filter(o => o.status === 'in_progress')
  const sim        = simulateQueue(orders, cfg, nowMs || undefined)
  const eta        = displayMinutes(sim.newcomer)
  const range      = waitRange(sim.newcomer, cfg)   // «обычно 10–15 мин» — когда накоплена статистика
  const load_      = loadLevel(sim.newcomer)

  const myOrder    = myReg ? orders.find(o => o.id === myReg.id) : undefined
  const myWashing  = myOrder?.status === 'in_progress'
  const myPosition = myOrder ? orders.slice(0, orders.indexOf(myOrder)).filter(o => o.status === 'waiting').length + 1 : null
  const myEta      = myOrder ? displayMinutes(sim.startIn[myOrder.id] ?? 0) : null
  const myArrived  = !!myOrder?.arrived_at
  // Подошла очередь, а клиент ещё не подтвердил — сколько секунд осталось до автоотмены
  const checkinLeft = myOrder && !myArrived && myOrder.turn_at && nowMs
    ? Math.max(0, Math.round((new Date(myOrder.turn_at).getTime() + settings.checkin_minutes * 60000 - nowMs) / 1000))
    : null

  // Цены и время — с учётом типа кузова
  const priced        = services.map(s => ({ ...s, price: priceFor(s.price, carType, settings), duration_minutes: durationFor(s.duration_minutes, carType, settings) }))
  const chosen        = priced.filter(s => selected.includes(s.id))
  const totalPrice    = chosen.reduce((sum, s) => sum + s.price, 0)
  const totalDuration = chosen.reduce((sum, s) => sum + s.duration_minutes, 0)

  function toggleService(id: string) {
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  async function handleJoin() {
    const plate = carNumber.replace(/\s/g, '').toUpperCase()
    if (!plate) { setJoinError('Введите номер машины'); return }
    setJoining(true); setJoinError('')

    // Место в очереди назначает база (02_queue_logic.sql); здесь — запасной вариант
    const { data: posData } = await supabase
      .from('orders').select('position').eq('car_wash_id', carWashId)
      .in('status', ['waiting', 'in_progress']).order('position', { ascending: false }).limit(1)

    const { data: newOrder, error } = await insertOrder(supabase, {
        car_wash_id: carWashId,
        client_name: clientName.trim() || 'Клиент',
        client_phone: clientPhone.trim() || null,
        car_number: plate,
        car_type: carType,
        status: 'waiting',
        source: 'online',
        position: (posData?.[0]?.position ?? 0) + 1,
        total_price: totalPrice,
        ...predictionFields(sim.newcomer),   // запоминаем обещание — на этом прогноз учится
      })

    if (error || !newOrder) {
      setJoining(false)
      setJoinError(joinErrorText(error?.message))
      return
    }

    // Выбранные услуги — оператор увидит их в своей панели
    if (chosen.length) {
      await supabase.from('order_services').insert(
        chosen.map(s => ({ order_id: newOrder.id, service_id: s.id, price: s.price, duration_minutes: s.duration_minutes }))
      )
    }

    setJoining(false)
    setMyReg({ id: newOrder.id, carNumber: plate })
    setMyOutcome(null)
    saveTicket({ orderId: newOrder.id, carNumber: plate, carWashId, carWashName: carWash?.name ?? 'Автомойка' })
    setShowSheet(false); setClientName(''); setClientPhone(''); setCarNumber(''); setSelected([])
    load()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function handleCheckin() {
    if (!myReg) return
    setCheckingIn(true)
    await supabase.from('orders').update({ arrived_at: new Date().toISOString() }).eq('id', myReg.id)
    setCheckingIn(false)
    load()
  }

  async function handleCancel() {
    if (!myReg || !confirm('Отменить запись в очереди?')) return
    setCancelling(true)
    await supabase.from('orders').update({ status: 'cancelled' }).eq('id', myReg.id)
    clearTicket(); setMyReg(null); setCancelling(false)
    load()
  }

  function closeOutcome() {
    clearTicket(); setMyReg(null); setMyOutcome(null)
  }

  async function handleShare() {
    const url = window.location.href
    const title = carWash?.name ?? 'Автомойка'
    try {
      if (navigator.share) await navigator.share({ title, text: `${title} — очередь онлайн`, url })
      else { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) }
    } catch {}
  }

  // Ссылки для навигации
  const navQuery      = carWash?.lat != null && carWash?.lng != null
    ? `${carWash.lat},${carWash.lng}`
    : encodeURIComponent(`${carWash?.name ?? ''} ${carWash?.address ?? ''} Астана`)
  const googleMapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${navQuery}`
  const twoGisUrl     = carWash?.lat != null && carWash?.lng != null
    ? `https://2gis.kz/astana/geo/${carWash.lng},${carWash.lat}`
    : `https://2gis.kz/astana/search/${navQuery}`

  const hasCoords = carWash?.lat != null && carWash?.lng != null
  const loadCfg = !open.open
    ? { label: 'Закрыто', text: 'text-slate-300', dot: 'bg-slate-400', soft: 'bg-white/10' }
    : {
        free:   { label: 'Свободно',        text: 'text-emerald-400', dot: 'bg-emerald-400', soft: 'bg-emerald-400/10' },
        medium: { label: 'Средняя загрузка', text: 'text-amber-400',   dot: 'bg-amber-400',   soft: 'bg-amber-400/10'   },
        busy:   { label: 'Высокая загрузка', text: 'text-rose-400',    dot: 'bg-rose-400',    soft: 'bg-rose-400/10'    },
      }[load_]

  const showBottomBar = !myReg

  return (
    <div className="min-h-screen bg-[#070b14] text-white">
      {/* ── Обложка: карта вместо фото (как в Airbnb/Booking) ── */}
      <div className="relative h-[230px] lg:h-[300px] isolate z-0">
        {hasCoords ? (
          <MapComponent
            registeredWashes={[{
              id: carWashId, name: carWash!.name, address: carWash!.address,
              waiting: waiting.length, inProgress: inProgress.length, eta: `${eta} мин`,
              lat: carWash!.lat!, lng: carWash!.lng!, load: load_, etaMinutes: eta,
            }]}
            showStatus={false}
            fill
            interactive={false}
            showGoogle={false}
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-blue-700 via-blue-900 to-[#070b14]" />
        )}
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#070b14] to-transparent z-[500] pointer-events-none" />

        {/* Кнопки поверх обложки */}
        <div className="absolute top-0 inset-x-0 z-[600] p-3">
          <div className="max-w-3xl mx-auto flex justify-between">
            <Link href="/client" aria-label="Назад" className="w-10 h-10 rounded-full bg-white text-slate-900 shadow-lg flex items-center justify-center active:scale-95 transition">
              <ArrowLeft className="w-5 h-5" />
            </Link>
            <button onClick={handleShare} aria-label="Поделиться" className="h-10 px-3 rounded-full bg-white text-slate-900 shadow-lg flex items-center gap-1.5 text-sm font-semibold active:scale-95 transition">
              <Share2 className="w-4 h-4" /> {copied ? 'Ссылка скопирована' : ''}
            </button>
          </div>
        </div>
      </div>

      <main className={`relative z-10 max-w-3xl mx-auto px-4 -mt-10 ${showBottomBar ? 'pb-36' : 'pb-12'}`}>
        {/* ── Название и статус (как карточка места в Google Maps) ── */}
        <section>
          <div className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${loadCfg.soft} ${loadCfg.text} backdrop-blur`}>
            <span className={`w-1.5 h-1.5 rounded-full ${loadCfg.dot}`} /> {loadCfg.label}
          </div>
          <h1 className="mt-2 text-[28px] lg:text-4xl font-extrabold tracking-tight leading-tight">
            {carWash?.name ?? <span className="inline-block w-48 h-8 rounded-lg bg-white/10 animate-pulse" />}
          </h1>
          <p className="mt-1 text-sm text-slate-400">{carWash?.address}</p>
          <p className="mt-1 text-sm">
            {open.open
              ? <><span className="text-emerald-400 font-semibold">Открыто</span><span className="text-slate-400"> · {open.text}</span></>
              : <><span className="text-rose-400 font-semibold">Закрыто</span><span className="text-slate-400"> · {open.text}</span></>}
            {!open.allDay && <span className="text-slate-500"> · {hoursText(settings)}</span>}
          </p>

          {/* Быстрые действия */}
          <div className="mt-5 grid grid-cols-3 gap-2">
            <div className="relative">
              <ActionButton icon={<Navigation className="w-5 h-5" />} label="Маршрут" onClick={() => setShowNavMenu(v => !v)} primary />
              {showNavMenu && (
                <div className="absolute top-full mt-2 left-0 z-30 min-w-[190px] rounded-2xl overflow-hidden bg-[#141b2d] ring-1 ring-white/10 shadow-2xl">
                  <a href={googleMapsUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between px-4 py-3 text-sm font-semibold hover:bg-white/5">
                    Google Maps <ChevronRight className="w-4 h-4 text-slate-500" />
                  </a>
                  <div className="h-px bg-white/[0.06]" />
                  <a href={twoGisUrl} target="_blank" rel="noreferrer" className="flex items-center justify-between px-4 py-3 text-sm font-semibold hover:bg-white/5">
                    2ГИС <ChevronRight className="w-4 h-4 text-slate-500" />
                  </a>
                </div>
              )}
            </div>
            {carWash?.phone
              ? <ActionButton icon={<Phone className="w-5 h-5" />} label="Позвонить" href={`tel:${carWash.phone.replace(/\s/g, '')}`} />
              : <ActionButton icon={<Phone className="w-5 h-5" />} label="Позвонить" disabled />}
            <ActionButton icon={<Share2 className="w-5 h-5" />} label={copied ? 'Скопировано' : 'Поделиться'} onClick={handleShare} />
          </div>
        </section>

        {/* ── Мой билет (как отслеживание заказа) ── */}
        {myReg && (myOrder || myOutcome) && (
          <section className="mt-6">
            {myOutcome === 'no_show' ? (
              <div className="rounded-3xl p-5 bg-gradient-to-br from-rose-500 to-rose-600 shadow-xl shadow-rose-900/30">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-2xl font-extrabold">Запись отменена</p>
                    <p className="text-rose-50 text-sm mt-1">
                      Подошла ваша очередь, но вы не подтвердили, что на месте. Можно записаться снова
                    </p>
                  </div>
                  <button onClick={closeOutcome} aria-label="Скрыть" className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            ) : myOutcome === 'done' ? (
              <div className="rounded-3xl p-5 bg-gradient-to-br from-emerald-500 to-emerald-600 shadow-xl shadow-emerald-900/30">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <CheckCircle2 className="w-9 h-9" />
                    <p className="mt-3 text-2xl font-extrabold">Машина готова!</p>
                    <p className="text-emerald-50 text-sm mt-1">Можно забирать. Спасибо, что выбрали нас</p>
                  </div>
                  <button onClick={closeOutcome} aria-label="Скрыть" className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-3xl overflow-hidden bg-white text-slate-900 shadow-2xl shadow-blue-950/50">
                <div className="p-5 flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {myWashing ? 'Сейчас' : 'Ваше место в очереди'}
                    </p>
                    {myWashing ? (
                      <p className="mt-1 text-3xl font-extrabold flex items-center gap-2">
                        <Droplets className="w-7 h-7 text-blue-600" /> Моется
                      </p>
                    ) : (
                      <p className="mt-1 text-5xl font-extrabold leading-none tabular-nums">{myPosition}</p>
                    )}
                    <p className="mt-2 text-sm text-slate-500">
                      {myWashing ? 'Скоро будет готово' : <>Примерно через <b className="text-slate-900">{myEta} мин</b></>}
                    </p>
                  </div>
                  <Plate value={myReg.carNumber} />
                </div>

                {/* Шкала статуса */}
                <div className="px-5 pb-5">
                  <Stepper step={myWashing ? 1 : 0} />
                </div>

                {/* «Я на месте» — без подтверждения запись отменится, когда подойдёт очередь */}
                {!myWashing && !myArrived && (
                  <div className={`mx-5 mb-5 rounded-2xl p-4 ${checkinLeft != null ? 'bg-amber-100' : 'bg-slate-100'}`}>
                    <p className="text-sm font-bold">
                      {checkinLeft != null ? 'Ваша очередь подошла!' : 'Когда приедете — отметьтесь'}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {checkinLeft != null
                        ? <>Подтвердите, что вы на месте, иначе запись отменится через <b className="tabular-nums">{Math.floor(checkinLeft / 60)}:{String(checkinLeft % 60).padStart(2, '0')}</b></>
                        : `Когда подойдёт очередь, у вас будет ${settings.checkin_minutes} минут, чтобы подтвердить`}
                    </p>
                    <button
                      onClick={handleCheckin}
                      disabled={checkingIn}
                      className="mt-3 w-full h-11 rounded-xl bg-slate-900 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {checkingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />} Я на месте
                    </button>
                  </div>
                )}
                {!myWashing && myArrived && (
                  <div className="mx-5 mb-5 rounded-2xl p-3 bg-emerald-50 text-emerald-700 text-sm font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" /> Вы отметились на месте — оператор вас видит
                  </div>
                )}

                {/* Линия отрыва как у билета */}
                <div className="relative h-0 border-t-2 border-dashed border-slate-200 mx-5">
                  <span className="absolute -left-8 -top-3 w-6 h-6 rounded-full bg-[#070b14]" />
                  <span className="absolute -right-8 -top-3 w-6 h-6 rounded-full bg-[#070b14]" />
                </div>
                <div className="px-5 py-3 flex items-center justify-between text-sm">
                  <span className="text-slate-500">Обновляется в реальном времени</span>
                  {!myWashing && (
                    <button onClick={handleCancel} disabled={cancelling} className="font-semibold text-rose-600 disabled:opacity-50">
                      {cancelling ? 'Отменяем…' : 'Отменить'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ── Загрузка прямо сейчас ── */}
        <section className="mt-6 rounded-3xl bg-white/[0.035] ring-1 ring-white/[0.07] p-5">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Ожидание сейчас</p>
              <p className="mt-1 flex items-baseline gap-1.5">
                <span className={`text-5xl font-extrabold tabular-nums ${loadCfg.text}`}>{loading ? '–' : eta}</span>
                <span className="text-lg font-bold text-slate-300">мин</span>
              </p>
            </div>
            {!loading && waiting.length === 0 && (
              <p className="text-sm text-emerald-400 font-semibold text-right">Очереди нет —<br />приезжайте</p>
            )}
          </div>
          {!loading && (
            <p className="mt-1 text-xs text-slate-500">
              {range
                ? <>Обычно {range.lo}–{range.hi} мин · прогноз уточняется по реальным мойкам</>
                : 'Прогноз по прайсу — станет точнее, когда накопится статистика моек'}
            </p>
          )}

          <div className="mt-5 grid grid-cols-2 gap-3">
            {/* Боксы */}
            <div className="rounded-2xl bg-white/[0.04] p-3.5">
              <p className="text-xs text-slate-400">Боксы</p>
              <div className="mt-2 flex gap-1.5">
                {Array.from({ length: cfg.boxes }).map((_, i) => (
                  <div key={i} className={`flex-1 h-8 rounded-lg flex items-center justify-center ${
                    i < inProgress.length ? 'bg-blue-500/80' : 'bg-white/[0.06] ring-1 ring-white/10'
                  }`}>
                    {i < inProgress.length && <Droplets className="w-3.5 h-3.5 text-white" />}
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-400">
                <span className="text-white font-semibold">{Math.max(0, cfg.boxes - inProgress.length)}</span> из {cfg.boxes} свободны
              </p>
            </div>
            {/* Очередь */}
            <div className="rounded-2xl bg-white/[0.04] p-3.5">
              <p className="text-xs text-slate-400">В очереди</p>
              <p className="mt-1.5 text-3xl font-extrabold tabular-nums flex items-center gap-2">
                {waiting.length} <Users className="w-5 h-5 text-slate-500" />
              </p>
              <p className="mt-1 text-xs text-slate-400">{plural(waiting.length, 'машина ждёт', 'машины ждут', 'машин ждут')}</p>
            </div>
          </div>
        </section>

        {/* ── Услуги (выбор как в Booksy) ── */}
        {services.length > 0 && (
          <section className="mt-8">
            <div className="flex items-baseline justify-between mb-3">
              <h2 className="text-xl font-extrabold">Услуги</h2>
              {!myReg && <p className="text-xs text-slate-500">можно выбрать несколько</p>}
            </div>
            {/* Тип кузова — меняет цену и время */}
            {!myReg && (
              <div className="mb-3 grid grid-cols-3 gap-1 p-1 rounded-2xl bg-white/[0.05]">
                {CAR_TYPES.map(t => (
                  <button
                    key={t.key}
                    onClick={() => setCarType(t.key)}
                    className={`h-10 rounded-xl text-[13px] font-bold transition ${carType === t.key ? 'bg-white text-slate-900 shadow' : 'text-slate-400 hover:text-white'}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            <div className="rounded-3xl bg-white/[0.035] ring-1 ring-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {priced.map(s => {
                const on = selected.includes(s.id)
                return (
                  <button
                    key={s.id}
                    onClick={() => !myReg && toggleService(s.id)}
                    disabled={!!myReg}
                    className={`w-full text-left flex items-center gap-4 p-4 transition ${on ? 'bg-blue-500/10' : 'hover:bg-white/[0.03]'} disabled:cursor-default`}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-bold">{s.name}</p>
                      <p className="mt-0.5 text-sm text-slate-400 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" /> {formatDuration(s.duration_minutes)}
                      </p>
                    </div>
                    <p className="font-extrabold tabular-nums">{s.price.toLocaleString('ru-RU')} ₸</p>
                    {!myReg && (
                      <span className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition ${
                        on ? 'bg-blue-500 text-white' : 'ring-2 ring-white/15'
                      }`}>
                        {on && <Check className="w-4 h-4" strokeWidth={3} />}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* ── Очередь ── */}
        <section className="mt-8">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-xl font-extrabold">Очередь</h2>
            <p className="text-xs text-slate-500 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> онлайн
            </p>
          </div>

          {loading ? (
            <div className="space-y-2">{[0, 1].map(i => <div key={i} className="h-16 rounded-2xl bg-white/[0.04] animate-pulse" />)}</div>
          ) : orders.length === 0 ? (
            <div className="rounded-3xl bg-white/[0.035] ring-1 ring-white/[0.07] p-6 flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-400/10 flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              </div>
              <div>
                <p className="font-bold">Очередь пуста</p>
                <p className="text-sm text-slate-400">Приезжайте — ждать не нужно</p>
              </div>
            </div>
          ) : (
            <div className="rounded-3xl bg-white/[0.035] ring-1 ring-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {orders.map((o, i) => {
                const washing = o.status === 'in_progress'
                const isMe    = myReg?.id === o.id
                const before  = orders.slice(0, i).filter(x => x.status === 'waiting').length
                const oEta    = displayMinutes(sim.startIn[o.id] ?? 0)
                const onWay   = !washing && !o.arrived_at
                return (
                  <div key={o.id} className={`flex items-center gap-3.5 px-4 py-3.5 ${isMe ? 'bg-blue-500/10' : ''}`}>
                    <div className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-extrabold ${
                      isMe ? 'bg-white text-slate-900' : washing ? 'bg-blue-500 text-white' : 'bg-white/[0.07] text-slate-300'
                    }`}>
                      {washing ? <Droplets className="w-4 h-4" /> : before + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold font-mono tracking-wide text-[15px]">
                        {isMe ? myReg!.carNumber : maskPlate(o.car_number)}
                        {isMe && <span className="ml-2 font-sans tracking-normal text-[11px] font-bold text-blue-300 bg-blue-500/20 rounded-full px-2 py-0.5 align-middle">Вы</span>}
                      </p>
                      <p className="text-xs text-slate-400">{washing ? 'Моется' : `${onWay ? 'В пути' : 'На месте'} · ~${oEta} мин`}</p>
                    </div>
                    {washing && <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </main>

      {/* ── Нижняя панель записи (как в Booksy) ── */}
      {showBottomBar && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-[#070b14]/90 backdrop-blur-xl border-t border-white/[0.06] pb-[env(safe-area-inset-bottom)]">
          <div className="max-w-3xl mx-auto px-4 py-3 flex items-center gap-4">
            <div className="flex-1 min-w-0">
              {!open.open ? (
                <>
                  <p className="text-sm font-bold">Сейчас закрыто</p>
                  <p className="text-xs text-slate-400">Онлайн-запись {open.text}</p>
                </>
              ) : chosen.length ? (
                <>
                  <p className="text-lg font-extrabold tabular-nums">{totalPrice.toLocaleString('ru-RU')} ₸</p>
                  <p className="text-xs text-slate-400 truncate">
                    {chosen.length} {plural(chosen.length, 'услуга', 'услуги', 'услуг')} · {formatDuration(totalDuration)}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-bold">Ожидание ~{eta} мин</p>
                  <p className="text-xs text-slate-400">Услуги — по желанию</p>
                </>
              )}
            </div>
            <button
              onClick={() => setShowSheet(true)}
              disabled={!open.open}
              className="shrink-0 h-12 px-6 rounded-2xl bg-blue-600 hover:bg-blue-500 font-bold shadow-lg shadow-blue-900/40 active:scale-[0.98] transition disabled:opacity-40 disabled:pointer-events-none"
            >
              Встать в очередь
            </button>
          </div>
        </div>
      )}

      {/* ── Шторка записи ── */}
      {showSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={e => { if (e.target === e.currentTarget) setShowSheet(false) }}
        >
          <div className="w-full sm:max-w-md rounded-t-[28px] sm:rounded-[28px] bg-[#111827] ring-1 ring-white/10 p-6 pb-[max(24px,env(safe-area-inset-bottom))]">
            <div className="w-10 h-1 rounded-full mx-auto mb-5 bg-white/20 sm:hidden" />
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-2xl font-extrabold">Встать в очередь</h2>
                <p className="text-slate-400 text-sm mt-1">
                  {carWash?.name} · {CAR_TYPES.find(t => t.key === carType)?.label.toLowerCase()} · ожидание ~{eta} мин
                </p>
              </div>
              <button onClick={() => setShowSheet(false)} aria-label="Закрыть" className="w-9 h-9 -mr-2 rounded-full hover:bg-white/10 flex items-center justify-center text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-6 space-y-4">
              <div>
                <label className="text-sm font-semibold text-slate-300 mb-1.5 block">Номер машины</label>
                <div className={`flex items-stretch rounded-xl overflow-hidden bg-white ring-2 ${joinError ? 'ring-rose-500' : 'ring-transparent focus-within:ring-blue-500'}`}>
                  <div className="w-11 bg-[#1e5fb4] flex flex-col items-center justify-center text-white">
                    <span className="text-[9px] leading-none">🇰🇿</span>
                    <span className="text-[10px] font-extrabold leading-none mt-0.5">KZ</span>
                  </div>
                  <input
                    type="text"
                    placeholder="123 ABC 01"
                    value={carNumber}
                    autoFocus
                    onChange={e => { setCarNumber(e.target.value.toUpperCase()); setJoinError('') }}
                    className="flex-1 min-w-0 px-4 py-3.5 text-slate-900 placeholder-slate-300 text-xl font-extrabold font-mono tracking-[0.15em] outline-none bg-transparent"
                  />
                </div>
                {joinError && <p className="text-rose-400 text-xs mt-1.5">{joinError}</p>}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-semibold text-slate-300 mb-1.5 block">Имя</label>
                  <input
                    type="text" placeholder="Ваше имя" value={clientName}
                    onChange={e => setClientName(e.target.value)}
                    className="w-full rounded-xl px-3.5 py-3 bg-white/[0.07] text-white placeholder-slate-500 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="text-sm font-semibold text-slate-300 mb-1.5 block">Телефон</label>
                  <input
                    type="tel" inputMode="tel" placeholder="+7 7__ ___ __ __" value={clientPhone}
                    onChange={e => setClientPhone(e.target.value)}
                    className="w-full rounded-xl px-3.5 py-3 bg-white/[0.07] text-white placeholder-slate-500 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Итог */}
              <div className="rounded-2xl bg-white/[0.04] p-4 text-sm">
                {chosen.length ? (
                  <>
                    {chosen.map(s => (
                      <div key={s.id} className="flex justify-between py-0.5">
                        <span className="text-slate-300">{s.name}</span>
                        <span className="tabular-nums">{s.price.toLocaleString('ru-RU')} ₸</span>
                      </div>
                    ))}
                    <div className="mt-2 pt-2 border-t border-white/10 flex justify-between font-extrabold">
                      <span>Итого</span>
                      <span className="tabular-nums">{totalPrice.toLocaleString('ru-RU')} ₸</span>
                    </div>
                  </>
                ) : (
                  <p className="text-slate-400">Услуги не выбраны — выберете на месте у оператора</p>
                )}
              </div>
            </div>

            <button
              onClick={handleJoin}
              disabled={joining || !carNumber.trim()}
              className="mt-6 w-full h-14 rounded-2xl bg-blue-600 hover:bg-blue-500 font-extrabold text-base transition disabled:opacity-40 flex items-center justify-center gap-2"
            >
              {joining ? <><Loader2 className="w-5 h-5 animate-spin" /> Записываем…</> : 'Подтвердить'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function ActionButton({ icon, label, onClick, href, primary, disabled }: {
  icon: React.ReactNode; label: string; onClick?: () => void; href?: string; primary?: boolean; disabled?: boolean
}) {
  const cls = `w-full flex flex-col items-center gap-1.5 rounded-2xl py-3 text-xs font-semibold transition active:scale-[0.97] ${
    primary ? 'bg-blue-600 text-white hover:bg-blue-500' : 'bg-white/[0.06] text-slate-200 hover:bg-white/[0.1]'
  } ${disabled ? 'opacity-40 pointer-events-none' : ''}`
  if (href) return <a href={href} className={cls}>{icon}{label}</a>
  return <button onClick={onClick} className={cls} disabled={disabled}>{icon}{label}</button>
}

// Номер в виде казахстанского номерного знака
function Plate({ value }: { value: string }) {
  return (
    <div className="shrink-0 flex items-stretch rounded-lg overflow-hidden ring-2 ring-slate-900 bg-white">
      <div className="w-6 bg-[#1e5fb4] flex items-end justify-center pb-1">
        <span className="text-[8px] font-extrabold text-white">KZ</span>
      </div>
      <span className="px-2.5 py-1.5 font-mono font-extrabold text-[15px] tracking-wider text-slate-900">{value}</span>
    </div>
  )
}

// Шкала «В очереди → Моется → Готово» (как трекинг заказа)
function Stepper({ step }: { step: 0 | 1 | 2 }) {
  const steps = ['В очереди', 'Моется', 'Готово']
  return (
    <div>
      <div className="flex items-center gap-1.5">
        {steps.map((_, i) => (
          <div key={i} className="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden">
            <div className={`h-full rounded-full bg-blue-600 transition-all duration-700 ${
              i < step ? 'w-full' : i === step ? 'w-1/2 animate-pulse' : 'w-0'
            }`} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex text-xs">
        {steps.map((s, i) => (
          <span key={s} className={`flex-1 ${i === 1 ? 'text-center' : i === 2 ? 'text-right' : ''} ${i <= step ? 'text-slate-900 font-bold' : 'text-slate-400'}`}>{s}</span>
        ))}
      </div>
    </div>
  )
}
