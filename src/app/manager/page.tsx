'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Wallet, Car, Clock, Timer, UserX, Smartphone, Plus, Check, Loader2, LogOut, ListChecks,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { settingsOf, type WashSettings } from '@/lib/queue'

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

type ServiceRow = { id: string; name: string; price: number; duration_minutes: number; is_active: boolean }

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
          <SettingsTab carWashId={carWashId} />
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

// ─────────────────────────────── Настройки ───────────────────────────────

function SettingsTab({ carWashId }: { carWashId: string }) {
  const supabase = createClient()
  const [s, setS] = useState<WashSettings | null>(null)
  const [boxes, setBoxes] = useState<{ id: string; number: number; is_active: boolean }[]>([])
  const [services, setServices] = useState<ServiceRow[]>([])
  const [saved, setSaved] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const [w, b, sv] = await Promise.all([
      supabase.from('car_washes').select('*').eq('id', carWashId).single(),
      supabase.from('boxes').select('id, number, is_active').eq('car_wash_id', carWashId).order('number'),
      supabase.from('services').select('id, name, price, duration_minutes, is_active').eq('car_wash_id', carWashId).order('price'),
    ])
    setS(settingsOf(w.data))
    setBoxes(b.data ?? [])
    setServices(sv.data ?? [])
  }, [carWashId, supabase])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  function flash(msg: string) {
    setSaved(msg)
    setTimeout(() => setSaved(null), 2000)
  }

  async function saveWash() {
    if (!s) return
    setSaving(true); setError('')
    const { error } = await supabase.from('car_washes').update({
      open_time: s.open_time, close_time: s.close_time,
      crossover_pct: s.crossover_pct, suv_pct: s.suv_pct, checkin_minutes: s.checkin_minutes,
    }).eq('id', carWashId)
    setSaving(false)
    if (error) setError('Не удалось сохранить. Проверьте, что выполнен 02_queue_logic.sql')
    else flash('Настройки сохранены')
  }

  // Число боксов: добавляем новые или выключаем последние (историю заказов не трогаем)
  async function setBoxCount(n: number) {
    const active = boxes.filter(b => b.is_active)
    if (n < 1 || n === active.length) return
    if (n > active.length) {
      const inactive = boxes.filter(b => !b.is_active).slice(0, n - active.length)
      if (inactive.length) await supabase.from('boxes').update({ is_active: true }).in('id', inactive.map(b => b.id))
      const need = n - active.length - inactive.length
      const maxNum = Math.max(0, ...boxes.map(b => b.number))
      if (need > 0) {
        await supabase.from('boxes').insert(Array.from({ length: need }, (_, i) => ({
          car_wash_id: carWashId, number: maxNum + i + 1, name: `Бокс ${maxNum + i + 1}`, is_active: true,
        })))
      }
    } else {
      const off = [...active].sort((a, b) => b.number - a.number).slice(0, active.length - n)
      await supabase.from('boxes').update({ is_active: false }).in('id', off.map(b => b.id))
    }
    await load()
    flash('Боксы обновлены')
  }

  async function saveService(row: ServiceRow) {
    if (!row.name.trim()) { setError('У услуги должно быть название'); return }
    setError('')
    const payload = { name: row.name.trim(), price: Math.max(0, Math.round(row.price)), duration_minutes: Math.max(5, Math.round(row.duration_minutes)), is_active: row.is_active }
    const { error } = row.id.startsWith('new-')
      ? await supabase.from('services').insert({ ...payload, car_wash_id: carWashId })
      : await supabase.from('services').update(payload).eq('id', row.id)
    if (error) { setError('Не удалось сохранить услугу'); return }
    await load()
    flash('Услуга сохранена')
  }

  if (!s) return <Loader2 className="w-6 h-6 text-gray-400 animate-spin mx-auto mt-10" />

  const activeBoxes = boxes.filter(b => b.is_active).length
  const field = 'h-10 px-3 rounded-lg border border-gray-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'

  return (
    <div className="space-y-4">
      {(saved || error) && (
        <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-sm font-semibold shadow-lg ${error ? 'bg-red-600 text-white' : 'bg-gray-900 text-white'}`}>
          {error || <span className="flex items-center gap-2"><Check className="w-4 h-4" /> {saved}</span>}
        </div>
      )}

      {/* Режим работы и правила */}
      <section className="bg-white rounded-2xl border border-gray-200 p-5">
        <h2 className="font-bold">Режим работы и правила</h2>
        <p className="text-xs text-gray-500">Клиенты увидят изменения сразу. Одинаковое время открытия и закрытия — круглосуточно</p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
          <Field label="Открытие">
            <input type="time" value={s.open_time.slice(0, 5)} onChange={e => setS({ ...s, open_time: `${e.target.value}:00` })} className={field} />
          </Field>
          <Field label="Закрытие">
            <input type="time" value={s.close_time.slice(0, 5)} onChange={e => setS({ ...s, close_time: `${e.target.value}:00` })} className={field} />
          </Field>
          <Field label="Время на «Я на месте», мин" hint="потом запись отменяется">
            <input type="number" min={5} max={60} value={s.checkin_minutes} onChange={e => setS({ ...s, checkin_minutes: Number(e.target.value) })} className={field} />
          </Field>
          <Field label="Наценка: кроссовер, %">
            <input type="number" min={0} max={200} value={s.crossover_pct} onChange={e => setS({ ...s, crossover_pct: Number(e.target.value) })} className={field} />
          </Field>
          <Field label="Наценка: джип / минивэн, %">
            <input type="number" min={0} max={200} value={s.suv_pct} onChange={e => setS({ ...s, suv_pct: Number(e.target.value) })} className={field} />
          </Field>
        </div>
        <button onClick={saveWash} disabled={saving} className="mt-5 h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50 flex items-center gap-2">
          {saving && <Loader2 className="w-4 h-4 animate-spin" />} Сохранить
        </button>
      </section>

      {/* Боксы */}
      <section className="bg-white rounded-2xl border border-gray-200 p-5">
        <h2 className="font-bold">Боксы</h2>
        <p className="text-xs text-gray-500">Сколько машин можно мыть одновременно — от этого зависит время ожидания</p>
        <div className="flex items-center gap-3 mt-4">
          <button onClick={() => setBoxCount(activeBoxes - 1)} disabled={activeBoxes <= 1} className="w-10 h-10 rounded-lg border border-gray-200 text-lg font-bold hover:bg-gray-50 disabled:opacity-30">−</button>
          <span className="text-2xl font-extrabold tabular-nums w-10 text-center">{activeBoxes}</span>
          <button onClick={() => setBoxCount(activeBoxes + 1)} className="w-10 h-10 rounded-lg border border-gray-200 text-lg font-bold hover:bg-gray-50">+</button>
        </div>
      </section>

      {/* Услуги */}
      <section className="bg-white rounded-2xl border border-gray-200 p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold">Услуги и цены</h2>
            <p className="text-xs text-gray-500">Цена и время — для седана. Для других кузовов наценка добавится автоматически</p>
          </div>
          <button
            onClick={() => setServices([...services, { id: `new-${Date.now()}`, name: '', price: 0, duration_minutes: 20, is_active: true }])}
            className="h-9 px-3 rounded-lg border border-gray-200 text-sm font-semibold hover:bg-gray-50 flex items-center gap-1.5 shrink-0"
          >
            <Plus className="w-4 h-4" /> Добавить
          </button>
        </div>
        <div className="mt-4 space-y-2">
          {services.map(row => (
            <ServiceEditor key={row.id} row={row} onSave={saveService} field={field} />
          ))}
        </div>
      </section>

      <p className="text-xs text-gray-400 px-1">
        Управление сотрудниками и PIN-кодами появится вместе с новым входом (часть «Защита данных»)
      </p>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="text-xs text-gray-400">{hint}</span>}
    </label>
  )
}

function ServiceEditor({ row, onSave, field }: { row: ServiceRow; onSave: (r: ServiceRow) => Promise<void>; field: string }) {
  const [r, setR] = useState(row)
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(r) !== JSON.stringify(row)

  return (
    <div className={`grid grid-cols-2 sm:grid-cols-[1fr_120px_110px_auto_auto] gap-2 items-center p-2 rounded-xl ${r.is_active ? '' : 'bg-gray-50'}`}>
      <input value={r.name} onChange={e => setR({ ...r, name: e.target.value })} placeholder="Название услуги" className={`${field} col-span-2 sm:col-span-1 ${r.is_active ? '' : 'text-gray-400'}`} />
      <div className="relative">
        <input type="number" min={0} step={100} value={r.price} onChange={e => setR({ ...r, price: Number(e.target.value) })} className={`${field} w-full pr-7`} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">₸</span>
      </div>
      <div className="relative">
        <input type="number" min={5} step={5} value={r.duration_minutes} onChange={e => setR({ ...r, duration_minutes: Number(e.target.value) })} className={`${field} w-full pr-10`} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">мин</span>
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer select-none px-1">
        <input type="checkbox" checked={r.is_active} onChange={e => setR({ ...r, is_active: e.target.checked })} className="accent-blue-600 w-4 h-4" />
        Активна
      </label>
      <button
        onClick={async () => { setBusy(true); await onSave(r); setBusy(false) }}
        disabled={!dirty || busy}
        className="h-10 px-4 rounded-lg bg-gray-900 text-white text-sm font-semibold disabled:opacity-20 flex items-center justify-center gap-1.5"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Сохранить
      </button>
    </div>
  )
}
