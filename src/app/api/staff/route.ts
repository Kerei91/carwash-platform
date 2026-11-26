// Создание сотрудников и выдача PIN — только на сервере.
// Нужен секретный ключ SUPABASE_SERVICE_ROLE_KEY (Supabase → Project Settings → API keys).
// Он есть только в .env.local / настройках Vercel и никогда не попадает в браузер.
import { createClient } from '@supabase/supabase-js'
import { randomInt } from 'crypto'
import { phoneDigits, staffEmail, PIN_LENGTH } from '@/lib/staffAuth'

function adminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) return null
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

function newPin() {
  return Array.from({ length: PIN_LENGTH }, () => randomInt(10)).join('')
}

const fail = (error: string, status = 400) => Response.json({ error }, { status })

export async function POST(request: Request) {
  const db = adminClient()
  if (!db) return fail('На сервере не настроен SUPABASE_SERVICE_ROLE_KEY', 500)

  // Кто спрашивает: только активный админ платформы
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  const { data: { user } } = await db.auth.getUser(token)
  if (!user) return fail('Войдите заново', 401)
  const { data: me } = await db.from('staff').select('role, is_active').eq('user_id', user.id).maybeSingle()
  if (!me?.is_active || me.role !== 'admin') return fail('Нет прав', 403)

  const body = await request.json().catch(() => ({}))

  if (body.action === 'create') {
    const role = body.role === 'manager' ? 'manager' : 'operator'
    const name = String(body.name ?? '').trim().slice(0, 80)
    const digits = phoneDigits(String(body.phone ?? ''))
    if (!name) return fail('Укажите имя')
    if (digits.length !== 11) return fail('Телефон в формате +7 701 123 45 67')
    if (!body.carWashId) return fail('Не указана мойка')

    const { data: exists } = await db.from('staff').select('id').eq('phone', '+' + digits).maybeSingle()
    if (exists) return fail('Сотрудник с таким телефоном уже есть')

    const pin = newPin()
    const { data: created, error: authError } = await db.auth.admin.createUser({
      email: staffEmail(digits), password: pin, email_confirm: true,
    })
    if (authError || !created.user) {
      return fail(authError?.message.includes('already') ? 'Этот телефон уже зарегистрирован' : 'Не удалось создать вход')
    }

    const { error: insertError } = await db.from('staff').insert({
      car_wash_id: body.carWashId, name, phone: '+' + digits, role, is_active: true, user_id: created.user.id,
    })
    if (insertError) {
      await db.auth.admin.deleteUser(created.user.id)   // не оставляем вход без сотрудника
      return fail('Не удалось добавить сотрудника')
    }
    return Response.json({ pin })
  }

  if (body.action === 'reset_pin') {
    const { data: s } = await db.from('staff').select('user_id').eq('id', body.staffId).maybeSingle()
    if (!s?.user_id) return fail('У сотрудника нет входа — пересоздайте его')
    const pin = newPin()
    const { error } = await db.auth.admin.updateUserById(s.user_id, { password: pin })
    if (error) return fail('Не удалось сменить PIN')
    return Response.json({ pin })
  }

  return fail('Неизвестное действие')
}
