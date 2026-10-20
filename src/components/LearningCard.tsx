'use client'

// «Точность прогноза» для панели менеджера: насколько ошибаемся и чему научились.
// Данные — представления eta_wash_stats / eta_service_stats (supabase/04_eta_learning.sql).

import { useEffect, useState } from 'react'
import { Target } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { buildEtaCfg, type ServiceStatsRow, type WashStatsRow } from '@/lib/queue'

type Service = { id: string; name: string; duration_minutes: number }

export default function LearningCard({ carWashId }: { carWashId: string }) {
  const supabase = createClient()
  const [data, setData] = useState<{
    wash: NonNullable<WashStatsRow> | null
    services: ServiceStatsRow[]
    names: Service[]
    k: number
    missing: boolean
  } | null>(null)

  useEffect(() => {
    void Promise.all([
      supabase.from('eta_wash_stats').select('*').eq('car_wash_id', carWashId).maybeSingle(),
      supabase.from('eta_service_stats').select('*').eq('car_wash_id', carWashId),
      supabase.from('services').select('id, name, duration_minutes').eq('car_wash_id', carWashId),
      supabase.from('eta_config').select('k_coefficient, default_duration_minutes').eq('car_wash_id', carWashId).maybeSingle(),
    ]).then(([w, s, n, c]) => {
      const wash = (w.data ?? null) as NonNullable<WashStatsRow> | null
      const services = (s.data ?? []) as ServiceStatsRow[]
      setData({
        wash, services, names: (n.data ?? []) as Service[],
        k: buildEtaCfg(0, c.data, wash, services).k,
        missing: !!w.error,   // 04_eta_learning.sql ещё не выполнен
      })
    })
  }, [carWashId, supabase])

  if (!data) return null

  const errSamples = Number(data.wash?.err_samples ?? 0)
  const errAbs = data.wash?.err_abs_avg != null ? Math.round(Number(data.wash.err_abs_avg)) : null
  const factorSamples = Number(data.wash?.factor_samples ?? 0)
  const stats = data.services
    .map(s => ({ ...s, svc: data.names.find(n => n.id === s.service_id) }))
    .filter(s => s.svc && s.ratio != null)

  return (
    <div className="mt-4 bg-white rounded-2xl border border-gray-200 p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-bold flex items-center gap-2"><Target className="w-4 h-4 text-gray-500" /> Точность прогноза</h2>
          <p className="text-xs text-gray-500">Система сравнивает обещанное ожидание с реальным и сама поправляется · последние 30 дней</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-2xl font-extrabold tabular-nums">{errAbs != null ? `±${errAbs} мин` : '—'}</p>
          <p className="text-xs text-gray-500">
            {errSamples >= 10 ? `средняя ошибка · ${errSamples} записей` : `собираем данные: ${errSamples} из 10`}
          </p>
        </div>
      </div>

      {data.missing ? (
        <p className="mt-4 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Обучение ещё не включено — выполните в Supabase скрипт 04_eta_learning.sql
        </p>
      ) : (
        <>
          <p className="mt-4 text-sm text-gray-600">
            Запас мойки: <b>×{data.k.toFixed(2)}</b>{' '}
            {factorSamples >= 5
              ? <span className="text-green-700">— выучен по {factorSamples} мойкам</span>
              : <span className="text-gray-400">— из настроек, выучится после 5 моек с услугами ({factorSamples} из 5)</span>}
          </p>

          <table className="w-full mt-3 text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="font-medium py-2">Услуга</th>
                <th className="font-medium py-2 text-right">По прайсу</th>
                <th className="font-medium py-2 text-right">Реально</th>
                <th className="font-medium py-2 text-right">Моек</th>
              </tr>
            </thead>
            <tbody>
              {stats.length === 0 ? (
                <tr className="border-t border-gray-100">
                  <td colSpan={4} className="py-3 text-gray-400">
                    Пока нет завершённых моек с одной услугой — реальная длительность появится здесь
                  </td>
                </tr>
              ) : stats.map(s => {
                const real = Math.round(s.svc!.duration_minutes * Number(s.ratio))
                const used = Number(s.samples) >= 5
                return (
                  <tr key={s.service_id} className="border-t border-gray-100">
                    <td className="py-2.5 font-medium">{s.svc!.name}</td>
                    <td className="py-2.5 text-right tabular-nums text-gray-500">{s.svc!.duration_minutes} мин</td>
                    <td className="py-2.5 text-right tabular-nums font-semibold">{real} мин</td>
                    <td className="py-2.5 text-right tabular-nums">
                      {s.samples}{' '}
                      <span className={`text-xs ${used ? 'text-green-700' : 'text-gray-400'}`}>{used ? '· учитывается' : '· мало'}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-gray-400">
            Чтобы прогноз был точным, операторы должны вовремя нажимать «Запустить» и «Завершить»
          </p>
        </>
      )}
    </div>
  )
}
