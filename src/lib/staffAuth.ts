// Вход сотрудников: Supabase Auth, логин — телефон, пароль — PIN из 6 цифр.
// Аккаунты создаёт только сервер (/api/staff и scripts/create-staff-logins.mjs).
// Права проверяет база (RLS в 05_security.sql); проверки здесь — только чтобы
// не показывать человеку страницу, на которую у него нет прав.

import { createClient } from '@/lib/supabase/client'
import type { StaffRole } from '@/types'

export const PIN_LENGTH = 6

// Куда вести сотрудника после входа
export const STAFF_HOME: Record<StaffRole, string> = { operator: '/operator', manager: '/manager', admin: '/admin' }

// +7 701 123 45 67, 87011234567, 7011234567 → 77011234567
export function phoneDigits(phone: string) {
  let d = phone.replace(/\D/g, '')
  if (d.length === 11 && d.startsWith('8')) d = '7' + d.slice(1)
  if (d.length === 10) d = '7' + d
  return d
}

// Supabase Auth нужен e-mail — делаем служебный из телефона. Писем на него не шлём.
export function staffEmail(phone: string) {
  return `${phoneDigits(phone)}@staff.washqueue.app`
}

export type StaffSession = { id: string; name: string; role: StaffRole; carWashId: string | null }

// Кто вошёл. null — не вошёл, выключен или не сотрудник.
export async function currentStaff(): Promise<StaffSession | null> {
  const supabase = createClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return null
  const { data } = await supabase
    .from('staff')
    .select('id, name, role, car_wash_id, is_active')
    .eq('user_id', session.user.id)
    .maybeSingle()
  if (!data || !data.is_active) return null
  return { id: data.id, name: data.name ?? '', role: data.role, carWashId: data.car_wash_id }
}

// Для страниц панели: пускает только нужные роли, остальных — на вход.
// Админ может открыть панель любой мойки (carWashId берётся из ?wash=…).
export async function requireStaff(roles: StaffRole[]): Promise<StaffSession | null> {
  const me = await currentStaff()
  if (!me || !roles.includes(me.role)) {
    window.location.replace('/login')
    return null
  }
  if (me.role === 'admin') {
    const wash = new URLSearchParams(window.location.search).get('wash')
    if (wash) me.carWashId = wash
  }
  return me
}

export async function signOutStaff() {
  await createClient().auth.signOut()
  window.location.replace('/login')
}
