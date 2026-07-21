'use client'

import { useEffect, useState, useCallback } from 'react'
import { useParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import { createClient } from '@/lib/supabase/client'
import { Order } from '@/types'
import { calculateEta } from '@/lib/utils'
import type { RegisteredWash } from '@/components/MapComponent'

const MapComponent = dynamic(() => import('@/components/MapComponent'), {
  ssr: false,
  loading: () => (
    <div className="h-80 rounded-2xl flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
      <div className="inline-block w-8 h-8 border-4 border-gray-700 border-t-blue-500 rounded-full animate-spin" />
    </div>
  ),
})

type CarWash = { id: string; name: string; address: string | null; phone: string | null }
type Service  = { id: string; name: string; duration_minutes: number; price: number }
type ServiceInfo   = { name: string; duration_minutes: number }
type OrderService  = { service: ServiceInfo | null }
type OrderWithServices = Order & { order_services: OrderService[] }
type Tab = 'queue' | 'map'

export default function CarWashDetailPage() {
  const params   = useParams()
  const carWashId = params.id as string
  const supabase = createClient()

  const [carWash,  setCarWash]  = useState<CarWash | null>(null)
  const [orders,   setOrders]   = useState<OrderWithServices[]>([])
  const [services, setServices] = useState<Service[]>([])
  const [loading,  setLoading]  = useState(true)
  const [isLive,   setIsLive]   = useState(false)
  const [time,     setTime]     = useState(new Date())
  const [activeTab, setActiveTab] = useState<Tab>('queue')

  // "Я на месте" модалка
  const [showModal,   setShowModal]   = useState(false)
  const [clientName,  setClientName]  = useState('')
  const [carNumber,   setCarNumber]   = useState('')
  const [joining,     setJoining]     = useState(false)
  const [joinError,   setJoinError]   = useState('')
  const [showNavMenu, setShowNavMenu] = useState(false)

  // Мой статус в очереди
  const [myReg, setMyReg] = useState<{ id: string; carNumber: string } | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('orders')
      .select(`*, order_services(service:services(name, duration_minutes))`)
      .eq('car_wash_id', carWashId)
      .in('status', ['waiting', 'in_progress'])
      .order('position', { ascending: true })
    if (data) { setOrders(data as OrderWithServices[]); setIsLive(true) }
    setLoading(false)
  }, [supabase, carWashId])

  useEffect(() => {
    // Загрузить данные мойки
    supabase.from('car_washes').select('*').eq('id', carWashId).single()
      .then(({ data }) => { if (data) setCarWash(data as CarWash) })

    // Загрузить услуги
    supabase.from('services').select('*').eq('car_wash_id', carWashId).order('price', { ascending: true })
      .then(({ data }) => { if (data) setServices(data as Service[]) })

    load()

    const channel = supabase
      .channel(`detail-${carWashId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `car_wash_id=eq.${carWashId}` }, () => load())
      .subscribe()

    const clock = setInterval(() => setTime(new Date()), 1000)
    return () => { supabase.removeChannel(channel); clearInterval(clock) }
  }, [load, supabase, carWashId])

  const waiting    = orders.filter(o => o.status === 'waiting')
  const inProgress = orders.filter(o => o.status === 'in_progress')
  const eta        = calculateEta(waiting.length, inProgress.length, 3, 20, 1.2)

  const myOrderInQueue  = myReg ? orders.find(o => o.id === myReg.id) : null
  const myPosition      = myOrderInQueue ? orders.indexOf(myOrderInQueue) + 1 : null

  function etaForPos(index: number) {
    const before = orders.slice(0, index)
    const w = before.filter(o => o.status === 'waiting').length
    const p = inProgress.length + before.filter(o => o.status === 'in_progress').length
    return calculateEta(w, Math.min(p, 3), 3, 20, 1.2)
  }

  async function handleJoin() {
    if (!carNumber.trim()) { setJoinError('Введите номер машины'); return }
    setJoining(true); setJoinError('')

    const { data: posData } = await supabase
      .from('orders').select('position').eq('car_wash_id', carWashId)
      .in('status', ['waiting', 'in_progress']).order('position', { ascending: false }).limit(1)

    const nextPos = (posData?.[0]?.position ?? 0) + 1

    const { data: newOrder, error } = await supabase
      .from('orders')
      .insert({ car_wash_id: carWashId, client_name: clientName.trim() || 'Клиент', car_number: carNumber.trim().toUpperCase(), status: 'waiting', position: nextPos })
      .select().single()

    setJoining(false)
    if (!error && newOrder) {
      setMyReg({ id: newOrder.id, carNumber: carNumber.trim().toUpperCase() })
      setShowModal(false); setClientName(''); setCarNumber(''); load()
    } else {
      setJoinError('Ошибка. Попробуйте ещё раз.')
    }
  }

  // Ссылки для навигации
  const navAddress = encodeURIComponent(`${carWash?.name ?? ''} ${carWash?.address ?? ''} Астана`)
  const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${navAddress}`
  const twoGisUrl     = `https://2gis.ru/search/${navAddress}`

  return (
    <div className="min-h-screen bg-[#080d1a] text-white">
      <div className="px-4 pt-8 pb-4">

        {/* Назад + время */}
        <div className="flex items-center justify-between mb-5">
          <button onClick={() => window.location.href = '/client'} className="flex items-center gap-2 text-gray-400 hover:text-white transition-colors text-sm">
            ← Назад
          </button>
          <div className="flex items-center gap-2">
            <div className={`w-2 h-2 rounded-full ${isLive ? 'bg-green-400 animate-pulse' : 'bg-gray-600'}`} />
            <span className="text-xs text-gray-600 font-mono">
              {time.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          </div>
        </div>

        {/* Шапка мойки */}
        <div className="flex items-center gap-4 mb-5">
          <div className="w-14 h-14 rounded-2xl bg-blue-600 flex items-center justify-center text-2xl shadow-lg shadow-blue-900/50 shrink-0">
            🚗
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold leading-tight truncate">{carWash?.name ?? '...'}</h1>
            <p className="text-gray-500 text-xs mt-0.5">{carWash?.address ?? ''}</p>
            <p className="text-gray-600 text-xs">🕐 8:00 — 22:00 · Пн–Вс</p>
          </div>
          {carWash?.phone && (
            <a href={`tel:${carWash.phone}`} className="shrink-0 w-11 h-11 rounded-xl flex items-center justify-center text-xl" style={{ background: 'rgba(37,99,235,0.2)', border: '1px solid rgba(59,130,246,0.3)' }}>
              📞
            </a>
          )}
        </div>

        {/* Карточка "Вы в очереди" */}
        {myReg && (
          <div className="rounded-2xl p-4 mb-4" style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.3)' }}>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-green-500 uppercase tracking-wider font-semibold mb-1">✓ Вы в очереди</p>
                <p className="text-4xl font-extrabold">#{myPosition ?? '...'}</p>
                <p className="text-green-400 text-sm mt-0.5">
                  {myOrderInQueue?.status === 'in_progress'
                    ? '💧 Ваш автомобиль моется!'
                    : myPosition ? `Ожидание: ~${etaForPos(myPosition - 1).label}` : 'Обновление...'}
                </p>
                <p className="text-gray-600 text-xs mt-1">{myReg.carNumber}</p>
              </div>
              <div className="text-5xl">{myOrderInQueue?.status === 'in_progress' ? '💧' : '🎯'}</div>
            </div>
          </div>
        )}

        {/* ETA */}
        <div className="rounded-2xl p-5 mb-4" style={{ background: 'linear-gradient(135deg,rgba(37,99,235,0.13),rgba(30,58,138,0.07))', border: '1px solid rgba(59,130,246,0.2)' }}>
          <p className="text-gray-500 text-xs uppercase tracking-wider mb-1">Примерное ожидание</p>
          <p className="text-5xl font-extrabold">{eta.label}</p>
          {orders.length === 0 && <p className="text-green-400 text-sm mt-1">✓ Приезжайте прямо сейчас!</p>}
          <div className="flex gap-3 mt-4">
            {[
              { v: waiting.length,    l: 'ожидают', c: 'text-white' },
              { v: inProgress.length, l: 'моются',  c: 'text-blue-400' },
              { v: 3,                 l: 'бокса',   c: 'text-gray-300' },
            ].map((s, i) => (
              <div key={i} className="flex-1 rounded-xl py-3 text-center" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <p className={`text-2xl font-bold ${s.c}`}>{s.v}</p>
                <p className="text-gray-600 text-xs mt-0.5">{s.l}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Услуги */}
        {services.length > 0 && (
          <div className="mb-4">
            <p className="text-xs text-gray-500 uppercase tracking-wider font-semibold mb-3">Услуги</p>
            <div className="grid grid-cols-2 gap-2">
              {services.map(s => (
                <div key={s.id} className="rounded-2xl p-3.5" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <p className="font-semibold text-sm text-white leading-snug">{s.name}</p>
                  <p className="text-gray-600 text-xs mt-1">⏱ ~{s.duration_minutes} мин</p>
                  <p className="text-blue-400 font-bold text-lg mt-1.5">{s.price.toLocaleString('ru-RU')} ₸</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Кнопки действий */}
        <div className="flex gap-3 mb-2">
          {!myReg && (
            <button
              onClick={() => setShowModal(true)}
              className="flex-1 py-4 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm transition-all shadow-lg shadow-blue-900/40 flex items-center justify-center gap-2"
            >
              🚗 Встать в очередь
            </button>
          )}
          <div className="relative">
            <button
              onClick={() => setShowNavMenu(!showNavMenu)}
              className="h-full px-5 rounded-2xl font-bold text-sm flex items-center gap-2 transition-all"
              style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.12)', minHeight: '56px' }}
            >
              🧭 Поехать
            </button>
            {showNavMenu && (
              <div className="absolute bottom-full mb-2 right-0 rounded-2xl overflow-hidden z-10 min-w-[180px]" style={{ background: '#1e2a3a', border: '1px solid rgba(255,255,255,0.15)' }}>
                <a href={googleMapsUrl} target="_blank" rel="noreferrer"
                  className="flex items-center gap-3 px-4 py-3 hover:bg-white/10 transition-colors text-sm font-medium">
                  🗺️ Google Maps
                </a>
                <div style={{ height: '1px', background: 'rgba(255,255,255,0.08)' }} />
                <a href={twoGisUrl} target="_blank" rel="noreferrer"
                  className="flex items-center gap-3 px-4 py-3 hover:bg-white/10 transition-colors text-sm font-medium">
                  📍 2GIS
                </a>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Вкладки */}
      <div className="px-4 mb-4">
        <div className="flex rounded-2xl p-1" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
          {(['queue', 'map'] as Tab[]).map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition-all ${activeTab === tab ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/50' : 'text-gray-500'}`}>
              {tab === 'queue' ? '📋 Очередь' : '🗺️ Карта'}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 pb-10">
        {/* Очередь */}
        {activeTab === 'queue' && (
          <>
            <p className="text-xs text-gray-600 uppercase tracking-wider font-semibold mb-3">Текущая очередь</p>
            {loading ? (
              <div className="text-center py-16">
                <div className="inline-block w-8 h-8 border-4 border-gray-800 border-t-blue-500 rounded-full animate-spin" />
              </div>
            ) : orders.length === 0 ? (
              <div className="text-center py-12">
                <div className="w-20 h-20 mx-auto mb-4 rounded-full flex items-center justify-center text-4xl" style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.2)' }}>✅</div>
                <p className="text-xl font-bold">Очередь пуста</p>
                <p className="text-gray-600 mt-1 text-sm">Приезжайте — ждать не нужно!</p>
              </div>
            ) : (
              <div className="space-y-2">
                {orders.map((order, index) => {
                  const isActive = order.status === 'in_progress'
                  const isMe     = myReg?.id === order.id
                  const srvcs    = order.order_services || []
                  return (
                    <div key={order.id} className="rounded-2xl p-4"
                      style={{
                        background: isMe ? 'rgba(234,179,8,0.06)' : isActive ? 'rgba(37,99,235,0.07)' : 'rgba(255,255,255,0.03)',
                        border: `1px solid ${isMe ? 'rgba(234,179,8,0.3)' : isActive ? 'rgba(59,130,246,0.2)' : 'rgba(255,255,255,0.07)'}`,
                      }}>
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-lg shrink-0"
                          style={{ background: isMe ? '#eab308' : isActive ? '#2563eb' : 'rgba(255,255,255,0.08)', color: isMe ? '#000' : '#fff' }}>
                          {index + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <p className="font-bold text-white text-sm">{order.car_number || order.client_name || 'Клиент'}</p>
                            {isMe && <span className="text-xs px-2 py-0.5 rounded-full font-semibold" style={{ background: 'rgba(234,179,8,0.18)', color: '#fbbf24', border: '1px solid rgba(234,179,8,0.3)' }}>Это вы</span>}
                            <span className="text-xs px-2 py-0.5 rounded-full font-medium" style={{ background: isActive ? 'rgba(37,99,235,0.18)' : 'rgba(234,88,12,0.13)', color: isActive ? '#60a5fa' : '#fb923c', border: `1px solid ${isActive ? 'rgba(59,130,246,0.25)' : 'rgba(234,88,12,0.2)'}` }}>
                              {isActive ? '💧 Моется' : '⏳ Ожидает'}
                            </span>
                          </div>
                          {order.client_name && order.car_number && <p className="text-xs text-gray-600 mt-0.5">{order.client_name}</p>}
                          {srvcs.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {srvcs.map((os, i) => (
                                <span key={i} className="text-xs text-gray-600 px-1.5 py-0.5 rounded-md" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)' }}>{os.service?.name}</span>
                              ))}
                            </div>
                          )}
                          {!isActive && <p className="text-xs text-gray-700 mt-1">~{etaForPos(index).label}</p>}
                        </div>
                        {isActive && <div className="text-xl animate-pulse shrink-0">💧</div>}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}

        {/* Карта */}
        {activeTab === 'map' && (
          <>
            <p className="text-xs text-gray-600 uppercase tracking-wider font-semibold mb-3">На карте</p>
            <MapComponent
              registeredWashes={[{
                id: carWashId,
                name: carWash?.name ?? 'Автомойка',
                address: carWash?.address ?? '',
                waiting: waiting.length,
                inProgress: inProgress.length,
                eta: eta.label,
                lat: 51.1674,
                lng: 71.4483,
              } satisfies RegisteredWash]}
            />
          </>
        )}
      </div>

      {/* Модалка "Встать в очередь" */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-end" style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(6px)' }}
          onClick={e => { if (e.target === e.currentTarget) setShowModal(false) }}>
          <div className="w-full rounded-t-3xl p-6 pb-10" style={{ background: '#111827', border: '1px solid rgba(255,255,255,0.1)' }}>
            <div className="w-10 h-1 rounded-full mx-auto mb-6" style={{ background: 'rgba(255,255,255,0.2)' }} />
            <h2 className="text-xl font-bold mb-1">Встать в очередь</h2>
            <p className="text-gray-500 text-sm mb-6">Заполните данные — оператор вас увидит</p>
            <div className="space-y-3 mb-5">
              <div>
                <label className="text-xs text-gray-500 uppercase tracking-wider mb-1.5 block">Ваше имя</label>
                <input type="text" placeholder="Например: Олжас" value={clientName} onChange={e => setClientName(e.target.value)}
                  className="w-full rounded-xl px-4 py-3.5 text-white placeholder-gray-700 text-sm outline-none"
                  style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.1)' }} />
              </div>
              <div>
                <label className="text-xs text-gray-500 uppercase tracking-wider mb-1.5 block">Номер машины *</label>
                <input type="text" placeholder="212ЕЗР01" value={carNumber}
                  onChange={e => { setCarNumber(e.target.value.toUpperCase()); setJoinError('') }}
                  className="w-full rounded-xl px-4 py-3.5 text-white placeholder-gray-700 text-sm outline-none font-mono tracking-wider"
                  style={{ background: 'rgba(255,255,255,0.07)', border: `1px solid ${joinError ? 'rgba(239,68,68,0.5)' : 'rgba(255,255,255,0.1)'}` }} />
                {joinError && <p className="text-red-400 text-xs mt-1.5">{joinError}</p>}
              </div>
            </div>
            <button onClick={handleJoin} disabled={joining || !carNumber.trim()}
              className="w-full py-4 rounded-2xl font-bold text-base transition-all disabled:opacity-40"
              style={{ background: '#2563eb' }}>
              {joining ? '⏳ Добавляем...' : '✓ Встать в очередь'}
            </button>
            <button onClick={() => setShowModal(false)} className="w-full py-3 mt-2 text-sm font-medium" style={{ color: 'rgba(255,255,255,0.3)' }}>
              Отмена
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
