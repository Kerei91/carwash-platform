'use client'

// Настройки одной мойки: часы работы, наценки, боксы, услуги.
// Используется в панели менеджера и в админке платформы.

import { useCallback, useEffect, useState } from 'react'
import { Plus, Check, Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { settingsOf, type WashSettings } from '@/lib/queue'

type ServiceRow = { id: string; name: string; price: number; duration_minutes: number; is_active: boolean }

export default function WashSettingsForm({ carWashId, hideStaffNote = false }: { carWashId: string; hideStaffNote?: boolean }) {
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

      {!hideStaffNote && (
        <p className="text-xs text-gray-400 px-1">
          Сотрудников и PIN-коды заводит администратор платформы
        </p>
      )}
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
