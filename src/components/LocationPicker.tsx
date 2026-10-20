'use client'

// Карта для выбора места мойки: клик по карте ставит метку, метку можно перетащить
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

type Point = { lat: number; lng: number }

const ASTANA: [number, number] = [51.15, 71.43]

const pinIcon = L.divIcon({
  html: `<div style="transform:translate(-50%,-100%);position:absolute;left:0;top:0;">
    <div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#2563eb;border:3px solid white;box-shadow:0 4px 12px rgba(0,0,0,.35);"></div>
  </div>`,
  className: '',
  iconSize: [0, 0],
  iconAnchor: [0, 0],
})

function ClickHandler({ onPick }: { onPick: (p: Point) => void }) {
  useMapEvents({ click: e => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }) })
  return null
}

export default function LocationPicker({ value, onChange }: { value: Point | null; onChange: (p: Point) => void }) {
  return (
    <MapContainer
      center={value ? [value.lat, value.lng] : ASTANA}
      zoom={value ? 15 : 12}
      style={{ height: 300, width: '100%', borderRadius: 12, cursor: 'crosshair' }}
      scrollWheelZoom
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      <ClickHandler onPick={onChange} />
      {value && (
        <Marker
          position={[value.lat, value.lng]}
          icon={pinIcon}
          draggable
          eventHandlers={{ dragend: e => { const ll = (e.target as L.Marker).getLatLng(); onChange({ lat: ll.lat, lng: ll.lng }) } }}
        />
      )}
    </MapContainer>
  )
}
