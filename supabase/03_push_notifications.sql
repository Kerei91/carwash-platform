-- ============================================================
-- Пуш-уведомления в мобильное приложение (через Expo Push — бесплатно)
-- База сама отправляет пуш, когда меняется статус заказа.
-- Выполнить один раз в Supabase → SQL Editor → Run
-- ============================================================

-- 1. Токен телефона клиента (приложение присылает его при записи)
alter table orders add column if not exists push_token text;
alter table orders add column if not exists next_at timestamptz;  -- когда клиент стал «следующим»

-- 2. Расширение для HTTP-запросов из базы
create extension if not exists pg_net;

-- 3. Отправка одного пуша через Expo
create or replace function washqueue_push(token text, title text, body text, data jsonb)
returns void language plpgsql security definer as $$
begin
  if token is null or token not like 'ExponentPushToken%' then
    return;
  end if;
  perform net.http_post(
    url     := 'https://exp.host/--/api/v2/push/send',
    body    := jsonb_build_object('to', token, 'title', title, 'body', body, 'data', data,
                                  'sound', 'default', 'priority', 'high', 'channelId', 'queue'),
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
  );
end $$;

-- 4. Какие события → какой текст
create or replace function washqueue_notify_order() returns trigger
language plpgsql security definer as $$
declare
  wash   car_washes%rowtype;
  d      jsonb;
begin
  if new.push_token is null then
    return new;
  end if;

  select * into wash from car_washes where id = new.car_wash_id;
  d := jsonb_build_object('orderId', new.id, 'carWashId', new.car_wash_id);

  if new.status = 'waiting' and new.next_at is not null and old.next_at is null
     and new.turn_at is null and new.arrived_at is null then
    perform washqueue_push(new.push_token,
      'Вы следующий 🚗',
      wash.name || ': скоро освободится бокс — подъезжайте',
      d);

  elsif new.status = 'waiting' and new.turn_at is not null and old.turn_at is null and new.arrived_at is null then
    perform washqueue_push(new.push_token,
      'Ваша очередь подошла!',
      wash.name || ': бокс свободен. Нажмите «Я на месте» в течение ' || wash.checkin_minutes || ' минут',
      d);

  elsif new.status is distinct from old.status then
    if new.status = 'in_progress' then
      perform washqueue_push(new.push_token, 'Машина моется 💧',
        wash.name || ': ' || coalesce(new.car_number, 'ваша машина') || ' в работе', d);
    elsif new.status = 'done' then
      perform washqueue_push(new.push_token, 'Машина готова! ✅',
        wash.name || ': можно забирать. Спасибо!', d);
    elsif new.status = 'no_show' then
      perform washqueue_push(new.push_token, 'Запись отменена',
        wash.name || ': вы не подтвердили, что на месте. Можно записаться снова', d);
    end if;
  end if;

  return new;
end $$;

drop trigger if exists washqueue_notify_order on orders;
create trigger washqueue_notify_order
  after update on orders for each row execute function washqueue_notify_order();

-- 5. Ежеминутная проверка: добавляем «вы следующий»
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

  -- Очередь клиента: rn = его номер среди ожидающих, n = сколько боксов свободно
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
  ),
  marked_next as (
    -- Следующий после тех, кому бокс уже свободен
    update orders o set next_at = now()
    from q join free_boxes f on f.car_wash_id = q.car_wash_id
    where o.id = q.id and o.next_at is null and o.turn_at is null and o.arrived_at is null
      and q.rn = f.n + 1
    returning o.id
  )
  -- Подошла очередь: для клиента освободился бокс — засекаем время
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

-- Проверка: должно вернуть строку с push_token и next_at
select column_name from information_schema.columns
where table_name = 'orders' and column_name in ('push_token', 'next_at');
