// Разовый скрипт после 05_security.sql: создаёт вход (Supabase Auth) всем сотрудникам,
// у которых его ещё нет, и печатает их новые PIN-коды. Повторный запуск безопасен.
//
//   cd C:\Projects\carwash\web
//   node --env-file=.env.local scripts/create-staff-logins.mjs
//
// Нужен SUPABASE_SERVICE_ROLE_KEY в .env.local.
import { createClient } from '@supabase/supabase-js'
import { randomInt } from 'node:crypto'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Нет NEXT_PUBLIC_SUPABASE_URL или SUPABASE_SERVICE_ROLE_KEY в .env.local')
  process.exit(1)
}

// Та же логика, что в src/lib/staffAuth.ts
const phoneDigits = (phone) => {
  let d = phone.replace(/\D/g, '')
  if (d.length === 11 && d.startsWith('8')) d = '7' + d.slice(1)
  if (d.length === 10) d = '7' + d
  return d
}
const staffEmail = (phone) => `${phoneDigits(phone)}@staff.washqueue.app`
const newPin = () => Array.from({ length: 6 }, () => randomInt(10)).join('')

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

const { data: staff, error } = await db.from('staff').select('id, name, phone, role, user_id, is_active').order('role')
if (error) {
  console.error('Не удалось прочитать сотрудников:', error.message)
  console.error('Выполнен ли 05_security.sql (колонка user_id)?')
  process.exit(1)
}

for (const s of staff) {
  if (s.user_id) { console.log(`- ${s.name} (${s.role}): вход уже есть`); continue }
  const pin = newPin()
  const { data, error: e } = await db.auth.admin.createUser({ email: staffEmail(s.phone), password: pin, email_confirm: true })
  if (e) { console.log(`✗ ${s.name}: ${e.message}`); continue }
  await db.from('staff').update({ user_id: data.user.id, phone: '+' + phoneDigits(s.phone) }).eq('id', s.id)
  console.log(`✓ ${s.name} (${s.role}${s.is_active ? '' : ', отключён'}): телефон +${phoneDigits(s.phone)}, PIN ${pin}`)
}
