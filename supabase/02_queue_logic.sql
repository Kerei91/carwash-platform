-- ============================================================
-- Логика очереди: часы работы, тип кузова, «Я на месте»,
-- неявки, дубли, автозакрытие старых записей
-- Выполнить один раз в Supabase → SQL Editor → Run
-- Время везде — Астана (UTC+5)
-- ============================================================

-- 1. Настройки мойки
alter table car_washes add column if not exists open_time       time not null default '08:00';
alter table car_washes add column if not exists close_time      time not null default '22:00';
alter table car_washes add column if not exists crossover_pct   int  not null default 20;  -- наценка за кроссовер, %
alter table car_washes add column if not exists suv_pct         int  not null default 40;  -- наценка за джип/минивэн, %
alter table car_washes add column if not exists checkin_minutes int  not null default 15;  -- сколько ждём «Я на месте»

-- Боксы и настройки ETA для моек, у которых их ещё нет
insert into boxes (car_wash_id, number, name)
select cw.id, n, 'Бокс ' || n
from car_washes cw cross join generate_series(1, 3) as n
where not exists (select 1 from boxes b where b.car_wash_id = cw.id);

insert into eta_config (car_wash_id, k_coefficient, default_duration_minutes)
select cw.id, 1.2, 20 from car_washes cw
where not exists (select 1 from eta_config e where e.car_wash_id = cw.id);

-- 2. Новые поля заказа
alter table orders add column if not exists arrived_at timestamptz;  -- клиент подтвердил «Я на месте»
alter table orders add column if not exists turn_at    timestamptz;  -- когда подошла его очередь

-- Старые заказы считаем «на месте», чтобы их не отменило
update orders set arrived_at = created_at where arrived_at is null;

-- Номера машин без пробелов и заглавными: «232азь01 » → «232АЗЬ01»
update orders set car_number = upper(regexp_replace(car_number, '\s', '', 'g')) where car_number is not null;

-- Тип кузова: sedan / crossover / suv
update orders set car_type = 'sedan' where car_type is null or car_type not in ('sedan', 'crossover', 'suv');
alter table orders drop constraint if exists orders_car_type_check;
alter table orders add constraint orders_car_type_check check (car_type in ('sedan', 'crossover', 'suv'));

-- 3. Вспомогательные функции
create or replace function washqueue_local_now() returns timestamp
language sql stable as $$ select (now() at time zone 'UTC') + interval '5 hours' $$;

-- Открыта ли мойка в момент t. open = close → круглосуточно; close < open → работает через полночь
create or replace function washqueue_is_open(o time, c time, t time) returns boolean
language sql immutable as $$
  select case when o = c then true
              when o < c then t >= o and t < c
              else t >= o or t < c end
$$;

-- 4. Проверки при добавлении заказа
create or replace function washqueue_before_insert_order() returns trigger
language plpgsql as $$
declare
  cw car_washes%rowtype;
begin
  new.car_number := nullif(upper(regexp_replace(coalesce(new.car_number, ''), '\s', '', 'g')), '');

  -- Мойка закрыта — онлайн-запись не принимаем
  if new.source = 'online' then
    select * into cw from car_washes where id = new.car_wash_id;
    if not washqueue_is_open(cw.open_time, cw.close_time, washqueue_local_now()::time) then
      raise exception 'WASH_CLOSED';
    end if;
  end if;

  -- Эта машина уже в очереди на этой мойке
  if new.car_number is not null and exists (
    select 1 from orders
    where car_wash_id = new.car_wash_id and status in ('waiting', 'in_progress') and car_number = new.car_number
  ) then
    raise exception 'DUPLICATE_CAR';
  end if;

  -- Место в очереди назначает база: всегда в конец, никто не влезет вперёд
  select coalesce(max(position), 0) + 1 into new.position
  from orders where car_wash_id = new.car_wash_id and status in ('waiting', 'in_progress');

  -- Добавил оператор — значит клиент уже на мойке
  if coalesce(new.source, 'offline') = 'offline' then
    new.arrived_at := coalesce(new.arrived_at, now());
  end if;

  return new;
end $$;

drop trigger if exists washqueue_before_insert_order on orders;
create trigger washqueue_before_insert_order
  before insert on orders for each row execute function washqueue_before_insert_order();

-- Машину взяли в работу — значит клиент точно на месте
create or replace function washqueue_before_update_order() returns trigger
language plpgsql as $$
begin
  if new.status = 'in_progress' and new.arrived_at is null then
    new.arrived_at := now();
  end if;
  return new;
end $$;

drop trigger if exists washqueue_before_update_order on orders;
create trigger washqueue_before_update_order
  before update on orders for each row execute function washqueue_before_update_order();

-- 5. Ежеминутная проверка: старые записи, «подошла очередь», неявки
create or replace function washqueue_tick() returns void
language plpgsql as $$
declare
  today date := washqueue_local_now()::date;
begin
  -- Записи с прошлых дней закрываем
  update orders set status = 'done', completed_at = coalesce(completed_at, now())
  where status = 'in_progress' and ((created_at at time zone 'UTC') + interval '5 hours')::date < today;

  update orders set status = 'cancelled'
  where status = 'waiting' and ((created_at at time zone 'UTC') + interval '5 hours')::date < today;

  -- Подошла очередь: для клиента освободился бокс — засекаем время
  with q as (
    select id, car_wash_id,
           row_number() over (partition by car_wash_id order by position nulls last, created_at) as rn
    from orders where status = 'waiting'
  ),
  free_boxes as (
    select cw.id as car_wash_id,
           greatest(
             (select count(*) from boxes b where b.car_wash_id = cw.id and b.is_active)
             - (select count(*) from orders o where o.car_wash_id = cw.id and o.status = 'in_progress'),
             0) as n
    from car_washes cw
  )
  update orders o set turn_at = now()
  from q join free_boxes f on f.car_wash_id = q.car_wash_id
  where o.id = q.id and o.turn_at is null and o.arrived_at is null and q.rn <= f.n;

  -- Неявка: очередь подошла, а клиент так и не нажал «Я на месте»
  update orders o set status = 'no_show'
  from car_washes cw
  where cw.id = o.car_wash_id
    and o.status = 'waiting' and o.source = 'online' and o.arrived_at is null
    and o.turn_at is not null and o.turn_at < now() - make_interval(mins => cw.checkin_minutes);
end $$;

-- 6. Запуск проверки каждую минуту
create extension if not exists pg_cron;
select cron.schedule('washqueue-tick', '* * * * *', $$select washqueue_tick()$$);

-- Сразу один раз: закроет старые тестовые записи
select washqueue_tick();

-- 7. Проверка: настройки моек
select name, open_time, close_time, crossover_pct, suv_pct, checkin_minutes,
       (select count(*) from boxes b where b.car_wash_id = cw.id) as boxes
from car_washes cw order by name;
