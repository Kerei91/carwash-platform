'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Service } from '@/types'
import { CAR_TYPES, priceFor, durationFor, joinErrorText, predictionFields, insertOrder, type CarType, type WashSettings } from '@/lib/queue'

interface Props {
  carWashId: string
  services: Service[]
  settings: WashSettings
  predictedWait: number
  onClose: () => void
  onAdded: () => void
}

export default function AddClientModal({ carWashId, services, settings, predictedWait, onClose, onAdded }: Props) {
  const supabase = createClient()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [carNumber, setCarNumber] = useState('')
  const [selectedServices, setSelectedServices] = useState<Set<string>>(new Set())
  const [carType, setCarType] = useState<CarType>('sedan')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Цены и время с учётом типа кузова
  const priced = services.map(s => ({
    ...s,
    price: priceFor(s.price, carType, settings),
    duration_minutes: durationFor(s.duration_minutes, carType, settings),
  }))

  function toggleService(id: string) {
    setSelectedServices(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const totalPrice = priced
    .filter(s => selectedServices.has(s.id))
    .reduce((sum, s) => sum + s.price, 0)

  async function handleAdd() {
    setLoading(true)
    setError('')

    // Место в очереди назначает база (в конец); здесь — запасной вариант на случай,
    // если 02_queue_logic.sql ещё не выполнен. Раньше бралось «количество + 1»,
    // и новый клиент мог встать перед теми, кто уже ждёт.
    const { data: posData } = await supabase
      .from('orders')
      .select('position')
      .eq('car_wash_id', carWashId)
      .in('status', ['waiting', 'in_progress'])
      .order('position', { ascending: false })
      .limit(1)

    const position = (posData?.[0]?.position ?? 0) + 1

    const { data: order, error } = await insertOrder(supabase, {
        car_wash_id: carWashId,
        client_name: name || null,
        client_phone: phone || null,
        car_number: carNumber || null,
        car_type: carType,
        source: 'offline',
        status: 'waiting',
        position,
        total_price: totalPrice,
        ...predictionFields(predictedWait),
      })

    if (error || !order) {
      setLoading(false)
      setError(joinErrorText(error?.message))
      return
    }

    if (selectedServices.size > 0) {
      const svcRows = priced
        .filter(s => selectedServices.has(s.id))
        .map(s => ({
          order_id: order.id,
          service_id: s.id,
          price: s.price,
          duration_minutes: s.duration_minutes,
        }))
      await supabase.from('order_services').insert(svcRows)
    }

    setLoading(false)
    onAdded()
    onClose()
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-4 border-b border-gray-200">
          <h2 className="text-lg font-bold text-gray-800">Добавить клиента</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 text-2xl leading-none"
          >
            ×
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Имя</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Иванов Иван"
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Телефон</label>
            <input
              type="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              placeholder="+7 701 000 0000"
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Номер авто</label>
            <input
              type="text"
              value={carNumber}
              onChange={e => setCarNumber(e.target.value.toUpperCase())}
              placeholder="777 AZ 01"
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400 uppercase"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Тип кузова</label>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-gray-100">
              {CAR_TYPES.map(t => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setCarType(t.key)}
                  className={`py-1.5 rounded-md text-sm font-medium transition-colors ${
                    carType === t.key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
                  }`}
                >
                  {t.short}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Услуги</label>
            <div className="space-y-2">
              {priced.filter(s => s.is_active).map(s => (
                <label
                  key={s.id}
                  className={`flex items-center justify-between p-3 border rounded-lg cursor-pointer transition-colors ${
                    selectedServices.has(s.id)
                      ? 'bg-blue-50 border-blue-300'
                      : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={selectedServices.has(s.id)}
                      onChange={() => toggleService(s.id)}
                      className="accent-blue-600"
                    />
                    <div>
                      <p className="text-sm font-medium text-gray-800">{s.name}</p>
                      <p className="text-xs text-gray-500">{s.duration_minutes} мин</p>
                    </div>
                  </div>
                  <span className="text-sm font-bold text-gray-700">
                    {new Intl.NumberFormat('ru-KZ').format(s.price)} ₸
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-gray-200 bg-gray-50 rounded-b-2xl">
          <div className="flex items-center justify-between mb-3">
            <span className="text-gray-600">Итого:</span>
            <span className="text-xl font-bold text-gray-800">
              {new Intl.NumberFormat('ru-KZ').format(totalPrice)} ₸
            </span>
          </div>
          {error && <p className="text-sm text-red-600 mb-2">{error}</p>}
          <button
            onClick={handleAdd}
            disabled={loading}
            className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold transition-colors disabled:opacity-50"
          >
            {loading ? 'Добавляем...' : '+ Добавить в очередь'}
          </button>
        </div>
      </div>
    </div>
  )
}
