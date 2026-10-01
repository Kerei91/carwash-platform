import { createClient as createSupabaseClient, SupabaseClient } from '@supabase/supabase-js'

// Один клиент на всё приложение: иначе каждый рендер создаёт новый,
// и useEffect с зависимостью [supabase] перезапускается каждый раз
let client: SupabaseClient | null = null

export function createClient() {
  if (!client) {
    client = createSupabaseClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    )
  }
  return client
}
