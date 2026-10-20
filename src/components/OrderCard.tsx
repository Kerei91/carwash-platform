'use client'

import { useEffect, useState } from 'react'
import { Order, Box } from '@/types'
import { getStatusLabel, getStatusColor, formatPrice, formatTime } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import { CAR_TYPES } from '@/lib/queue'

interface Props {
  order: Order
  boxes: Box[]
  onUpdate: () => void
  expectedMinutes?: number   // обычная длительность такого заказа (выученная)
}

const nextStatus: Record<Order['status'], Order['status'] | null> = {
  waiting: 'in_progress',
  in_progress: 'done',
  done: null,
  cancelled: null,
  no_show: null,
}

const nextStatusLabel: Record<Order['status'], string> = {
  waiting: '▶ Запустить',
  in_progress: '✓ Завершить',
  done: '',
  cancelled: '',
  no_show: '',
}

export default function OrderCard({ order, boxes, onUpdate, expectedMinutes }: Props) {
  const supabase = createClient()
  const next = nextStatus[order.status]

  // Моется вдвое дольше обычного — скорее всего, забыли нажать «Завершить».
  // Забытые кнопки портят обучение прогноза, поэтому напоминаем.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  const washingMin = order.status === 'in_progress' && order.started_at
    ? Math.round((now - new Date(order.started_at).getTime()) / 60000)
    : 0
  const tooLong = !!expectedMinutes && washingMin > Math.max(expectedMinutes * 2, expectedMinutes + 15)

  async function advance() {
    if (!next) return
    const updates: Record<string, unknown> = { status: next }
    if (next === 'in_progress') updates.started_at = new Date().toISOString()
    if (next === 'done') updates.completed_at = new Date().toISOString()
    await supabase.from('orders').update(updates).eq('id', order.id)
    onUpdate()
  }

  async function markArrived() {
    await supabase.from('orders').update({ arrived_at: new Date().toISOString() }).eq('id', order.id)
    onUpdate()
  }

  async function cancel() {
    await supabase.from('orders').update({ status: 'cancelled' }).eq('id', order.id)
    onUpdate()
  }

  async function assignBox(boxId: string) {
    await supabase.from('orders').update({ box_id: boxId }).eq('id', order.id)
    onUpdate()
  }

  return (
    <div className={`border border-gray-200 rounded-xl p-4 bg-white shadow-sm transition-all ${
      order.status === 'in_progress' ? 'ring-2 ring-blue-400' : ''
    }`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="font-bold text-lg text-gray-800">
              #{order.position ?? '—'}
            </span>
            <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${getStatusColor(order.status)}`}>
              {getStatusLabel(order.status)}
            </span>
            {order.source === 'online' && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 border border-purple-200">
                Онлайн
              </span>
            )}
            {order.status === 'waiting' && order.source === 'online' && (
              order.arrived_at
                ? <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700 border border-green-200">✓ На месте</span>
                : <span className="text-xs px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 border border-orange-200">В пути</span>
            )}
          </div>

          <p className="text-gray-700 font-medium truncate">
            {order.client_name || 'Без имени'}
          </p>

          {order.car_number && (
            <p className="text-sm text-gray-500 mt-0.5">
              🚗 {order.car_number}
              {order.car_type !== 'sedan' && (
                <span className="ml-2 text-xs text-gray-400">· {CAR_TYPES.find(t => t.key === order.car_type)?.label}</span>
              )}
            </p>
          )}

          {/* Что заказал клиент */}
          {(order.order_services?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {order.order_services!.map(os => (
                <span key={os.id} className="text-xs px-2 py-0.5 rounded-md bg-gray-100 text-gray-600">
                  {os.service?.name ?? 'Услуга'}
                </span>
              ))}
            </div>
          )}

          <p className="text-xs text-gray-400 mt-1">
            {formatTime(order.created_at)}
          </p>
        </div>

        <div className="text-right shrink-0">
          <p className="font-bold text-gray-800">{formatPrice(order.total_price)}</p>
        </div>
      </div>

      {tooLong && (
        <p className="mt-3 text-sm rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">
          Моется уже {washingMin} мин (обычно ~{Math.round(expectedMinutes!)}). Машина готова? Нажмите «Завершить»
        </p>
      )}

      {/* Назначить бокс */}
      {(order.status === 'waiting' || order.status === 'in_progress') && (
        <div className="mt-3">
          <select
            value={order.box_id ?? ''}
            onChange={e => assignBox(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-gray-50 text-gray-700"
          >
            <option value="">— Выбрать бокс —</option>
            {boxes.filter(b => b.is_active).map(b => (
              <option key={b.id} value={b.id}>
                {b.name ?? `Бокс ${b.number}`}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Кнопки действий */}
      {next && (
        <div className="flex gap-2 mt-3">
          <button
            onClick={advance}
            className="flex-1 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors"
          >
            {nextStatusLabel[order.status]}
          </button>
          {order.status === 'waiting' && order.source === 'online' && !order.arrived_at && (
            <button
              onClick={markArrived}
              className="px-3 py-2 rounded-lg bg-green-50 hover:bg-green-100 text-green-700 text-sm font-medium transition-colors"
              title="Клиент приехал"
            >
              На месте
            </button>
          )}
          {order.status === 'waiting' && (
            <button
              onClick={cancel}
              className="px-3 py-2 rounded-lg bg-gray-100 hover:bg-red-50 text-gray-500 hover:text-red-600 text-sm transition-colors"
              title="Отменить"
            >
              ✕
            </button>
          )}
        </div>
      )}
    </div>
  )
}
