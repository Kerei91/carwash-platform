// Логика очереди: время ожидания, часы работы, тип кузова.
// Используется и списком моек, и страницей мойки, и плашкой «Вы в очереди».

import type { SupabaseClient } from '@supabase/supabase-js'

// ─── Тип кузова ───────────────────────────────────────────────

export type CarType = 'sedan' | 'crossover' | 'suv'

export const CAR_TYPES: { key: CarType; label: string; short: string }[] = [
  { key: 'sedan',     label: 'Седан',           short: 'Седан' },
  { key: 'crossover', label: 'Кроссовер',       short: 'Кроссовер' },
  { key: 'suv',       label: 'Джип / минивэн',  short: 'Джип' },
]

export type WashSettings = {
  open_time: string        // '08:00:00'
  close_time: string       // '22:00:00'
  crossover_pct: number
  suv_pct: number
  checkin_minutes: number
}

export const DEFAULT_SETTINGS: WashSettings = {
  open_time: '08:00:00', close_time: '22:00:00', crossover_pct: 20, suv_pct: 40, checkin_minutes: 15,
}

// Если миграция 02_queue_logic.sql ещё не выполнена — подставляем значения по умолчанию
export function settingsOf(row: Partial<WashSettings> | null | undefined): WashSettings {
  return {
    open_time:       row?.open_time       ?? DEFAULT_SETTINGS.open_time,
    close_time:      row?.close_time      ?? DEFAULT_SETTINGS.close_time,
    crossover_pct:   row?.crossover_pct   ?? DEFAULT_SETTINGS.crossover_pct,
    suv_pct:         row?.suv_pct         ?? DEFAULT_SETTINGS.suv_pct,
    checkin_minutes: row?.checkin_minutes ?? DEFAULT_SETTINGS.checkin_minutes,
  }
}

function carFactor(type: CarType, s: WashSettings) {
  if (type === 'crossover') return 1 + s.crossover_pct / 100
  if (type === 'suv') return 1 + s.suv_pct / 100
  return 1
}

// Цена с наценкой за кузов, округлённая до 100 ₸
export function priceFor(price: number, type: CarType, s: WashSettings) {
  const f = carFactor(type, s)
  return f === 1 ? price : Math.round((price * f) / 100) * 100
}

// Время услуги для большой машины дольше — округляем до 5 минут
export function durationFor(min: number, type: CarType, s: WashSettings) {
  const f = carFactor(type, s)
  return f === 1 ? min : Math.ceil((min * f) / 5) * 5
}

// ─── Часы работы (время Астаны, UTC+5) ────────────────────────

function toMinutes(t: string) {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + (m || 0)
}

function formatClock(t: string) {
  const [h, m] = t.split(':')
  return `${Number(h)}:${m}`
}

export function astanaMinutesNow(date = new Date()) {
  return (date.getUTCHours() * 60 + date.getUTCMinutes() + 5 * 60) % 1440
}

export type OpenState = { open: boolean; allDay: boolean; text: string }

export function openState(s: WashSettings, nowMin = astanaMinutesNow()): OpenState {
  const o = toMinutes(s.open_time), c = toMinutes(s.close_time)
  if (o === c) return { open: true, allDay: true, text: 'Круглосуточно' }
  const open = o < c ? nowMin >= o && nowMin < c : nowMin >= o || nowMin < c
  return open
    ? { open, allDay: false, text: `до ${formatClock(s.close_time)}` }
    : { open, allDay: false, text: `откроется в ${formatClock(s.open_time)}` }
}

export function hoursText(s: WashSettings) {
  return toMinutes(s.open_time) === toMinutes(s.close_time)
    ? 'Круглосуточно'
    : `${formatClock(s.open_time)} – ${formatClock(s.close_time)}`
}

// ─── Расчёт очереди ───────────────────────────────────────────

export type QueueOrder = {
  id: string
  status: 'waiting' | 'in_progress'
  position: number | null
  created_at: string
  started_at: string | null
  duration: number          // минуты по выбранным услугам (или по умолчанию)
  car_number?: string | null
  source?: string | null
  arrived_at?: string | null
  turn_at?: string | null
}

export type EtaCfg = { boxes: number; k: number; defaultDuration: number }

export const DEFAULT_ETA: EtaCfg = { boxes: 3, k: 1.2, defaultDuration: 20 }

// Длительность заказа = сумма его услуг; если услуги не выбраны — значение по умолчанию
export function orderDuration(services: { duration_minutes: number }[] | null | undefined, defaultDuration: number) {
  const sum = (services ?? []).reduce((s, x) => s + (x.duration_minutes || 0), 0)
  return sum > 0 ? sum : defaultDuration
}

export function sortQueue<T extends Pick<QueueOrder, 'position' | 'created_at'>>(orders: T[]) {
  return [...orders].sort((a, b) =>
    (a.position ?? Infinity) - (b.position ?? Infinity) || a.created_at.localeCompare(b.created_at))
}

// Моделируем боксы: кто моется — занимает бокс до конца своей услуги,
// ожидающие по очереди встают в бокс, который освободится раньше всех.
export function simulateQueue(orders: QueueOrder[], cfg: EtaCfg, now = Date.now()) {
  const boxes = Array.from({ length: Math.max(1, cfg.boxes) }, () => 0)
  const nextFree = () => boxes.indexOf(Math.min(...boxes))

  for (const o of orders.filter(o => o.status === 'in_progress')) {
    const elapsed = o.started_at ? (now - new Date(o.started_at).getTime()) / 60000 : 0
    const remaining = Math.max(o.duration * cfg.k - elapsed, 5)  // затянулось — считаем, что осталось ~5 мин
    const i = nextFree()
    boxes[i] += remaining
  }

  const startIn: Record<string, number> = {}
  for (const o of sortQueue(orders.filter(o => o.status === 'waiting'))) {
    const i = nextFree()
    startIn[o.id] = boxes[i]
    boxes[i] += o.duration * cfg.k
  }

  return { startIn, newcomer: Math.min(...boxes) }
}

// Число для показа: округляем вверх до 5 минут, минимум 5
export function displayMinutes(m: number) {
  return Math.max(5, Math.ceil(m / 5) * 5)
}

export type Load = 'free' | 'medium' | 'busy'

export function loadLevel(waitMinutes: number): Load {
  if (waitMinutes <= 15) return 'free'
  if (waitMinutes <= 40) return 'medium'
  return 'busy'
}

// Понятный текст для ошибок из базы
export function joinErrorText(message: string | undefined) {
  if (message?.includes('WASH_CLOSED')) return 'Мойка сейчас закрыта — онлайн-запись недоступна'
  if (message?.includes('DUPLICATE_CAR')) return 'Эта машина уже стоит в очереди на этой мойке'
  return 'Не получилось записаться. Попробуйте ещё раз.'
}

// ─── Загрузка очереди одной мойки ─────────────────────────────

export async function fetchWashQueue(supabase: SupabaseClient, carWashId: string) {
  const [ordersRes, boxesRes, cfgRes] = await Promise.all([
    supabase
      .from('orders')
      .select('*, order_services(duration_minutes)')
      .eq('car_wash_id', carWashId)
      .in('status', ['waiting', 'in_progress']),
    supabase.from('boxes').select('id').eq('car_wash_id', carWashId).eq('is_active', true),
    supabase.from('eta_config').select('k_coefficient, default_duration_minutes').eq('car_wash_id', carWashId).maybeSingle(),
  ])

  const cfg: EtaCfg = {
    boxes:           boxesRes.data?.length || DEFAULT_ETA.boxes,
    k:               Number(cfgRes.data?.k_coefficient ?? DEFAULT_ETA.k),
    defaultDuration: cfgRes.data?.default_duration_minutes ?? DEFAULT_ETA.defaultDuration,
  }

  const orders: QueueOrder[] = sortQueue((ordersRes.data ?? []).map(o => ({
    id: o.id,
    status: o.status,
    position: o.position,
    created_at: o.created_at,
    started_at: o.started_at,
    duration: orderDuration(o.order_services, cfg.defaultDuration),
    car_number: o.car_number,
    source: o.source,
    arrived_at: o.arrived_at ?? o.created_at,   // до миграции поля нет — считаем «на месте»
    turn_at: o.turn_at ?? null,
  })))

  return { orders, cfg, ok: !ordersRes.error }
}
