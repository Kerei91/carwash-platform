'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { currentStaff, phoneDigits, staffEmail, PIN_LENGTH, STAFF_HOME } from '@/lib/staffAuth'

// Вход сотрудника: телефон (запоминается на этом устройстве) + PIN из 6 цифр.
// PIN проверяет Supabase Auth, права — база (05_security.sql).
const PHONE_KEY = 'washqueue:staff_phone'

function formatPhone(d: string) {
  // 77011234567 → +7 701 123 45 67
  if (d.length !== 11) return '+' + d
  return `+${d[0]} ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7, 9)} ${d.slice(9)}`
}

export default function LoginPage() {
  const supabase = createClient()
  const [phone, setPhone] = useState<string | null>(null)   // null — ещё не введён
  const [phoneInput, setPhoneInput] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  // Уже вошёл — сразу в свою панель; иначе подставляем запомненный телефон
  useEffect(() => {
    currentStaff().then(me => {
      if (me) { window.location.replace(STAFF_HOME[me.role]); return }
      try {
        const saved = localStorage.getItem(PHONE_KEY)
        if (saved) setPhone(saved)
      } catch {}
    })
  }, [])

  function submitPhone(e: React.FormEvent) {
    e.preventDefault()
    const d = phoneDigits(phoneInput)
    if (d.length !== 11) { setError('Введите номер полностью, например +7 701 123 45 67'); return }
    setError('')
    setPhone(d)
  }

  function changePhone() {
    try { localStorage.removeItem(PHONE_KEY) } catch {}
    setPhone(null); setPin(''); setError('')
  }

  async function handleLogin(currentPin: string) {
    if (!phone) return
    setChecking(true)
    const { error: authError } = await supabase.auth.signInWithPassword({ email: staffEmail(phone), password: currentPin })
    if (authError) {
      setChecking(false)
      setPin('')
      setError(authError.message.includes('Invalid login') ? 'Неверный телефон или PIN-код' : 'Нет связи с сервером')
      return
    }
    const me = await currentStaff()
    if (!me) {
      await supabase.auth.signOut()
      setChecking(false); setPin('')
      setError('Доступ отключён — обратитесь к администратору')
      return
    }
    try { localStorage.setItem(PHONE_KEY, phone) } catch {}
    window.location.assign(STAFF_HOME[me.role])
  }

  function pressDigit(digit: string) {
    if (pin.length >= PIN_LENGTH || checking) return
    const next = pin + digit
    setPin(next)
    setError('')
    if (next.length === PIN_LENGTH) handleLogin(next)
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
          <p className="text-gray-500 mt-1">
            {phone ? 'Введите PIN-код' : 'Вход для сотрудников'}
          </p>
        </div>

        {!phone ? (
          <form onSubmit={submitPhone} className="space-y-4">
            <label className="block">
              <span className="text-sm text-gray-600">Номер телефона</span>
              <input
                value={phoneInput}
                onChange={e => { setPhoneInput(e.target.value); setError('') }}
                inputMode="tel"
                autoComplete="tel"
                placeholder="+7 701 123 45 67"
                autoFocus
                className="mt-1 w-full h-12 px-4 rounded-xl border border-gray-200 text-lg text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
            {error && <p className="text-red-500 text-center text-sm">{error}</p>}
            <button type="submit" className="w-full h-12 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold">
              Далее
            </button>
          </form>
        ) : (
          <>
            <p className="text-center text-sm text-gray-500 -mt-4 mb-5">
              {formatPhone(phone)} ·{' '}
              <button onClick={changePhone} className="text-blue-600 hover:underline">сменить</button>
            </p>

            <div className="flex justify-center gap-3 mb-6">
              {Array.from({ length: PIN_LENGTH }, (_, i) => (
                <div
                  key={i}
                  className={`w-4 h-4 rounded-full border-2 transition-all ${
                    i < pin.length ? 'bg-blue-600 border-blue-600' : 'bg-white border-gray-300'
                  } ${checking ? 'animate-pulse' : ''}`}
                />
              ))}
            </div>

            {error && <p className="text-red-500 text-center text-sm mb-4">{error}</p>}

            <div className="grid grid-cols-3 gap-3">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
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
          </>
        )}
      </div>
    </div>
  )
}
