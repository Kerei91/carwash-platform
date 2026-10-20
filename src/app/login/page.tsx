'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'

// Куда вести сотрудника после входа
const HOME: Record<string, string> = { operator: '/operator', manager: '/manager', admin: '/admin' }

// ВРЕМЕННО: PIN проверяется по таблице staff прямо из браузера.
// Это небезопасно (часть 2 плана — настоящий вход), но уже позволяет
// заводить сотрудников новых моек из админки, а не вписывать PIN в код.
export default function LoginPage() {
  const supabase = createClient()
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  async function handleLogin(currentPin: string) {
    setChecking(true)
    const { data: staff, error: dbError } = await supabase
      .from('staff')
      .select('id, name, role, car_wash_id')
      .eq('pin', currentPin)
      .eq('is_active', true)
      .limit(1)
      .maybeSingle()
    setChecking(false)

    if (dbError || !staff) {
      setError(dbError ? 'Нет связи с сервером' : 'Неверный PIN-код')
      setPin('')
      return
    }
    localStorage.setItem('staff_id', staff.id)
    localStorage.setItem('staff_name', staff.name ?? '')
    localStorage.setItem('staff_role', staff.role)
    if (staff.car_wash_id) localStorage.setItem('car_wash_id', staff.car_wash_id)
    else localStorage.removeItem('car_wash_id')
    window.location.assign(HOME[staff.role] ?? '/operator')
  }

  function pressDigit(digit: string) {
    if (pin.length >= 4 || checking) return
    const next = pin + digit
    setPin(next)
    setError('')
    if (next.length === 4) {
      handleLogin(next)
    }
  }

  function pressDelete() {
    setPin(prev => prev.slice(0, -1))
    setError('')
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-600 to-blue-800 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="text-4xl mb-3">🚗</div>
          <h1 className="text-2xl font-bold text-gray-800">WashQueue</h1>
          <p className="text-gray-500 mt-1">Вход для сотрудников — введите PIN-код</p>
        </div>

        <div className="flex justify-center gap-4 mb-6">
          {[0, 1, 2, 3].map(i => (
            <div
              key={i}
              className={`w-4 h-4 rounded-full border-2 transition-all ${
                i < pin.length ? 'bg-blue-600 border-blue-600' : 'bg-white border-gray-300'
              } ${checking ? 'animate-pulse' : ''}`}
            />
          ))}
        </div>

        {error && (
          <p className="text-red-500 text-center text-sm mb-4">{error}</p>
        )}

        <div className="grid grid-cols-3 gap-3">
          {['1','2','3','4','5','6','7','8','9'].map(d => (
            <button
              key={d}
              onClick={() => pressDigit(d)}
              className="h-14 rounded-xl bg-gray-100 hover:bg-blue-50 active:bg-blue-100 text-xl font-semibold text-gray-800 transition-colors"
            >
              {d}
            </button>
          ))}
          <div />
          <button
            onClick={() => pressDigit('0')}
            className="h-14 rounded-xl bg-gray-100 hover:bg-blue-50 active:bg-blue-100 text-xl font-semibold text-gray-800 transition-colors"
          >
            0
          </button>
          <button
            onClick={pressDelete}
            className="h-14 rounded-xl bg-gray-100 hover:bg-red-50 active:bg-red-100 text-xl text-gray-500 transition-colors"
          >
            ⌫
          </button>
        </div>
      </div>
    </div>
  )
}
