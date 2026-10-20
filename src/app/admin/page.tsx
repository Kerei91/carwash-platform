'use client'

import { useCallback, useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  Plus, ArrowLeft, MapPin, AlertTriangle, Check, Loader2, LogOut, Store, Users, ListOrdered, Power, KeyRound, Eye, EyeOff,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import WashSettingsForm from '@/components/WashSettingsForm'

const LocationPicker = dynamic(() => import('@/components/LocationPicker'), {
  ssr: false,
  loading: () => <div className="h-[300px] rounded-xl bg-gray-100 animate-pulse" />,
})

type Wash = {
  id: string
  name: string
  address: string | null
  phone: string | null
  lat: number | null
  lng: number | null
  is_active: boolean
}

type WashSummary = Wash & { services: number; boxes: number; staff: number; today: number; queue: number }

type Staff = { id: string; name: string | null; phone: string; role: 'operator' | 'manager' | 'admin'; pin: string | null; is_active: boolean }

type View = { kind: 'list' } | { kind: 'new' } | { kind: 'edit'; id: string }

const STANDARD_SERVICES = [
  { name: 'Экспресс мойка',   duration_minutes: 15, price: 2000 },
  { name: 'Стандарт',         duration_minutes: 25, price: 3500 },
  { name: 'Полная мойка',     duration_minutes: 40, price: 5000 },
  { name: 'Химчистка салона', duration_minutes: 90, price: 15000 },
]

const ROLE_LABEL: Record<Staff['role'], string> = { operator: 'Оператор', manager: 'Менеджер', admin: 'Админ' }

const field = 'h-10 px-3 rounded-lg border border-gray-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-full'

function astanaTodayStartISO() {
  const a = new Date(Date.now() + 5 * 3600e3)
  return new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()) - 5 * 3600e3).toISOString()
}

export default function AdminPage() {
  const [ready, setReady] = useState(false)
  const [view, setView] = useState<View>({ kind: 'list' })

  // Доступ только для администратора платформы (настоящий вход — часть «Защита данных»)
  useEffect(() => {
    void Promise.resolve().then(() => {
      if (localStorage.getItem('staff_role') !== 'admin') { window.location.replace('/login'); return }
      setReady(true)
    })
  }, [])

  function logout() {
    localStorage.clear()
    window.location.replace('/login')
  }

  if (!ready) return <div className="min-h-screen bg-gray-50" />

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-extrabold">Админ платформы</h1>
            <p className="text-xs text-gray-500">WashQueue · подключение моек и сотрудников</p>
          </div>
          <button onClick={logout} className="flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm text-gray-500 hover:text-red-600 hover:bg-red-50">
            <LogOut className="w-4 h-4" /> Выйти
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6">
        {view.kind === 'list' && <WashList onNew={() => setView({ kind: 'new' })} onOpen={id => setView({ kind: 'edit', id })} />}
        {view.kind === 'new' && <NewWash onBack={() => setView({ kind: 'list' })} onCreated={id => setView({ kind: 'edit', id })} />}
        {view.kind === 'edit' && <EditWash id={view.id} onBack={() => setView({ kind: 'list' })} />}
      </main>
    </div>
  )
}

// ───────────────────────────── Список моек ─────────────────────────────

function WashList({ onNew, onOpen }: { onNew: () => void; onOpen: (id: string) => void }) {
  const supabase = createClient()
  const [washes, setWashes] = useState<WashSummary[] | null>(null)

  const load = useCallback(async () => {
    const [w, sv, bx, st, od] = await Promise.all([
      supabase.from('car_washes').select('id, name, address, phone, lat, lng, is_active').order('created_at'),
      supabase.from('services').select('car_wash_id').eq('is_active', true),
      supabase.from('boxes').select('car_wash_id').eq('is_active', true),
      supabase.from('staff').select('car_wash_id').eq('is_active', true),
      supabase.from('orders').select('car_wash_id, status, created_at')
        .or(`status.in.(waiting,in_progress),created_at.gte.${astanaTodayStartISO()}`),
    ])
    const count = (rows: { car_wash_id: string | null }[] | null, id: string) => (rows ?? []).filter(r => r.car_wash_id === id).length
    const today = astanaTodayStartISO()
    setWashes((w.data ?? []).map(x => ({
      ...x,
      services: count(sv.data, x.id),
      boxes: count(bx.data, x.id),
      staff: count(st.data, x.id),
      today: (od.data ?? []).filter(o => o.car_wash_id === x.id && o.created_at >= today).length,
      queue: (od.data ?? []).filter(o => o.car_wash_id === x.id && (o.status === 'waiting' || o.status === 'in_progress')).length,
    })))
  }, [supabase])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  async function toggleActive(w: WashSummary) {
    await supabase.from('car_washes').update({ is_active: !w.is_active }).eq('id', w.id)
    load()
  }

  if (!washes) return <Loader2 className="w-6 h-6 text-gray-400 animate-spin mx-auto mt-10" />

  const active = washes.filter(w => w.is_active)
  const totals = {
    today: washes.reduce((s, w) => s + w.today, 0),
    queue: washes.reduce((s, w) => s + w.queue, 0),
  }

  return (
    <>
      <div className="grid grid-cols-3 gap-3">
        <Tile icon={<Store />} label="Моек на платформе" value={`${active.length}`} hint={washes.length > active.length ? `ещё ${washes.length - active.length} выключено` : 'все включены'} />
        <Tile icon={<ListOrdered />} label="Записей сегодня" value={`${totals.today}`} hint="по всем мойкам" />
        <Tile icon={<Users />} label="В очередях сейчас" value={`${totals.queue}`} hint="ждут или моются" />
      </div>

      <div className="flex items-center justify-between mt-8 mb-3">
        <h2 className="text-lg font-bold">Мойки</h2>
        <button onClick={onNew} className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center gap-1.5">
          <Plus className="w-4 h-4" /> Подключить мойку
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
        {washes.map(w => {
          const problems = [
            w.lat == null && 'нет точки на карте',
            w.services === 0 && 'нет услуг',
            w.staff === 0 && 'нет сотрудников',
          ].filter(Boolean) as string[]
          return (
            <div key={w.id} className={`flex flex-col sm:flex-row sm:items-center gap-3 p-4 ${w.is_active ? '' : 'bg-gray-50'}`}>
              <button onClick={() => onOpen(w.id)} className="flex-1 min-w-0 text-left">
                <div className="flex items-center gap-2">
                  <p className={`font-bold truncate ${w.is_active ? '' : 'text-gray-400'}`}>{w.name}</p>
                  {!w.is_active && <span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 text-gray-600">Выключена</span>}
                </div>
                <p className="text-sm text-gray-500 truncate">{w.address || 'Адрес не указан'}</p>
                <p className="text-xs text-gray-400 mt-1">
                  {w.boxes} {plural(w.boxes, 'бокс', 'бокса', 'боксов')} · {w.services} {plural(w.services, 'услуга', 'услуги', 'услуг')} · {w.staff} {plural(w.staff, 'сотрудник', 'сотрудника', 'сотрудников')} · сегодня {w.today} {plural(w.today, 'запись', 'записи', 'записей')}
                </p>
                {problems.length > 0 && (
                  <p className="text-xs text-amber-700 mt-1 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Не хватает: {problems.join(', ')}
                  </p>
                )}
              </button>
              <div className="flex gap-2 shrink-0">
                <button onClick={() => toggleActive(w)} className="h-9 px-3 rounded-lg border border-gray-200 text-sm font-medium hover:bg-gray-50 flex items-center gap-1.5">
                  <Power className="w-4 h-4" /> {w.is_active ? 'Выключить' : 'Включить'}
                </button>
                <button onClick={() => onOpen(w.id)} className="h-9 px-3 rounded-lg bg-gray-900 text-white text-sm font-semibold">
                  Открыть
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

// ───────────────────────────── Новая мойка ─────────────────────────────

function NewWash({ onBack, onCreated }: { onBack: () => void; onCreated: (id: string) => void }) {
  const supabase = createClient()
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [phone, setPhone] = useState('')
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null)
  const [openTime, setOpenTime] = useState('08:00')
  const [closeTime, setCloseTime] = useState('22:00')
  const [boxes, setBoxes] = useState(3)
  const [standard, setStandard] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function create() {
    if (!name.trim()) { setError('Укажите название мойки'); return }
    setSaving(true); setError('')

    const { data: wash, error: e1 } = await supabase.from('car_washes').insert({
      name: name.trim(),
      address: address.trim() || null,
      phone: phone.trim() || null,
      lat: point?.lat ?? null,
      lng: point?.lng ?? null,
      open_time: `${openTime}:00`,
      close_time: `${closeTime}:00`,
      is_active: false,   // включим, когда всё заполнено
    }).select('id').single()

    if (e1 || !wash) { setSaving(false); setError('Не удалось создать мойку'); return }

    await Promise.all([
      supabase.from('boxes').insert(Array.from({ length: boxes }, (_, i) => ({ car_wash_id: wash.id, number: i + 1, name: `Бокс ${i + 1}` }))),
      supabase.from('eta_config').insert({ car_wash_id: wash.id, k_coefficient: 1.2, default_duration_minutes: 20 }),
      standard
        ? supabase.from('services').insert(STANDARD_SERVICES.map(s => ({ ...s, car_wash_id: wash.id })))
        : Promise.resolve(),
    ])

    setSaving(false)
    onCreated(wash.id)
  }

  return (
    <div className="max-w-3xl">
      <BackLink onClick={onBack} />
      <h2 className="text-2xl font-extrabold mt-2">Подключить мойку</h2>
      <p className="text-sm text-gray-500">После создания добавите сотрудников и включите мойку — тогда её увидят клиенты</p>

      <section className="bg-white rounded-2xl border border-gray-200 p-5 mt-5 space-y-4">
        <h3 className="font-bold">Основное</h3>
        <Field label="Название *"><input value={name} onChange={e => setName(e.target.value)} placeholder="Например: Блеск Авто" className={field} /></Field>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Адрес"><input value={address} onChange={e => setAddress(e.target.value)} placeholder="Астана, пр. Республики 45" className={field} /></Field>
          <Field label="Телефон"><input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+7 701 000 0000" className={field} /></Field>
        </div>
      </section>

      <section className="bg-white rounded-2xl border border-gray-200 p-5 mt-4">
        <h3 className="font-bold flex items-center gap-2"><MapPin className="w-4 h-4" /> Место на карте</h3>
        <p className="text-xs text-gray-500 mb-3">Кликните по карте, где стоит мойка. Метку можно перетащить</p>
        <LocationPicker value={point} onChange={setPoint} />
        <p className="text-xs text-gray-400 mt-2">{point ? `Выбрано: ${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : 'Точка не выбрана — мойку не будет видно на карте'}</p>
      </section>

      <section className="bg-white rounded-2xl border border-gray-200 p-5 mt-4">
        <h3 className="font-bold">Работа</h3>
        <div className="grid sm:grid-cols-3 gap-4 mt-3">
          <Field label="Открытие"><input type="time" value={openTime} onChange={e => setOpenTime(e.target.value)} className={field} /></Field>
          <Field label="Закрытие"><input type="time" value={closeTime} onChange={e => setCloseTime(e.target.value)} className={field} /></Field>
          <Field label="Боксов"><input type="number" min={1} max={30} value={boxes} onChange={e => setBoxes(Math.max(1, Number(e.target.value)))} className={field} /></Field>
        </div>
        <label className="flex items-center gap-2 mt-4 text-sm cursor-pointer select-none">
          <input type="checkbox" checked={standard} onChange={e => setStandard(e.target.checked)} className="accent-blue-600 w-4 h-4" />
          Добавить стандартные услуги (экспресс, стандарт, полная, химчистка) — цены потом можно поменять
        </label>
      </section>

      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      <button onClick={create} disabled={saving} className="mt-5 h-11 px-6 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50 flex items-center gap-2">
        {saving && <Loader2 className="w-4 h-4 animate-spin" />} Создать мойку
      </button>
    </div>
  )
}

// ───────────────────────────── Мойка ─────────────────────────────

function EditWash({ id, onBack }: { id: string; onBack: () => void }) {
  const supabase = createClient()
  const [wash, setWash] = useState<Wash | null>(null)
  const [tab, setTab] = useState<'main' | 'settings' | 'staff'>('main')
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('car_washes').select('id, name, address, phone, lat, lng, is_active').eq('id', id).single()
    if (data) setWash(data)
  }, [id, supabase])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  async function saveMain() {
    if (!wash || !wash.name.trim()) return
    setSaving(true)
    await supabase.from('car_washes').update({
      name: wash.name.trim(), address: wash.address?.trim() || null, phone: wash.phone?.trim() || null,
      lat: wash.lat, lng: wash.lng, is_active: wash.is_active,
    }).eq('id', id)
    setSaving(false)
    setSavedMsg('Сохранено')
    setTimeout(() => setSavedMsg(''), 2000)
  }

  if (!wash) return <Loader2 className="w-6 h-6 text-gray-400 animate-spin mx-auto mt-10" />

  return (
    <div>
      <BackLink onClick={onBack} />
      <div className="flex items-center gap-3 mt-2">
        <h2 className="text-2xl font-extrabold">{wash.name}</h2>
        <span className={`text-xs px-2 py-0.5 rounded-full ${wash.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>
          {wash.is_active ? 'Видна клиентам' : 'Выключена'}
        </span>
      </div>

      <div className="flex gap-6 border-b border-gray-200 mt-4 mb-5">
        {([['main', 'Основное'], ['settings', 'Работа и услуги'], ['staff', 'Сотрудники']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`pb-3 text-sm font-semibold border-b-2 -mb-px ${tab === k ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
            {l}
          </button>
        ))}
      </div>

      {tab === 'main' && (
        <div className="max-w-3xl space-y-4">
          <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
            <Field label="Название"><input value={wash.name} onChange={e => setWash({ ...wash, name: e.target.value })} className={field} /></Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Адрес"><input value={wash.address ?? ''} onChange={e => setWash({ ...wash, address: e.target.value })} className={field} /></Field>
              <Field label="Телефон"><input value={wash.phone ?? ''} onChange={e => setWash({ ...wash, phone: e.target.value })} className={field} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
              <input type="checkbox" checked={wash.is_active} onChange={e => setWash({ ...wash, is_active: e.target.checked })} className="accent-blue-600 w-4 h-4" />
              Мойка видна клиентам и принимает записи
            </label>
          </section>
          <section className="bg-white rounded-2xl border border-gray-200 p-5">
            <h3 className="font-bold flex items-center gap-2"><MapPin className="w-4 h-4" /> Место на карте</h3>
            <p className="text-xs text-gray-500 mb-3">Кликните по карте или перетащите метку</p>
            <LocationPicker
              value={wash.lat != null && wash.lng != null ? { lat: wash.lat, lng: wash.lng } : null}
              onChange={p => setWash({ ...wash, lat: p.lat, lng: p.lng })}
            />
          </section>
          <div className="flex items-center gap-3">
            <button onClick={saveMain} disabled={saving} className="h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50 flex items-center gap-2">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />} Сохранить
            </button>
            {savedMsg && <span className="text-sm text-green-700 flex items-center gap-1"><Check className="w-4 h-4" /> {savedMsg}</span>}
          </div>
        </div>
      )}

      {tab === 'settings' && <WashSettingsForm carWashId={id} hideStaffNote />}
      {tab === 'staff' && <StaffManager carWashId={id} />}
    </div>
  )
}

// ───────────────────────────── Сотрудники ─────────────────────────────

function randomPin() {
  return String(Math.floor(1000 + Math.random() * 9000))
}

function StaffManager({ carWashId }: { carWashId: string }) {
  const supabase = createClient()
  const [staff, setStaff] = useState<Staff[] | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState<'operator' | 'manager'>('operator')
  const [pin, setPin] = useState(randomPin)
  const [shown, setShown] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.from('staff').select('id, name, phone, role, pin, is_active').eq('car_wash_id', carWashId).order('created_at')
    setStaff((data ?? []) as Staff[])
  }, [carWashId, supabase])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  // PIN должен быть уникальным на всей платформе — по нему определяется, кто входит
  async function pinTaken(p: string, exceptId?: string) {
    const { data } = await supabase.from('staff').select('id').eq('pin', p)
    return (data ?? []).some(r => r.id !== exceptId)
  }

  async function add() {
    setError('')
    if (!name.trim()) { setError('Укажите имя'); return }
    if (!phone.trim()) { setError('Укажите телефон'); return }
    if (!/^\d{4}$/.test(pin)) { setError('PIN — ровно 4 цифры'); return }
    setBusy(true)
    if (await pinTaken(pin)) { setBusy(false); setError('Такой PIN уже занят — нажмите «Другой»'); return }
    const { error: e } = await supabase.from('staff').insert({ car_wash_id: carWashId, name: name.trim(), phone: phone.trim(), role, pin, is_active: true })
    setBusy(false)
    if (e) { setError(e.message.includes('duplicate') ? 'Сотрудник с таким телефоном уже есть' : 'Не удалось добавить'); return }
    setName(''); setPhone(''); setPin(randomPin())
    load()
  }

  async function newPin(s: Staff) {
    let p = randomPin()
    while (await pinTaken(p, s.id)) p = randomPin()
    await supabase.from('staff').update({ pin: p }).eq('id', s.id)
    setShown(prev => ({ ...prev, [s.id]: true }))
    load()
  }

  async function toggle(s: Staff) {
    await supabase.from('staff').update({ is_active: !s.is_active }).eq('id', s.id)
    load()
  }

  if (!staff) return <Loader2 className="w-6 h-6 text-gray-400 animate-spin mx-auto mt-10" />

  return (
    <div className="max-w-3xl space-y-4">
      <section className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
        {staff.length === 0 ? (
          <p className="p-5 text-sm text-gray-500">Сотрудников пока нет — без оператора мойка не сможет принимать клиентов</p>
        ) : staff.map(s => (
          <div key={s.id} className={`flex flex-wrap items-center gap-3 p-4 border-b border-gray-100 last:border-0 ${s.is_active ? '' : 'bg-gray-50'}`}>
            <div className="flex-1 min-w-[160px]">
              <p className={`font-semibold ${s.is_active ? '' : 'text-gray-400 line-through'}`}>{s.name || 'Без имени'}</p>
              <p className="text-xs text-gray-500">{ROLE_LABEL[s.role]} · {s.phone}</p>
            </div>
            <button onClick={() => setShown(p => ({ ...p, [s.id]: !p[s.id] }))} className="flex items-center gap-1.5 h-9 px-3 rounded-lg bg-gray-100 text-sm font-mono tabular-nums">
              {shown[s.id] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />} PIN {shown[s.id] ? s.pin : '••••'}
            </button>
            <button onClick={() => newPin(s)} className="flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-200 text-sm hover:bg-gray-50">
              <KeyRound className="w-4 h-4" /> Новый PIN
            </button>
            <button onClick={() => toggle(s)} className="h-9 px-3 rounded-lg border border-gray-200 text-sm hover:bg-gray-50">
              {s.is_active ? 'Отключить' : 'Включить'}
            </button>
          </div>
        ))}
      </section>

      <section className="bg-white rounded-2xl border border-gray-200 p-5">
        <h3 className="font-bold">Добавить сотрудника</h3>
        <div className="grid sm:grid-cols-2 gap-4 mt-3">
          <Field label="Имя"><input value={name} onChange={e => setName(e.target.value)} placeholder="Асель Нурова" className={field} /></Field>
          <Field label="Телефон"><input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+7 701 000 0000" className={field} /></Field>
          <Field label="Роль">
            <select value={role} onChange={e => setRole(e.target.value as 'operator' | 'manager')} className={field}>
              <option value="operator">Оператор — ведёт очередь</option>
              <option value="manager">Менеджер — статистика и настройки</option>
            </select>
          </Field>
          <Field label="PIN для входа">
            <div className="flex gap-2">
              <input value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" className={`${field} font-mono tracking-widest`} />
              <button onClick={() => setPin(randomPin())} className="h-10 px-3 rounded-lg border border-gray-200 text-sm hover:bg-gray-50 shrink-0">Другой</button>
            </div>
          </Field>
        </div>
        {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
        <button onClick={add} disabled={busy} className="mt-4 h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50 flex items-center gap-2">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Добавить
        </button>
        <p className="text-xs text-gray-400 mt-3">Сообщите сотруднику его PIN — он входит на странице /login</p>
      </section>
    </div>
  )
}

// ───────────────────────────── Мелочи ─────────────────────────────

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

function Tile({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-4">
      <div className="flex items-center gap-2 text-gray-500 text-sm [&_svg]:w-4 [&_svg]:h-4">{icon} {label}</div>
      <p className="mt-2 text-2xl font-extrabold tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-gray-500">{hint}</p>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-gray-700">{label}</span>
      {children}
    </label>
  )
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900">
      <ArrowLeft className="w-4 h-4" /> Все мойки
    </button>
  )
}
