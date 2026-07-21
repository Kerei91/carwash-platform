'use client'

import { useEffect, useState } from 'react'
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

export interface RegisteredWash {
  id: string
  name: string
  address: string
  waiting: number
  inProgress: number
  eta: string
  lat: number
  lng: number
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
}

function createPlatformIcon() {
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

function Stars({ rating }: { rating: number }) {
  const full = Math.round(rating)
  return (
    <span style={{ color: '#f59e0b', fontSize: '13px' }}>
      {'★'.repeat(full)}{'☆'.repeat(5 - full)}
    </span>
  )
}

export default function MapComponent({ registeredWashes }: Props) {
  const [places, setPlaces] = useState<GoogleWash[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    fetch('/api/car-washes')
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) {
          // Убираем дубли с нашими мойками
          const filtered = data.filter((p: GoogleWash) =>
            !registeredWashes.some(
              rw => Math.abs(rw.lat - p.lat) < 0.001 && Math.abs(rw.lng - p.lng) < 0.001
            )
          )
          setPlaces(filtered)
        } else {
          setError(data.error ?? 'Ошибка загрузки')
        }
      })
      .catch(() => setError('Нет соединения'))
      .finally(() => setLoading(false))
  }, [registeredWashes])

  const openCount = places.filter(p => p.openNow === true).length
  const closedCount = places.filter(p => p.openNow === false).length

  return (
    <div>
      {/* Статус */}
      <div className="flex flex-wrap items-center gap-3 mb-3 text-sm">
        {loading ? (
          <div className="flex items-center gap-2 text-gray-500">
            <div className="w-4 h-4 border-2 border-gray-200 border-t-blue-500 rounded-full animate-spin" />
            Загружаем мойки Астаны...
          </div>
        ) : error ? (
          <p className="text-red-400 text-xs">{error}</p>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 bg-blue-600 rounded-full" />
              <span className="text-gray-600 font-medium">{registeredWashes.length} на платформе</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 bg-green-600 rounded-full" />
              <span className="text-gray-600">{openCount} открыто</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 bg-red-500 rounded-full" />
              <span className="text-gray-600">{closedCount} закрыто</span>
            </div>
            <span className="text-gray-400 text-xs">· Google Maps</span>
          </>
        )}
      </div>

      {/* Карта */}
      <MapContainer
        center={[51.175, 71.445]}
        zoom={12}
        style={{ height: '430px', width: '100%', borderRadius: '16px' }}
        scrollWheelZoom
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
          subdomains="abcd"
          maxZoom={20}
        />

        {/* Наши мойки — синие, с очередью */}
        {registeredWashes.map(rw => (
          <Marker key={`reg-${rw.id}`} position={[rw.lat, rw.lng]} icon={createPlatformIcon()}>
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
                <p style={{ color: '#555', fontSize: '12px', margin: '3px 0' }}>📌 {rw.address}</p>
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
              </div>
            </Popup>
          </Marker>
        ))}

        {/* Мойки из Google — зелёные/красные/серые */}
        {places.map(p => (
          <Marker key={p.id} position={[p.lat, p.lng]} icon={createGoogleIcon(p.openNow)}>
            <Popup minWidth={200}>
              <div style={{ fontFamily: 'system-ui, sans-serif' }}>
                <p style={{ fontWeight: '700', fontSize: '14px', margin: '0 0 5px', color: '#1e293b' }}>
                  🚘 {p.name}
                </p>
                <p style={{ color: '#555', fontSize: '12px', margin: '3px 0' }}>📌 {p.address}</p>

                {/* Статус открыто/закрыто */}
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

                {/* Рейтинг */}
                {p.rating && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: '#555' }}>
                    <Stars rating={p.rating} />
                    <span>{p.rating.toFixed(1)}</span>
                    <span style={{ color: '#94a3b8' }}>({p.totalRatings})</span>
                  </div>
                )}

                <div style={{ marginTop: '8px', padding: '5px 8px', background: '#f8fafc', borderRadius: '6px', fontSize: '11px', color: '#94a3b8' }}>
                  Источник: Google Maps
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {/* Легенда */}
      <div className="flex flex-wrap gap-3 mt-3 text-xs text-gray-500">
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 bg-blue-600 rounded-full" />
          На платформе (живая очередь)
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 bg-green-600 rounded-full" />
          Открыто
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 bg-red-500 rounded-full" />
          Закрыто
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 bg-slate-500 rounded-full" />
          Нет данных
        </div>
      </div>

      {/* Карточки платформы */}
      <div className="mt-5">
        <p className="text-sm font-semibold text-gray-700 mb-3">🔵 Мойки с онлайн-очередью</p>
        {registeredWashes.map(rw => (
          <div key={rw.id} className="bg-blue-50 border-2 border-blue-200 rounded-2xl p-4 mb-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1">
                <p className="font-bold text-blue-800 text-base">{rw.name}</p>
                <p className="text-sm text-gray-500 mt-0.5">📌 {rw.address}</p>
                <div className="flex flex-wrap gap-3 mt-2 text-sm">
                  <span className="text-gray-600">⏳ {rw.waiting} ждут</span>
                  <span className="text-gray-600">💧 {rw.inProgress} моются</span>
                  <span className="text-green-600 font-semibold">~{rw.eta}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs bg-green-100 text-green-700 border border-green-200 px-2.5 py-1.5 rounded-full shrink-0">
                <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                Онлайн
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
