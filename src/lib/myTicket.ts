// «Моя запись в очереди» — хранится в браузере клиента,
// чтобы статус не пропадал после закрытия или обновления страницы

export type MyTicket = {
  orderId: string
  clientToken: string   // секрет записи: без него база не даст отменить или подтвердить
  carNumber: string
  carWashId: string
  carWashName: string
}

const KEY = 'washqueue:ticket'

export function getTicket(): MyTicket | null {
  try {
    const raw = localStorage.getItem(KEY)
    const t = raw ? (JSON.parse(raw) as MyTicket) : null
    return t?.clientToken ? t : null   // старые билеты без токена (до 05_security.sql) не годятся
  } catch {
    return null
  }
}

export function saveTicket(ticket: MyTicket) {
  try { localStorage.setItem(KEY, JSON.stringify(ticket)) } catch {}
}

export function clearTicket() {
  try { localStorage.removeItem(KEY) } catch {}
}
