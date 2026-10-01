'use client'

import { useEffect, useState } from 'react'
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

export interface RegisteredWash {
  id: string
  name: string
  address: string | null
  waiting: number
  inProgress: number
  eta: string
  lat: number
  lng: number
  load?: 'free' | 'medium' | 'busy'
  etaMinutes?: number
}

interface GoogleWash {
  id: string
  name: string
  address: string
  lat: number
  lng: number
  openNow: boolean | null
  rating: number | null
  totalRatings: number
}

interface Props {
  registeredWashes: RegisteredWash[]
  userLocation?: { lat: number; lng: number } | null
  activeId?: string | null        // подсвеченная мойка (наведение на карточку)
  showStatus?: boolean            // строка «N на платформе» над картой
  fill?: boolean                  // карта на всю высоту контейнера, без скруглений
  interactive?: boolean           // false — карта-картинка (шапка страницы мойки)
  showGoogle?: boolean            // показывать другие мойки из Google Places
}

const PIN_COLORS = { free: '#10b981', medium: '#f59e0b', busy: '#f43f5e' }

const ASTANA_CENTER: [number, number] = [51.175, 71.445]

// Метка как у Airbnb: табличка с временем ожидания, цвет — по загрузке
function createPlatformIcon(rw: RegisteredWash, active: boolean) {
  if (rw.etaMinutes != null) {
    const color = PIN_COLORS[rw.load ?? 'free']
    const bg = active ? '#0f172a' : 'white'
    const fg = active ? 'white' : '#0f172a'
    return L.divIcon({
      html: `<div style="transform:translate(-50%,-100%) scale(${active ? 1.12 : 1});transform-origin:bottom center;position:absolute;left:0;top:0;transition:transform .15s;">
        <div style="display:flex;align-items:center;gap:6px;white-space:nowrap;background:${bg};color:${fg};padding:6px 10px 6px 8px;border-radius:999px;font:800 13px/1 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer;">
          <span style="width:9px;height:9px;border-radius:50%;background:${color};box-shadow:0 0 0 3px ${color}33;"></span>${rw.etaMinutes} мин
        </div>
        <div style="width:10px;height:10px;background:${bg};transform:rotate(45deg);margin:-6px auto 0;box-shadow:3px 3px 6px rgba(0,0,0,.15);"></div>
      </div>`,
      className: '',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      popupAnchor: [0, -44],
    })
  }
  return L.divIcon({
    html: `<div style="width:50px;height:50px;background:#2563eb;border:3px solid white;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:22px;box-shadow:0 4px 16px rgba(37,99,235,0.6);cursor:pointer;">🚗</div>`,
    className: '',
    iconSize: [50, 50],
    iconAnchor: [25, 25],
    popupAnchor: [0, -28],
  })
}

function createGoogleIcon(openNow: boolean | null) {
  const bg = openNow === true ? '#16a34a' : openNow === false ? '#dc2626' : '#64748b'
  return L.divIcon({
    html: `<div style="width:38px;height:38px;background:${bg};border:2.5px solid white;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:17px;box-shadow:0 2px 8px rgba(0,0,0,0.28);cursor:pointer;">🚘</div>`,
    className: '',
    iconSize: [38, 38],
    iconAnchor: [19, 19],
    popupAnchor: [0, -22],
  })
}

function createUserIcon() {
  return L.divIcon({
    html: `<div style="width:18px;height:18px;background:#38bdf8;border:3px solid white;border-radius:50%;box-shadow:0 0 0 6px rgba(56,189,248,0.3);"></div>`,
    className: '',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  })
}

function Stars({ rating }: { rating: number }) {
  const full = Math.round(rating)
  return (
    <span style={{ color: '#f59e0b', fontSize: '13px' }}>
      {'★'.repeat(full)}{'☆'.repeat(5 - full)}
    </span>
  )
}

// Приближаем карту так, чтобы были видны все мойки (и пользователь).
// Срабатывает только когда меняется набор точек — живое обновление очереди
// не сбрасывает карту, если человек её подвинул.
function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap()
  const key = points.map(p => p.join(',')).sort().join('|')
  useEffect(() => {
    if (points.length === 0) return
    if (points.length === 1) map.setView(points[0], 14)
    else map.fitBounds(points, { padding: [40, 40], maxZoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map])
  return null
}

export default function MapComponent({ registeredWashes, userLocation, activeId = null, showStatus = true, fill = false, interactive = true, showGoogle = true }: Props) {
  const [places, setPlaces] = useState<GoogleWash[]>([])
  const [loading, setLoading] = useState(true)
  const [googleError, setGoogleError] = useState(false)

  // Мойки из Google грузим один раз (сервер кэширует на час)
  useEffect(() => {
    if (!showGoogle) return
    fetch('/api/car-washes')
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) setPlaces(data)
        else setGoogleError(true)
      })
      .catch(() => setGoogleError(true))
      .finally(() => setLoading(false))
  }, [showGoogle])

  // Убираем мойки Google, которые уже есть у нас на платформе
  const googlePlaces = places.filter(p =>
    !registeredWashes.some(rw => Math.abs(rw.lat - p.lat) < 0.001 && Math.abs(rw.lng - p.lng) < 0.001)
  )

  const center: [number, number] = userLocation ? [userLocation.lat, userLocation.lng] : ASTANA_CENTER
  const fitPoints: [number, number][] = [
    ...registeredWashes.map(rw => [rw.lat, rw.lng] as [number, number]),
    ...(userLocation ? [[userLocation.lat, userLocation.lng] as [number, number]] : []),
  ]

  return (
    <div className={fill ? 'h-full' : ''}>
      {/* Статус */}
      {showStatus && <div className="flex flex-wrap items-center gap-3 mb-3 text-xs text-gray-400">
        <div className="flex items-center gap-1.5">
          <div className="w-2.5 h-2.5 bg-blue-600 rounded-full" />
          {registeredWashes.length} на платформе
        </div>
        {loading ? (
          <div className="flex items-center gap-2 text-gray-500">
            <div className="w-3 h-3 border-2 border-gray-700 border-t-blue-500 rounded-full animate-spin" />
            Ищем другие мойки...
          </div>
        ) : googleError ? (
          <span className="text-gray-600">Другие мойки Астаны появятся после подключения Google</span>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <div className="w-2.5 h-2.5 bg-green-600 rounded-full" />
              {googlePlaces.filter(p => p.openNow === true).length} открыто
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-2.5 h-2.5 bg-red-500 rounded-full" />
              {googlePlaces.filter(p => p.openNow === false).length} закрыто
            </div>
            <span className="text-gray-600">· Google Maps</span>
          </>
        )}
      </div>}

      {/* Карта */}
      <MapContainer
        center={center}
        zoom={12}
        style={fill
          ? { height: '100%', width: '100%' }
          : { height: '60vh', minHeight: '360px', width: '100%', borderRadius: '16px' }}
        zoomControl={!fill && interactive}
        scrollWheelZoom={interactive}
        dragging={interactive}
        doubleClickZoom={interactive}
        touchZoom={interactive}
        keyboard={interactive}
      >
        {/* CARTO теперь требует ключ — используем бесплатные тайлы OpenStreetMap */}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />
        <FitBounds points={fitPoints} />

        {userLocation && (
          <Marker position={[userLocation.lat, userLocation.lng]} icon={createUserIcon()}>
            <Popup>Вы здесь</Popup>
          </Marker>
        )}

        {/* Наши мойки — синие, с очередью */}
        {registeredWashes.map(rw => (
          <Marker
            key={`reg-${rw.id}`}
            position={[rw.lat, rw.lng]}
            icon={createPlatformIcon(rw, rw.id === activeId)}
            zIndexOffset={rw.id === activeId ? 1000 : 0}
          >
            <Popup minWidth={220}>
              <div style={{ fontFamily: 'system-ui, sans-serif' }}>
                <div style={{ background: '#eff6ff', padding: '8px 10px', borderRadius: '8px', marginBottom: '8px' }}>
                  <p style={{ fontWeight: '700', fontSize: '14px', color: '#1d4ed8', margin: 0 }}>
                    🚗 {rw.name}
                  </p>
                  <p style={{ fontSize: '11px', color: '#60a5fa', margin: '2px 0 0' }}>
                    ✅ На платформе · онлайн очередь
                  </p>
                </div>
                {rw.address && <p style={{ color: '#555', fontSize: '12px', margin: '3px 0' }}>📌 {rw.address}</p>}
                <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                  <div style={{ flex: 1, background: '#f8fafc', padding: '5px 0', borderRadius: '8px', textAlign: 'center' }}>
                    <div style={{ fontWeight: '700', color: '#334155', fontSize: '16px' }}>{rw.waiting}</div>
                    <div style={{ color: '#94a3b8', fontSize: '10px' }}>ждут</div>
                  </div>
                  <div style={{ flex: 1, background: '#f8fafc', padding: '5px 0', borderRadius: '8px', textAlign: 'center' }}>
                    <div style={{ fontWeight: '700', color: '#334155', fontSize: '16px' }}>{rw.inProgress}</div>
                    <div style={{ color: '#94a3b8', fontSize: '10px' }}>моются</div>
                  </div>
                  <div style={{ flex: 1, background: '#f0fdf4', padding: '5px 0', borderRadius: '8px', textAlign: 'center' }}>
                    <div style={{ fontWeight: '700', color: '#16a34a', fontSize: '12px' }}>{rw.eta}</div>
                    <div style={{ color: '#86efac', fontSize: '10px' }}>ожидание</div>
                  </div>
                </div>
                <a
                  href={`/client/${rw.id}`}
                  style={{ display: 'block', marginTop: '8px', background: '#2563eb', color: 'white', textAlign: 'center', padding: '7px 0', borderRadius: '8px', fontSize: '13px', fontWeight: '600', textDecoration: 'none' }}
                >
                  Открыть →
                </a>
              </div>
            </Popup>
          </Marker>
        ))}

        {/* Мойки из Google — зелёные/красные/серые */}
        {googlePlaces.map(p => (
          <Marker key={p.id} position={[p.lat, p.lng]} icon={createGoogleIcon(p.openNow)}>
            <Popup minWidth={200}>
              <div style={{ fontFamily: 'system-ui, sans-serif' }}>
                <p style={{ fontWeight: '700', fontSize: '14px', margin: '0 0 5px', color: '#1e293b' }}>
                  🚘 {p.name}
                </p>
                <p style={{ color: '#555', fontSize: '12px', margin: '3px 0' }}>📌 {p.address}</p>

                <div style={{ margin: '7px 0' }}>
                  {p.openNow === true && (
                    <span style={{ background: '#dcfce7', color: '#16a34a', padding: '3px 10px', borderRadius: '20px', fontSize: '12px', fontWeight: '600' }}>
                      ● Открыто сейчас
                    </span>
                  )}
                  {p.openNow === false && (
                    <span style={{ background: '#fee2e2', color: '#dc2626', padding: '3px 10px', borderRadius: '20px', fontSize: '12px', fontWeight: '600' }}>
                      ● Закрыто
                    </span>
                  )}
                  {p.openNow === null && (
                    <span style={{ background: '#f1f5f9', color: '#94a3b8', padding: '3px 10px', borderRadius: '20px', fontSize: '12px' }}>
                      Режим неизвестен
                    </span>
                  )}
                </div>

                {p.rating && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: '#555' }}>
                    <Stars rating={p.rating} />
                    <span>{p.rating.toFixed(1)}</span>
                    <span style={{ color: '#94a3b8' }}>({p.totalRatings})</span>
                  </div>
                )}

                <div style={{ marginTop: '8px', padding: '5px 8px', background: '#f8fafc', borderRadius: '6px', fontSize: '11px', color: '#94a3b8' }}>
                  Источник: Google Maps · без онлайн-очереди
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  )
}
