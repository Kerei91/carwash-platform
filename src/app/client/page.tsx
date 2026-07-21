'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { calculateEta } from '@/lib/utils'

type WashItem = {
  id: string
  name: string
  address: string | null
  phone: string | null
  waiting: number
  inProgress: number
  minPrice: number | null
  eta: string
  load: 'free' | 'medium' | 'busy'
}

const LOAD = {
  free:   { label: 'Свободно',        dot: 'bg-green-400',  text: 'text-green-400',  card: 'rgba(34,197,94,0.10)',   border: 'rgba(34,197,94,0.25)'  },
  medium: { label: 'Средняя загрузка', dot: 'bg-yellow-400', text: 'text-yellow-400', card: 'rgba(245,158,11,0.10)',  border: 'rgba(245,158,11,0.25)' },
  busy:   { label: 'Высокая загрузка', dot: 'bg-red-400',    text: 'text-red-400',    card: 'rgba(239,68,68,0.10)',   border: 'rgba(239,68,68,0.25)'  },
}

export default function ClientListPage() {
  const supabase = createClient()
  const [washes, setWashes] = useState<WashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [time, setTime] = useState(new Date())

  useEffect(() => {
    async function load() {
      const { data: cws } = await supabase
        .from('car_washes')
        .select('*')
        .eq('is_active', true)

      if (!cws) { setLoading(false); return }

      const enriched = await Promise.all(
        cws.map(async (cw) => {
          const [ordersRes, priceRes] = await Promise.all([
            supabase
              .from('orders')
              .select('status')
              .eq('car_wash_id', cw.id)
              .in('status', ['waiting', 'in_progress']),
            supabase
              .from('services')
              .select('price')
              .eq('car_wash_id', cw.id)
              .order('price', { ascending: true })
              .limit(1),
          ])

          const waiting    = ordersRes.data?.filter(o => o.status === 'waiting').length    ?? 0
          const inProgress = ordersRes.data?.filter(o => o.status === 'in_progress').length ?? 0
          const minPrice   = priceRes.data?.[0]?.price ?? null
          const eta        = calculateEta(waiting, inProgress, 3, 20, 1.2)
          const load: WashItem['load'] = waiting <= 2 ? 'free' : waiting <= 5 ? 'medium' : 'busy'

          return { id: cw.id, name: cw.name, address: cw.address, phone: cw.phone, waiting, inProgress, minPrice, eta: eta.label, load }
        })
      )

      enriched.sort((a, b) => a.waiting - b.waiting)
      setWashes(enriched)
      setLoading(false)
    }

    load()
    const dataTimer  = setInterval(load, 30000)
    const clockTimer = setInterval(() => setTime(new Date()), 1000)
    return () => { clearInterval(dataTimer); clearInterval(clockTimer) }
  }, [supabase])

  return (
    <div className="min-h-screen bg-[#080d1a] text-white">
      {/* Шапка */}
      <div className="px-4 pt-10 pb-5">
        <div className="flex items-center justify-between mb-7">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-xl shadow-lg shadow-blue-900/50">
              🚗
            </div>
            <div>
              <p className="font-extrabold text-base leading-tight">WashQueue</p>
              <p className="text-gray-500 text-xs">Астана</p>
            </div>
          </div>
          <span className="text-xs text-gray-600 font-mono">
            {time.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>

        <h1 className="text-2xl font-extrabold">Мойки рядом</h1>
        <p className="text-gray-500 text-sm mt-1">Сначала самые свободные</p>
      </div>

      {/* Список */}
      <div className="px-4 pb-12">
        {loading ? (
          <div className="text-center py-24">
            <div className="inline-block w-9 h-9 border-4 border-gray-800 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-gray-600 mt-4 text-sm">Загружаем мойки...</p>
          </div>
        ) : washes.length === 0 ? (
          <div className="text-center py-24">
            <p className="text-4xl mb-3">🤔</p>
            <p className="text-gray-500">Мойки не найдены</p>
          </div>
        ) : (
          <div className="space-y-3">
            {washes.map((w, i) => {
              const cfg = LOAD[w.load]
              return (
                <div
                  key={w.id}
                  onClick={() => { window.location.href = `/client/${w.id}` }}
                  className="rounded-2xl p-4 cursor-pointer transition-transform active:scale-[0.98]"
                  style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}
                >
                  <div className="flex items-start gap-3">
                    {/* Позиция по загрузке */}
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center text-lg font-extrabold shrink-0"
                      style={{ background: cfg.card, border: `1px solid ${cfg.border}` }}>
                      <span className={cfg.text}>{i + 1}</span>
                    </div>

                    <div className="flex-1 min-w-0">
                      {/* Название + статус */}
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="min-w-0">
                          <p className="font-bold text-white text-base leading-tight truncate">{w.name}</p>
                          {w.address && (
                            <p className="text-gray-500 text-xs mt-0.5 truncate">{w.address}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 px-2 py-1 rounded-lg" style={{ background: cfg.card, border: `1px solid ${cfg.border}` }}>
                          <div className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
                          <span className={`text-xs font-semibold ${cfg.text}`}>{cfg.label}</span>
                        </div>
                      </div>

                      {/* Статистика */}
                      <div className="flex flex-wrap gap-2">
                        <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg" style={{ background: 'rgba(255,255,255,0.06)' }}>
                          <span className="text-gray-500 text-xs">ETA</span>
                          <span className="font-bold text-white text-sm">{w.eta}</span>
                        </div>
                        <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg" style={{ background: 'rgba(255,255,255,0.06)' }}>
                          <span className="text-gray-500 text-xs">Очередь</span>
                          <span className="font-bold text-white text-sm">{w.waiting} авто</span>
                        </div>
                        {w.minPrice && (
                          <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg" style={{ background: 'rgba(37,99,235,0.12)', border: '1px solid rgba(59,130,246,0.2)' }}>
                            <span className="text-blue-400 text-xs font-semibold">от {w.minPrice.toLocaleString('ru-RU')} ₸</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Стрелка */}
                  <div className="flex justify-end mt-2">
                    <span className="text-gray-700 text-sm">→</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
