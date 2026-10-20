'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Wallet, Car, Clock, Timer, UserX, Smartphone, Loader2, LogOut, ListChecks,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import WashSettingsForm from '@/components/WashSettingsForm'
import LearningCard from '@/components/LearningCard'

type Period = 'today' | '7d' | '30d'
type Tab = 'overview' | 'settings'

type OrderRow = {
  id: string
  status: string
  source: string | null
  total_price: number
  created_at: string
  started_at: string | null
  completed_at: string | null
  order_services: { price: number; service: { name: string } | null }[]
}

const PERIODS: { key: Period; label: string; days: number }[] = [
  { key: 'today', label: 'Сегодня', days: 1 },
  { key: '7d',    label: '7 дней',  days: 7 },
  { key: '30d',   label: '30 дней', days: 30 },
]

const ASTANA_MS = 5 * 3600 * 1000

// Начало дня по Астане (UTC+5), daysAgo дней назад
function astanaDayStart(daysAgo = 0) {
  const a = new Date(Date.now() + ASTANA_MS)
  return new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate() - daysAgo) - ASTANA_MS)
}

function astanaHour(iso: string) {
  return new Date(new Date(iso).getTime() + ASTANA_MS).getUTCHours()
}

function astanaDateKey(iso: string) {
  return new Date(new Date(iso).getTime() + ASTANA_MS).toISOString().slice(0, 10)
}

function minutesBetween(a: string, b: string) {
  return (new Date(b).getTime() - new Date(a).getTime()) / 60000
}

function avg(xs: number[]) {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null
}

const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} ₸`

export default function ManagerPage() {
  const supabase = createClient()
  const [carWashId, setCarWashId] = useState<string | null>(null)
  const [staffName, setStaffName] = useState('')
  const [tab, setTab] = useState<Tab>('overview')
  const [period, setPeriod] = useState<Period>('today')
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [washName, setWashName] = useState('')
  const [loading, setLoading] = useState(true)

  // Доступ только для менеджера (настоящий вход сделаем в части «Защита данных»)
  useEffect(() => {
    void Promise.resolve().then(() => {
      const id = localStorage.getItem('car_wash_id')
      const role = localStorage.getItem('staff_role')
      if (!id || role !== 'manager') { window.location.replace('/login'); return }
      setCarWashId(id)
      setStaffName(localStorage.getItem('staff_name') ?? 'Менеджер')
    })
  }, [])

  const days = PERIODS.find(p => p.key === period)!.days

  const load = useCallback(async () => {
    if (!carWashId) return
    setLoading(true)
    const from = astanaDayStart(days - 1).toISOString()
    const [ordersRes, washRes] = await Promise.all([
      supabase.from('orders')
        .select('id, status, source, total_price, created_at, started_at, completed_at, order_services(price, service:services(name))')
        .eq('car_wash_id', carWashId)
        .gte('created_at', from)
        .order('created_at'),
      supabase.from('car_washes').select('name').eq('id', carWashId).single(),
    ])
    setOrders((ordersRes.data ?? []) as unknown as OrderRow[])
    if (washRes.data) setWashName(washRes.data.name)
    setLoading(false)
  }, [carWashId, days, supabase])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  // ── Показатели ──
  const stats = useMemo(() => {
    const done      = orders.filter(o => o.status === 'done')
    const noShow    = orders.filter(o => o.status === 'no_show').length
    const cancelled = orders.filter(o => o.status === 'cancelled').length
    const online    = orders.filter(o => o.source === 'online').length
    const waits     = orders.filter(o => o.started_at).map(o => minutesBetween(o.created_at, o.started_at!))
    const washes    = done.filter(o => o.started_at && o.completed_at).map(o => minutesBetween(o.started_at!, o.completed_at!))

    const services = new Map<string, { count: number; revenue: number }>()
    for (const o of done) for (const os of o.order_services ?? []) {
      const name = os.service?.name ?? 'Без названия'
      const cur = services.get(name) ?? { count: 0, revenue: 0 }
      services.set(name, { count: cur.count + 1, revenue: cur.revenue + os.price })
    }

    return {
      revenue: done.reduce((s, o) => s + (o.total_price || 0), 0),
      washed: done.length,
      avgWait: avg(waits),
      avgWash: avg(washes),
      noShow, cancelled,
      lost: noShow + cancelled,
      total: orders.length,
      onlineShare: orders.length ? Math.round((online / orders.length) * 100) : 0,
      topServices: [...services.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 5),
    }
  }, [orders])

  // ── Загрузка по часам (когда приезжают) ──
  const byHour = useMemo(() => {
    const counts = Array.from({ length: 24 }, () => 0)
    for (const o of orders) counts[astanaHour(o.created_at)]++
    // Показываем рабочие часы: от первого часа с машинами до последнего, но не уже 8–22
    const nonZero = counts.map((c, h) => (c ? h : -1)).filter(h => h >= 0)
    const from = Math.min(8, ...nonZero), to = Math.max(21, ...nonZero)
    return counts.slice(from, to + 1).map((v, i) => ({ label: `${from + i}`, tip: `${from + i}:00–${from + i + 1}:00`, value: v }))
  }, [orders])

  // ── Выручка: по часам за сегодня, по дням за период ──
  const revenueSeries = useMemo(() => {
    const done = orders.filter(o => o.status === 'done')
    if (days === 1) {
      const sums = Array.from({ length: 24 }, () => 0)
      for (const o of done) sums[astanaHour(o.completed_at ?? o.created_at)] += o.total_price || 0
      return sums.slice(8, 22).map((v, i) => ({ label: `${8 + i}`, tip: `${8 + i}:00–${9 + i}:00`, value: v }))
    }
    const sums = new Map<string, number>()
    for (let d = days - 1; d >= 0; d--) sums.set(astanaDateKey(astanaDayStart(d).toISOString()), 0)
    for (const o of done) {
      const k = astanaDateKey(o.completed_at ?? o.created_at)
      if (sums.has(k)) sums.set(k, sums.get(k)! + (o.total_price || 0))
    }
    return [...sums.entries()].map(([k, v]) => {
      const [, m, d] = k.split('-')
      return { label: days > 7 ? `${Number(d)}` : `${Number(d)}.${m}`, tip: `${Number(d)}.${m}`, value: v }
    })
  }, [orders, days])

  function logout() {
    localStorage.clear()
    window.location.replace('/login')
  }

  if (!carWashId) return <div className="min-h-screen bg-gray-50" />

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      {/* Шапка */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold truncate">Панель менеджера</h1>
            <p className="text-xs text-gray-500 truncate">{washName} · {staffName}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/operator" className="hidden sm:flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-semibold text-gray-600 hover:bg-gray-100">
              <ListChecks className="w-4 h-4" /> Очередь
            </Link>
            <button onClick={logout} className="flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm text-gray-500 hover:text-red-600 hover:bg-red-50">
              <LogOut className="w-4 h-4" /> Выйти
            </button>
          </div>
        </div>
        <div className="max-w-5xl mx-auto px-4 flex gap-6">
          {([['overview', 'Обзор'], ['settings', 'Настройки']] as const).map(([k, l]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`pb-3 text-sm font-semibold border-b-2 transition-colors ${tab === k ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6">
        {tab === 'overview' ? (
          <>
            {/* Период — один ряд над всеми графиками */}
            <div className="flex items-center justify-between gap-3 mb-5">
              <div className="inline-flex p-1 rounded-xl bg-white border border-gray-200">
                {PERIODS.map(p => (
                  <button
                    key={p.key}
                    onClick={() => setPeriod(p.key)}
                    className={`h-8 px-4 rounded-lg text-sm font-semibold transition-colors ${period === p.key ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {loading && <Loader2 className="w-5 h-5 text-gray-400 animate-spin" />}
            </div>

            {/* Показатели */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              <StatTile icon={<Wallet />} label="Выручка" value={money(stats.revenue)} hint={`${stats.washed} ${plural(stats.washed, 'машина', 'машины', 'машин')} помыто`} />
              <StatTile icon={<Car />} label="Помыто машин" value={String(stats.washed)} hint={`из ${stats.total} ${plural(stats.total, 'записи', 'записей', 'записей')}`} />
              <StatTile icon={<Clock />} label="Среднее ожидание" value={stats.avgWait == null ? '—' : `${Math.round(stats.avgWait)} мин`} hint="от записи до начала мойки" />
              <StatTile icon={<Timer />} label="Средняя мойка" value={stats.avgWash == null ? '—' : `${Math.round(stats.avgWash)} мин`} hint="от начала до готовности" />
              <StatTile icon={<UserX />} label="Неявки и отмены" value={String(stats.lost)} hint={`${stats.noShow} не приехали · ${stats.cancelled} отменили`} />
              <StatTile icon={<Smartphone />} label="Онлайн-записи" value={`${stats.onlineShare}%`} hint="доля записей через приложение и сайт" />
            </div>

            {/* Графики */}
            <div className="grid lg:grid-cols-2 gap-4 mt-4">
              <ChartCard
                title={days === 1 ? 'Выручка по часам' : 'Выручка по дням'}
                subtitle="только завершённые мойки"
              >
                <BarChart data={revenueSeries} format={money} axisFormat={v => v >= 1000 ? `${(v / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} тыс` : String(Math.round(v))} />
              </ChartCard>
              <ChartCard title="Когда приезжают" subtitle="записи по часам — видно пиковое время">
                <BarChart data={byHour} format={v => `${v} ${plural(v, 'машина', 'машины', 'машин')}`} axisFormat={v => (Number.isInteger(v) ? String(v) : '')} />
              </ChartCard>
            </div>

            <LearningCard carWashId={carWashId} />

            {/* Популярные услуги */}
            <div className="mt-4 bg-white rounded-2xl border border-gray-200 p-5">
              <h2 className="font-bold">Популярные услуги</h2>
              {stats.topServices.length === 0 ? (
                <p className="text-sm text-gray-500 mt-3">Пока нет завершённых моек с выбранными услугами</p>
              ) : (
                <table className="w-full mt-3 text-sm">
                  <thead>
                    <tr className="text-left text-gray-500">
                      <th className="font-medium py-2">Услуга</th>
                      <th className="font-medium py-2 text-right">Раз</th>
                      <th className="font-medium py-2 text-right">Выручка</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.topServices.map(([name, s]) => (
                      <tr key={name} className="border-t border-gray-100">
                        <td className="py-2.5 font-medium">{name}</td>
                        <td className="py-2.5 text-right tabular-nums">{s.count}</td>
                        <td className="py-2.5 text-right tabular-nums">{money(s.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        ) : (
          <WashSettingsForm carWashId={carWashId} />
        )}
      </main>
    </div>
  )
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

function StatTile({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-4">
      <div className="flex items-center gap-2 text-gray-500 text-sm [&_svg]:w-4 [&_svg]:h-4">
        {icon} {label}
      </div>
      <p className="mt-2 text-2xl font-extrabold tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-gray-500">{hint}</p>
    </div>
  )
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5">
      <h2 className="font-bold">{title}</h2>
      <p className="text-xs text-gray-500">{subtitle}</p>
      <div className="mt-4">{children}</div>
    </div>
  )
}

// Круглая верхняя граница шкалы: 111 500 → 200 000, 61 → 80
function niceCeil(v: number) {
  if (v <= 0) return 0
  const p = 10 ** Math.floor(Math.log10(v))
  const f = v / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 4 ? 4 : f <= 5 ? 5 : 10) * p
}

// Столбчатая диаграмма одного показателя: тонкие столбцы, скругление 4px сверху,
// зазор 2px, бледная сетка, шкала в отдельной колонке, подсказка при наведении на колонку
function BarChart({ data, format, axisFormat }: {
  data: { label: string; tip: string; value: number }[]
  format: (v: number) => string
  axisFormat: (v: number) => string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const max = niceCeil(Math.max(...data.map(d => d.value), 0))
  const allZero = max === 0
  const step = data.length > 16 ? Math.ceil(data.length / 8) : data.length > 10 ? 2 : 1

  return (
    <div className="relative">
      {allZero && (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-gray-400 z-10">Пока нет данных за этот период</p>
      )}
      <div className="flex gap-2">
        {/* Шкала */}
        <div className="relative w-12 h-44 shrink-0">
          {!allZero && [0, 0.5, 1].map(f => (
            <span key={f} className="absolute right-0 translate-y-1/2 text-[10px] text-gray-400 tabular-nums" style={{ bottom: `${f * 100}%` }}>
              {axisFormat(max * f)}
            </span>
          ))}
        </div>

        <div className="flex-1 min-w-0">
          <div className="relative h-44">
            {/* Сетка */}
            {[0, 0.5, 1].map(f => (
              <div key={f} className="absolute inset-x-0 border-t border-gray-100" style={{ bottom: `${f * 100}%` }} />
            ))}
            {/* Столбцы */}
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {data.map((d, i) => (
                <div
                  key={i}
                  className="relative flex-1 h-full flex items-end cursor-default"
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                >
                  <div
                    className={`w-full rounded-t-[4px] transition-colors ${hover === i ? 'bg-blue-700' : 'bg-blue-600'}`}
                    style={{ height: allZero ? 0 : `${(d.value / max) * 100}%`, minHeight: d.value ? 2 : 0 }}
                  />
                  {hover === i && !allZero && (
                    <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 z-20 whitespace-nowrap rounded-lg bg-gray-900 text-white text-xs px-2.5 py-1.5 shadow-lg pointer-events-none">
                      <span className="text-gray-300">{d.tip}</span> · <b>{format(d.value)}</b>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
          {/* Подписи оси */}
          <div className="flex gap-[2px] mt-1.5">
            {data.map((d, i) => (
              <div key={i} className="flex-1 text-center text-[10px] text-gray-400 tabular-nums">
                {i % step === 0 ? d.label : ''}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
