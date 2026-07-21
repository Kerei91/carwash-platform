'use client'

import { useEffect, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Order, Box, Service } from '@/types'
import { calculateEta } from '@/lib/utils'
import OrderCard from '@/components/OrderCard'
import AddClientModal from '@/components/AddClientModal'

export default function OperatorPage() {
  const router = useRouter()
  const supabase = createClient()

  const [carWashId, setCarWashId] = useState<string | null>(null)
  const [staffName, setStaffName] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const [boxes, setBoxes] = useState<Box[]>([])
  const [services, setServices] = useState<Service[]>([])
  const [showModal, setShowModal] = useState(false)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<'active' | 'done'>('active')

  useEffect(() => {
    const id = localStorage.getItem('car_wash_id')
    const name = localStorage.getItem('staff_name')
    if (!id) {
      router.replace('/login')
      return
    }
    setCarWashId(id)
    setStaffName(name ?? 'Оператор')
  }, [router])

  const loadData = useCallback(async () => {
    if (!carWashId) return

    const [ordersRes, boxesRes, servicesRes] = await Promise.all([
      supabase
        .from('orders')
        .select('*, box:boxes(*), order_services(*, service:services(*))')
        .eq('car_wash_id', carWashId)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
      supabase.from('boxes').select('*').eq('car_wash_id', carWashId).eq('is_active', true),
      supabase.from('services').select('*').eq('car_wash_id', carWashId).eq('is_active', true),
    ])

    if (ordersRes.data) setOrders(ordersRes.data as Order[])
    if (boxesRes.data) setBoxes(boxesRes.data)
    if (servicesRes.data) setServices(servicesRes.data)
    setLoading(false)
  }, [carWashId, supabase])

  useEffect(() => {
    if (!carWashId) return
    loadData()

    // Реалтайм подписка на изменения очереди
    const channel = supabase
      .channel('orders-realtime')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'orders',
        filter: `car_wash_id=eq.${carWashId}`,
      }, () => loadData())
      .subscribe()

    return () => { supabase.removeChannel(channel) }
  }, [carWashId, loadData, supabase])

  function logout() {
    localStorage.clear()
    router.replace('/login')
  }

  const activeOrders = orders.filter(o => ['waiting', 'in_progress'].includes(o.status))
  const doneOrders = orders.filter(o => ['done', 'cancelled', 'no_show'].includes(o.status))
  const waitingCount = orders.filter(o => o.status === 'waiting').length
  const inProgressCount = orders.filter(o => o.status === 'in_progress').length

  const eta = carWashId ? calculateEta(
    waitingCount,
    inProgressCount,
    boxes.filter(b => b.is_active).length,
    20,
    1.2
  ) : null

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center text-gray-500">
          <div className="text-4xl mb-3">⏳</div>
          <p>Загрузка очереди...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Шапка */}
      <header className="bg-white border-b sticky top-0 z-10 shadow-sm">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-gray-800">🚗 Панель оператора</h1>
            <p className="text-xs text-gray-500">{staffName}</p>
          </div>
          <button
            onClick={logout}
            className="text-sm text-gray-400 hover:text-red-500 transition-colors"
          >
            Выйти
          </button>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-4 py-4">
        {/* Статистика */}
        <div className="grid grid-cols-3 gap-3 mb-4">
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 text-center">
            <p className="text-2xl font-bold text-yellow-700">{waitingCount}</p>
            <p className="text-xs text-yellow-600 mt-0.5">Ожидают</p>
          </div>
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-center">
            <p className="text-2xl font-bold text-blue-700">{inProgressCount}</p>
            <p className="text-xs text-blue-600 mt-0.5">Моются</p>
          </div>
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-center">
            <p className="text-lg font-bold text-gray-700">{eta?.label ?? '—'}</p>
            <p className="text-xs text-gray-500 mt-0.5">ETA</p>
          </div>
        </div>

        {/* Кнопка добавить */}
        <button
          onClick={() => setShowModal(true)}
          className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-base mb-4 transition-colors shadow-sm"
        >
          + Добавить клиента
        </button>

        {/* Табы */}
        <div className="flex border-b mb-4">
          <button
            onClick={() => setActiveTab('active')}
            className={`flex-1 py-2 text-sm font-medium transition-colors ${
              activeTab === 'active'
                ? 'border-b-2 border-blue-600 text-blue-600'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            Активные ({activeOrders.length})
          </button>
          <button
            onClick={() => setActiveTab('done')}
            className={`flex-1 py-2 text-sm font-medium transition-colors ${
              activeTab === 'done'
                ? 'border-b-2 border-blue-600 text-blue-600'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            Завершённые ({doneOrders.length})
          </button>
        </div>

        {/* Список заказов */}
        <div className="space-y-3">
          {activeTab === 'active' && (
            activeOrders.length === 0
              ? <p className="text-center text-gray-400 py-12">Очередь пуста</p>
              : activeOrders.map(order => (
                <OrderCard
                  key={order.id}
                  order={order}
                  boxes={boxes}
                  onUpdate={loadData}
                />
              ))
          )}
          {activeTab === 'done' && (
            doneOrders.length === 0
              ? <p className="text-center text-gray-400 py-12">Нет завершённых заказов</p>
              : doneOrders.map(order => (
                <OrderCard
                  key={order.id}
                  order={order}
                  boxes={boxes}
                  onUpdate={loadData}
                />
              ))
          )}
        </div>
      </div>

      {/* Модалка добавления */}
      {showModal && carWashId && (
        <AddClientModal
          carWashId={carWashId}
          services={services}
          onClose={() => setShowModal(false)}
          onAdded={loadData}
        />
      )}
    </div>
  )
}
