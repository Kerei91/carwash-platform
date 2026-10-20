-- ============================================================
-- Самообучение прогноза ожидания
-- Система учится на завершённых мойках последних 30 дней:
--   • реальная длительность каждой услуги (вместо прайса)
--   • реальный запас мойки (во сколько раз дольше прайса)
--   • насколько ошибается прогноз — и поправка на это
-- Выполнить один раз в Supabase → SQL Editor → Run
-- ============================================================

-- 1. Что пообещали клиенту при записи
alter table orders add column if not exists predicted_wait_min numeric;     -- обещанное ожидание, мин
alter table orders add column if not exists predicted_start_at timestamptz; -- когда обещали начать

-- 2. Реальная длительность услуг.
-- ratio = факт / план для заказов с ОДНОЙ услугой (план уже учитывает тип кузова).
-- Пример: план 15 мин, в среднем мыли 18 мин → ratio 1.2
create or replace view eta_service_stats as
select o.car_wash_id,
       os.service_id,
       percentile_cont(0.5) within group (
         order by (extract(epoch from (o.completed_at - o.started_at)) / 60) / nullif(os.duration_minutes, 0)
       ) as ratio,
       count(*) as samples
from orders o
join order_services os on os.order_id = o.id
where o.status = 'done'
  and o.started_at is not null and o.completed_at is not null
  and o.created_at > now() - interval '30 days'
  and extract(epoch from (o.completed_at - o.started_at)) / 60 between 3 and 240   -- отсекаем забытые кнопки
  and (select count(*) from order_services x where x.order_id = o.id) = 1
group by o.car_wash_id, os.service_id;

-- 3. Общая статистика мойки
create or replace view eta_wash_stats as
with done as (
  select o.car_wash_id,
         extract(epoch from (o.completed_at - o.started_at)) / 60 as actual,
         (select sum(x.duration_minutes) from order_services x where x.order_id = o.id) as planned
  from orders o
  where o.status = 'done'
    and o.started_at is not null and o.completed_at is not null
    and o.created_at > now() - interval '30 days'
    and extract(epoch from (o.completed_at - o.started_at)) / 60 between 3 and 240
),
err as (
  -- Ошибка прогноза: когда реально освободился бокс минус что обещали.
  -- Для онлайн-клиентов берём turn_at (бокс свободен), чтобы опоздание клиента не портило статистику.
  select car_wash_id,
         extract(epoch from (coalesce(turn_at, started_at) - created_at)) / 60 - predicted_wait_min as e
  from orders
  where predicted_wait_min is not null
    and coalesce(turn_at, started_at) is not null
    and created_at > now() - interval '30 days'
)
select cw.id as car_wash_id,
       (select percentile_cont(0.5) within group (order by actual / planned) from done d where d.car_wash_id = cw.id and planned > 0) as factor,
       (select count(*) from done d where d.car_wash_id = cw.id and planned > 0) as factor_samples,
       (select percentile_cont(0.5) within group (order by actual) from done d where d.car_wash_id = cw.id and planned is null) as default_min,
       (select count(*) from done d where d.car_wash_id = cw.id and planned is null) as default_samples,
       (select percentile_cont(0.5) within group (order by e) from err where err.car_wash_id = cw.id and e between -120 and 240) as bias_min,
       (select percentile_cont(0.2) within group (order by e) from err where err.car_wash_id = cw.id and e between -120 and 240) as err_lo,
       (select percentile_cont(0.8) within group (order by e) from err where err.car_wash_id = cw.id and e between -120 and 240) as err_hi,
       (select avg(abs(e)) from err where err.car_wash_id = cw.id and e between -120 and 240) as err_abs_avg,
       (select count(*) from err where err.car_wash_id = cw.id and e between -120 and 240) as err_samples
from car_washes cw;

grant select on eta_service_stats, eta_wash_stats to anon, authenticated;

-- 4. Проверка: по каждой мойке — сколько уже накоплено примеров
select cw.name, s.factor_samples, s.default_samples, s.err_samples
from eta_wash_stats s join car_washes cw on cw.id = s.car_wash_id
order by cw.name;
