import { EtaResult, Order } from '@/types'

// ETA = ((Q + A) / B) × T × K
// Q - ожидающие, A - активные, B - боксы, T - среднее время, K - коэффициент
export function calculateEta(
  waitingCount: number,
  activeCount: number,
  availableBoxes: number,
  avgDurationMinutes: number,
  kCoefficient: number = 1.2
): EtaResult {
  if (availableBoxes === 0) {
    return { minutes_min: 0, minutes_max: 0, label: 'Нет свободных боксов' }
  }

  const base = ((waitingCount + activeCount) / availableBoxes) * avgDurationMinutes * kCoefficient
  const minutes = Math.ceil(base)
  const minutes_min = Math.max(0, minutes - 5)
  const minutes_max = minutes + 5

  if (minutes_min === 0 && minutes_max <= 5) {
    return { minutes_min: 0, minutes_max: 5, label: 'до 5 минут' }
  }

  return {
    minutes_min,
    minutes_max,
    label: `${minutes_min}–${minutes_max} мин`,
  }
}

// Одна цифра для крупного показа («~15 мин») — середина диапазона calculateEta
export function etaMinutes(eta: EtaResult): number {
  return Math.max(5, eta.minutes_max - 5)
}

export function getStatusLabel(status: Order['status']): string {
  const labels: Record<Order['status'], string> = {
    waiting: 'Ожидает',
    in_progress: 'Моется',
    done: 'Готово',
    cancelled: 'Отменён',
    no_show: 'Не приехал',
  }
  return labels[status]
}

export function getStatusColor(status: Order['status']): string {
  const colors: Record<Order['status'], string> = {
    waiting: 'bg-yellow-100 text-yellow-800 border-yellow-200',
    in_progress: 'bg-blue-100 text-blue-800 border-blue-200',
    done: 'bg-green-100 text-green-800 border-green-200',
    cancelled: 'bg-gray-100 text-gray-500 border-gray-200',
    no_show: 'bg-red-100 text-red-700 border-red-200',
  }
  return colors[status]
}

export function formatPrice(tenge: number): string {
  return new Intl.NumberFormat('ru-KZ').format(tenge) + ' ₸'
}

export function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
}
