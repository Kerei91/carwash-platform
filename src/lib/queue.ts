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
  duration: number          // реальные минуты заказа (с учётом выученного — см. orderDuration)
  car_number?: string | null
  source?: string | null
  arrived_at?: string | null
  turn_at?: string | null
}

// ─── Самообучение ─────────────────────────────────────────────
// Статистику считает база (supabase/04_eta_learning.sql) по завершённым мойкам за 30 дней.
// Пока примеров мало — работаем по прайсу и настройкам, как раньше.

const MIN_SERVICE_SAMPLES = 5    // столько моек услуги нужно, чтобы верить её реальной длительности
const MIN_FACTOR_SAMPLES  = 5    // ... чтобы верить реальному запасу мойки
const MIN_ERROR_SAMPLES   = 10   // ... чтобы поправлять прогноз на его же ошибку

export type EtaCfg = {
  boxes: number
  k: number                              // запас для услуг без своей статистики (факт / прайс)
  defaultDuration: number                // реальные минуты заказа без выбранных услуг
  serviceRatio: Record<string, number>   // выученное «факт / прайс» по каждой услуге
  bias: number                           // поправка: на сколько прогноз обычно ошибается, мин
  errLo: number | null                   // разброс ошибки (20% и 80%) — для интервала «10–15 мин»
  errHi: number | null
  errAbs: number | null                  // средняя ошибка по модулю — для панели менеджера
  errSamples: number
  learned: { services: number; factor: boolean; defaultDuration: boolean; bias: boolean }
}

export const DEFAULT_ETA: EtaCfg = {
  boxes: 3, k: 1.2, defaultDuration: 24, serviceRatio: {}, bias: 0,
  errLo: null, errHi: null, errAbs: null, errSamples: 0,
  learned: { services: 0, factor: false, defaultDuration: false, bias: false },
}

type EtaConfigRow = { k_coefficient: number | string | null; default_duration_minutes: number | null } | null | undefined
export type WashStatsRow = {
  car_wash_id: string
  factor: number | null; factor_samples: number
  default_min: number | null; default_samples: number
  bias_min: number | null; err_lo: number | null; err_hi: number | null
  err_abs_avg: number | null; err_samples: number
} | null | undefined
export type ServiceStatsRow = { car_wash_id: string; service_id: string; ratio: number | null; samples: number }

// Собираем настройки прогноза: выученное, если примеров достаточно, иначе — прайс и настройки мойки
export function buildEtaCfg(boxes: number, conf: EtaConfigRow, wash: WashStatsRow, services: ServiceStatsRow[]): EtaCfg {
  const confK = Number(conf?.k_coefficient ?? DEFAULT_ETA.k)
  const factorOk = (wash?.factor_samples ?? 0) >= MIN_FACTOR_SAMPLES && wash?.factor != null
  const k = factorOk ? Number(wash!.factor) : confK
  const defaultOk = (wash?.default_samples ?? 0) >= MIN_SERVICE_SAMPLES && wash?.default_min != null
  const errSamples = Number(wash?.err_samples ?? 0)
  const biasOk = errSamples >= MIN_ERROR_SAMPLES && wash?.bias_min != null

  const serviceRatio: Record<string, number> = {}
  for (const s of services) {
    if (Number(s.samples) >= MIN_SERVICE_SAMPLES && s.ratio != null) serviceRatio[s.service_id] = Number(s.ratio)
  }

  return {
    boxes: boxes || DEFAULT_ETA.boxes,
    k,
    defaultDuration: defaultOk ? Number(wash!.default_min) : (conf?.default_duration_minutes ?? 20) * k,
    serviceRatio,
    bias: biasOk ? Number(wash!.bias_min) : 0,
    errLo: biasOk && wash?.err_lo != null ? Number(wash.err_lo) : null,
    errHi: biasOk && wash?.err_hi != null ? Number(wash.err_hi) : null,
    errAbs: wash?.err_abs_avg != null ? Number(wash.err_abs_avg) : null,
    errSamples,
    learned: { services: Object.keys(serviceRatio).length, factor: factorOk, defaultDuration: defaultOk, bias: biasOk },
  }
}

// Реальная длительность заказа: каждая услуга × её выученное «факт / прайс»
// (или общий запас мойки); без услуг — типичная длительность заказа
export function orderDuration(
  services: { service_id?: string | null; duration_minutes: number }[] | null | undefined,
  cfg: EtaCfg,
) {
  const list = (services ?? []).filter(s => s.duration_minutes > 0)
  if (!list.length) return cfg.defaultDuration
  return list.reduce((sum, s) => sum + s.duration_minutes * ((s.service_id && cfg.serviceRatio[s.service_id]) || cfg.k), 0)
}

export function sortQueue<T extends Pick<QueueOrder, 'position' | 'created_at'>>(orders: T[]) {
  return [...orders].sort((a, b) =>
    (a.position ?? Infinity) - (b.position ?? Infinity) || a.created_at.localeCompare(b.created_at))
}

// Моделируем боксы: кто моется — занимает бокс до конца своей услуги,
// ожидающие по очереди встают в бокс, который освободится раньше всех.
// В конце — поправка на обычную ошибку прогноза этой мойки.
export function simulateQueue(orders: QueueOrder[], cfg: EtaCfg, now = Date.now()) {
  const boxes = Array.from({ length: Math.max(1, cfg.boxes) }, () => 0)
  const nextFree = () => boxes.indexOf(Math.min(...boxes))

  for (const o of orders.filter(o => o.status === 'in_progress')) {
    const elapsed = o.started_at ? (now - new Date(o.started_at).getTime()) / 60000 : 0
    const remaining = Math.max(o.duration - elapsed, 5)  // затянулось — считаем, что осталось ~5 мин
    const i = nextFree()
    boxes[i] += remaining
  }

  const startIn: Record<string, number> = {}
  for (const o of sortQueue(orders.filter(o => o.status === 'waiting'))) {
    const i = nextFree()
    startIn[o.id] = Math.max(0, boxes[i] + cfg.bias)
    boxes[i] += o.duration
  }

  return { startIn, newcomer: Math.max(0, Math.min(...boxes) + cfg.bias) }
}

// Интервал «обычно 10–15 мин» — только когда накоплена статистика ошибок
export function waitRange(wait: number, cfg: EtaCfg): { lo: number; hi: number } | null {
  if (cfg.errLo == null || cfg.errHi == null) return null
  const lo = Math.max(0, Math.floor((wait + cfg.errLo - cfg.bias) / 5) * 5)
  const hi = Math.max(lo + 5, Math.ceil((wait + cfg.errHi - cfg.bias) / 5) * 5)
  return { lo, hi }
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
  if (message?.includes('NO_CAR_NUMBER')) return 'Введите номер машины'
  if (message?.includes('TOO_MANY')) return 'Слишком много записей за последние минуты — попробуйте чуть позже'
  return 'Не получилось записаться. Попробуйте ещё раз.'
}

// Что сохранить в заказ при записи — чтобы потом сравнить обещание с фактом
export function predictionFields(waitMinutes: number) {
  return {
    predicted_wait_min: Math.round(waitMinutes * 10) / 10,
    predicted_start_at: new Date(Date.now() + waitMinutes * 60000).toISOString(),
  }
}

// ─── Загрузка очереди одной мойки ─────────────────────────────

// Очередь для клиентов: представление queue_public (05_security.sql) — без телефонов и имён,
// номера чужих машин уже замаскированы базой.
export async function fetchWashQueue(supabase: SupabaseClient, carWashId: string) {
  const [ordersRes, boxesRes, cfgRes, washStatsRes, serviceStatsRes] = await Promise.all([
    supabase
      .from('queue_public')
      .select('*')
      .eq('car_wash_id', carWashId),
    supabase.from('boxes').select('id').eq('car_wash_id', carWashId).eq('is_active', true),
    supabase.from('eta_config').select('k_coefficient, default_duration_minutes').eq('car_wash_id', carWashId).maybeSingle(),
    supabase.from('eta_wash_stats').select('*').eq('car_wash_id', carWashId).maybeSingle(),   // нет до 04_eta_learning.sql — тогда null
    supabase.from('eta_service_stats').select('*').eq('car_wash_id', carWashId),
  ])

  const cfg = buildEtaCfg(
    boxesRes.data?.length ?? 0,
    cfgRes.data,
    washStatsRes.data as WashStatsRow,
    (serviceStatsRes.data ?? []) as ServiceStatsRow[],
  )

  const orders: QueueOrder[] = sortQueue((ordersRes.data ?? []).map(o => ({
    id: o.id,
    status: o.status,
    position: o.position,
    created_at: o.created_at,
    started_at: o.started_at,
    duration: orderDuration(o.order_services, cfg),
    car_number: o.car_number,
    source: o.source,
    arrived_at: o.arrived_at ?? o.created_at,   // до миграции поля нет — считаем «на месте»
    turn_at: o.turn_at ?? null,
  })))

  return { orders, cfg, ok: !ordersRes.error }
}

// ─── Действия клиента (через функции базы, 05_security.sql) ───
// Клиент не видит таблицу orders. При записи база выдаёт секретный clientToken —
// только с ним можно отменить запись, нажать «Я на месте» или узнать её статус.

export type JoinParams = {
  carWashId: string
  carNumber: string
  carType: CarType
  clientName: string
  clientPhone: string | null
  serviceIds: string[]
  pushToken?: string | null
  predictedWaitMin: number
}

export async function joinQueue(supabase: SupabaseClient, p: JoinParams) {
  const { data, error } = await supabase.rpc('join_queue', {
    p_car_wash_id: p.carWashId,
    p_car_number: p.carNumber,
    p_car_type: p.carType,
    p_client_name: p.clientName,
    p_client_phone: p.clientPhone,
    p_service_ids: p.serviceIds,
    p_push_token: p.pushToken ?? null,
    p_predicted_wait_min: Math.round(p.predictedWaitMin * 10) / 10,
  })
  const row = (data as { id: string; client_token: string }[] | null)?.[0]
  return { order: row ? { id: row.id, clientToken: row.client_token } : null, error }
}

export async function myOrderStatus(supabase: SupabaseClient, id: string, token: string) {
  const { data } = await supabase.rpc('my_order_status', { p_id: id, p_token: token })
  return (data as string | null) ?? null
}

export async function cancelMyOrder(supabase: SupabaseClient, id: string, token: string) {
  return supabase.rpc('cancel_my_order', { p_id: id, p_token: token })
}

export async function checkinMyOrder(supabase: SupabaseClient, id: string, token: string) {
  return supabase.rpc('checkin_my_order', { p_id: id, p_token: token })
}

// Живое обновление для клиентов: база отмечает в queue_signals, что очередь мойки изменилась.
// carWashId не задан — слушаем все мойки (список на главной).
export function subscribeQueue(supabase: SupabaseClient, name: string, carWashId: string | null, onChange: () => void) {
  return supabase
    .channel(name)
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'queue_signals', ...(carWashId ? { filter: `car_wash_id=eq.${carWashId}` } : {}) },
      () => onChange())
    .subscribe()
}

// ─── Запись в очередь сотрудником (панель оператора) ──────────

// Поля, которые появляются только после SQL-скриптов 03/04. Если скрипт ещё не выполнен,
// запись не должна ломаться — повторяем без этих полей.
const OPTIONAL_ORDER_FIELDS = ['push_token', 'predicted_wait_min', 'predicted_start_at']

export async function insertOrder(supabase: SupabaseClient, row: Record<string, unknown>) {
  const first = await supabase.from('orders').insert(row).select().single()
  const msg = first.error?.message ?? ''
  if (!first.error || !OPTIONAL_ORDER_FIELDS.some(f => msg.includes(f))) return first
  const trimmed = Object.fromEntries(Object.entries(row).filter(([k]) => !OPTIONAL_ORDER_FIELDS.includes(k)))
  return supabase.from('orders').insert(trimmed).select().single()
}
