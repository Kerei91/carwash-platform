import { NextResponse } from 'next/server'

export const revalidate = 3600 // кэш на 1 час — не тратим API запросы

interface GooglePlace {
  place_id: string
  name: string
  vicinity: string
  geometry: { location: { lat: number; lng: number } }
  opening_hours?: { open_now: boolean }
  rating?: number
  user_ratings_total?: number
}

export async function GET() {
  const key = process.env.GOOGLE_PLACES_API_KEY
  if (!key) {
    return NextResponse.json({ error: 'API key not configured' }, { status: 500 })
  }

  const url = new URL('https://maps.googleapis.com/maps/api/place/nearbysearch/json')
  url.searchParams.set('location', '51.1694,71.4491') // центр Астаны
  url.searchParams.set('radius', '15000')              // 15 км — весь город
  url.searchParams.set('type', 'car_wash')
  url.searchParams.set('language', 'ru')
  url.searchParams.set('key', key)

  const res = await fetch(url.toString(), { next: { revalidate: 3600 } })

  if (!res.ok) {
    return NextResponse.json({ error: 'Google API error' }, { status: 502 })
  }

  const data = await res.json()

  if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
    return NextResponse.json(
      { error: data.status, message: data.error_message },
      { status: 502 }
    )
  }

  const places = ((data.results ?? []) as GooglePlace[]).map(p => ({
    id: p.place_id,
    name: p.name,
    address: p.vicinity,
    lat: p.geometry.location.lat,
    lng: p.geometry.location.lng,
    openNow: p.opening_hours?.open_now ?? null,
    rating: p.rating ?? null,
    totalRatings: p.user_ratings_total ?? 0,
  }))

  return NextResponse.json(places)
}
