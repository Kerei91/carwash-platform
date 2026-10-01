export type OrderStatus = 'waiting' | 'in_progress' | 'done' | 'cancelled' | 'no_show'
export type OrderSource = 'online' | 'offline'
export type StaffRole = 'operator' | 'manager' | 'admin'

export interface CarWash {
  id: string
  name: string
  address: string | null
  phone: string | null
  is_active: boolean
  created_at: string
}

export interface Box {
  id: string
  car_wash_id: string
  number: number
  name: string | null
  is_active: boolean
}

export interface Service {
  id: string
  car_wash_id: string
  name: string
  duration_minutes: number
  price: number
  is_active: boolean
}

export interface Staff {
  id: string
  car_wash_id: string
  phone: string
  name: string | null
  role: StaffRole
  is_active: boolean
  created_at: string
}

export interface Order {
  id: string
  car_wash_id: string
  box_id: string | null
  client_phone: string | null
  client_name: string | null
  car_number: string | null
  car_type: string
  status: OrderStatus
  source: OrderSource
  position: number | null
  total_price: number
  notes: string | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  arrived_at?: string | null   // клиент на месте (онлайн — по кнопке «Я на месте»)
  turn_at?: string | null      // когда подошла очередь
  box?: Box
  order_services?: OrderService[]
}

export interface OrderService {
  id: string
  order_id: string
  service_id: string
  price: number
  duration_minutes: number
  service?: Service
}

export interface EtaConfig {
  id: string
  car_wash_id: string
  k_coefficient: number
  default_duration_minutes: number
}

export interface EtaResult {
  minutes_min: number
  minutes_max: number
  label: string
}
