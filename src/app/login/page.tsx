'use client'

import { useState } from 'react'

const PINS: Record<string, { id: string; name: string; role: string; car_wash_id: string }> = {
  '1234': { id: 'staff-1', name: 'Асель Нурова', role: 'operator', car_wash_id: '11111111-1111-1111-1111-111111111111' },
  '5678': { id: 'staff-2', name: 'Берик Сейтов', role: 'manager', car_wash_id: '11111111-1111-1111-1111-111111111111' },
}

export default function LoginPage() {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')

  function handleLogin(currentPin: string) {
    const staff = PINS[currentPin]
    if (!staff) {
      setError('Неверный PIN-код')
      setPin('')
      return
    }
    localStorage.setItem('staff_id', staff.id)
    localStorage.setItem('staff_name', staff.name)
    localStorage.setItem('staff_role', staff.role)
    localStorage.setItem('car_wash_id', staff.car_wash_id)
    window.location.href = staff.role === 'manager' ? '/manager' : '/operator'
  }

  function pressDigit(digit: string) {
    if (pin.length >= 4) return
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
          <h1 className="text-2xl font-bold text-gray-800">АвтоЧистка</h1>
          <p className="text-gray-500 mt-1">Введите PIN-код</p>
        </div>

        <div className="flex justify-center gap-4 mb-6">
          {[0, 1, 2, 3].map(i => (
            <div
              key={i}
              className={`w-4 h-4 rounded-full border-2 transition-all ${
                i < pin.length ? 'bg-blue-600 border-blue-600' : 'bg-white border-gray-300'
              }`}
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

        {pin.length === 4 && (
          <button
            onClick={() => handleLogin(pin)}
            className="w-full mt-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold"
          >
            Войти →
          </button>
        )}
      </div>
    </div>
  )
}
