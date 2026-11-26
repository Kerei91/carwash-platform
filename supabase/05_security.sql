-- ============================================================
-- Защита данных (часть 2 плана)
--
--  • Включает Row Level Security на всех таблицах: без входа никто
--    не читает телефоны клиентов, PIN-коды и не меняет чужие заказы.
--  • Сотрудники входят по-настоящему (Supabase Auth: телефон + PIN),
--    видят и меняют только свою мойку; админ — всё.
--  • Клиенты (сайт, приложение) видят очередь через представление
--    queue_public — без телефонов и имён, номера машин замаскированы.
--  • Клиент записывается, отменяет и жмёт «Я на месте» через функции,
--    которым нужен секретный client_token, выданный при записи.
--
-- ВАЖНО: после этого скрипта старая версия сайта (Vercel) перестанет
-- работать с базой — сначала обновить код, потом выполнять.
-- Выполнить один раз в Supabase → SQL Editor → Run. Можно повторять.
-- ============================================================

-- 1. Связь сотрудника с аккаунтом входа ------------------------------

alter table staff add column if not exists user_id uuid unique references auth.users(id) on delete set null;

-- PIN больше не хранится в таблице — он стал паролем в Supabase Auth
alter table staff drop column if exists pin;

-- Кто сейчас вошёл. security definer — чтобы проверки не зависели от RLS на staff.
create or replace function washqueue_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff where user_id = auth.uid() and is_active and role = 'admin')
$$;

-- Работает на этой мойке (любая роль) или админ
create or replace function washqueue_works_at(wash uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from staff
    where user_id = auth.uid() and is_active and (role = 'admin' or car_wash_id = wash)
  )
$$;

-- Менеджер этой мойки или админ
create or replace function washqueue_manages(wash uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from staff
    where user_id = auth.uid() and is_active
      and (role = 'admin' or (role = 'manager' and car_wash_id = wash))
  )
$$;

-- 2. Секрет клиента: без него нельзя отменить или подтвердить чужую запись

alter table orders add column if not exists client_token uuid not null default gen_random_uuid();

-- 3. Включаем RLS --------------------------------------------------------

alter table car_washes     enable row level security;
alter table boxes          enable row level security;
alter table services       enable row level security;
alter table eta_config     enable row level security;
alter table staff          enable row level security;
alter table orders         enable row level security;
alter table order_services enable row level security;

-- Публичное: мойки, боксы, услуги, настройки прогноза — читают все
drop policy if exists "read all" on car_washes;
create policy "read all" on car_washes for select to anon, authenticated using (true);
drop policy if exists "admin insert" on car_washes;
create policy "admin insert" on car_washes for insert to authenticated with check (washqueue_is_admin());
drop policy if exists "manager update" on car_washes;
create policy "manager update" on car_washes for update to authenticated
  using (washqueue_manages(id)) with check (washqueue_manages(id));
drop policy if exists "admin delete" on car_washes;
create policy "admin delete" on car_washes for delete to authenticated using (washqueue_is_admin());

drop policy if exists "read all" on boxes;
create policy "read all" on boxes for select to anon, authenticated using (true);
drop policy if exists "manager write" on boxes;
create policy "manager write" on boxes for all to authenticated
  using (washqueue_manages(car_wash_id)) with check (washqueue_manages(car_wash_id));

drop policy if exists "read all" on services;
create policy "read all" on services for select to anon, authenticated using (true);
drop policy if exists "manager write" on services;
create policy "manager write" on services for all to authenticated
  using (washqueue_manages(car_wash_id)) with check (washqueue_manages(car_wash_id));

drop policy if exists "read all" on eta_config;
create policy "read all" on eta_config for select to anon, authenticated using (true);
drop policy if exists "manager write" on eta_config;
create policy "manager write" on eta_config for all to authenticated
  using (washqueue_manages(car_wash_id)) with check (washqueue_manages(car_wash_id));

-- Сотрудники: свою запись видит каждый, менеджер — свою мойку, админ — всех.
-- Создаёт сотрудников и меняет PIN только сервер (/api/staff), здесь — включить/выключить.
drop policy if exists "read self or managed" on staff;
create policy "read self or managed" on staff for select to authenticated
  using (user_id = auth.uid() or washqueue_manages(car_wash_id));
drop policy if exists "admin update" on staff;
create policy "admin update" on staff for update to authenticated
  using (washqueue_is_admin()) with check (washqueue_is_admin());

-- Заказы: только сотрудники своей мойки. Клиенты — через queue_public и функции ниже.
drop policy if exists "staff read" on orders;
create policy "staff read" on orders for select to authenticated using (washqueue_works_at(car_wash_id));
drop policy if exists "staff insert" on orders;
create policy "staff insert" on orders for insert to authenticated with check (washqueue_works_at(car_wash_id));
drop policy if exists "staff update" on orders;
create policy "staff update" on orders for update to authenticated
  using (washqueue_works_at(car_wash_id)) with check (washqueue_works_at(car_wash_id));

drop policy if exists "staff all" on order_services;
create policy "staff all" on order_services for all to authenticated
  using (exists (select 1 from orders o where o.id = order_id and washqueue_works_at(o.car_wash_id)))
  with check (exists (select 1 from orders o where o.id = order_id and washqueue_works_at(o.car_wash_id)));

-- 4. Очередь для клиентов: без телефонов, имён и токенов -----------------
-- Представление выполняется с правами владельца (security_invoker = false),
-- поэтому видит заказы в обход RLS, но отдаёт только безопасные колонки.

create or replace view queue_public with (security_invoker = false) as
select o.id, o.car_wash_id, o.status, o.position, o.source,
       o.created_at, o.started_at, o.arrived_at, o.turn_at,
       case when length(o.car_number) >= 5
            then left(o.car_number, 3) || ' *** ' || right(o.car_number, 2) end as car_number,
       coalesce((
         select jsonb_agg(jsonb_build_object('service_id', os.service_id, 'duration_minutes', os.duration_minutes))
         from order_services os where os.order_id = o.id
       ), '[]'::jsonb) as order_services
from orders o
where o.status in ('waiting', 'in_progress');

grant select on queue_public to anon, authenticated;

-- 5. Сигнал «очередь изменилась» для живого обновления у клиентов --------
-- Клиенты не видят orders, поэтому подписываются на эту маленькую таблицу.

create table if not exists queue_signals (
  car_wash_id uuid primary key references car_washes(id) on delete cascade,
  changed_at  timestamptz not null default now()
);
alter table queue_signals enable row level security;
drop policy if exists "read all" on queue_signals;
create policy "read all" on queue_signals for select to anon, authenticated using (true);

create or replace function washqueue_signal_queue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into queue_signals (car_wash_id, changed_at)
  values (coalesce(new.car_wash_id, old.car_wash_id), now())
  on conflict (car_wash_id) do update set changed_at = excluded.changed_at;
  return null;
end $$;

drop trigger if exists washqueue_signal_queue on orders;
create trigger washqueue_signal_queue
  after insert or update or delete on orders for each row execute function washqueue_signal_queue();

do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and tablename = 'queue_signals') then
    alter publication supabase_realtime add table queue_signals;
  end if;
end $$;

-- 6. Действия клиента ------------------------------------------------------

-- Запись в очередь. Цену и время считает база (с наценкой за кузов), а не браузер.
create or replace function join_queue(
  p_car_wash_id        uuid,
  p_car_number         text,
  p_car_type           text,
  p_client_name        text,
  p_client_phone       text,
  p_service_ids        uuid[],
  p_push_token         text default null,
  p_predicted_wait_min numeric default null
) returns table (id uuid, client_token uuid)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  cw     car_washes%rowtype;
  f      numeric := 1;
  ord    orders%rowtype;
  ctype  text := case when p_car_type in ('sedan', 'crossover', 'suv') then p_car_type else 'sedan' end;
begin
  select * into cw from car_washes where car_washes.id = p_car_wash_id and is_active;
  if not found then raise exception 'WASH_NOT_FOUND'; end if;

  if coalesce(trim(p_car_number), '') = '' then raise exception 'NO_CAR_NUMBER'; end if;

  -- Защита от спама: не больше 20 онлайн-записей на мойку за 10 минут
  if (select count(*) from orders o
      where o.car_wash_id = p_car_wash_id and o.source = 'online'
        and o.created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'TOO_MANY';
  end if;

  if ctype = 'crossover' then f := 1 + cw.crossover_pct / 100.0;
  elsif ctype = 'suv' then f := 1 + cw.suv_pct / 100.0;
  end if;

  insert into orders (car_wash_id, client_name, client_phone, car_number, car_type, status, source,
                      total_price, push_token, predicted_wait_min, predicted_start_at)
  values (
    p_car_wash_id,
    left(coalesce(nullif(trim(p_client_name), ''), 'Клиент'), 60),
    left(nullif(trim(p_client_phone), ''), 30),
    left(p_car_number, 15),
    ctype, 'waiting', 'online',
    coalesce((select sum(case when f = 1 then s.price else round(s.price * f / 100) * 100 end)
              from services s
              where s.id = any(coalesce(p_service_ids, '{}')) and s.car_wash_id = p_car_wash_id and s.is_active), 0),
    left(p_push_token, 200),
    p_predicted_wait_min,
    case when p_predicted_wait_min is not null
         then now() + make_interval(secs => (p_predicted_wait_min * 60)::double precision) end
  )
  returning * into ord;   -- триггер 02 проверит часы работы, дубли и назначит место

  insert into order_services (order_id, service_id, price, duration_minutes)
  select ord.id, s.id,
         case when f = 1 then s.price else round(s.price * f / 100) * 100 end,
         case when f = 1 then s.duration_minutes else ceil(s.duration_minutes * f / 5) * 5 end
  from services s
  where s.id = any(coalesce(p_service_ids, '{}')) and s.car_wash_id = p_car_wash_id and s.is_active;

  return query select ord.id, ord.client_token;
end $$;

-- Статус своей записи (нужен, когда её уже нет в очереди: помыли или неявка)
create or replace function my_order_status(p_id uuid, p_token uuid) returns text
language sql stable security definer set search_path = public as $$
  select status from orders where id = p_id and client_token = p_token
$$;

create or replace function cancel_my_order(p_id uuid, p_token uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update orders set status = 'cancelled'
  where id = p_id and client_token = p_token and status = 'waiting';
  return found;
end $$;

create or replace function checkin_my_order(p_id uuid, p_token uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update orders set arrived_at = now()
  where id = p_id and client_token = p_token and status = 'waiting' and arrived_at is null;
  return found;
end $$;

grant execute on function join_queue(uuid, text, text, text, text, uuid[], text, numeric) to anon, authenticated;
grant execute on function my_order_status(uuid, uuid)  to anon, authenticated;
grant execute on function cancel_my_order(uuid, uuid)  to anon, authenticated;
grant execute on function checkin_my_order(uuid, uuid) to anon, authenticated;

-- 7. Проверка: RLS должен быть включён везде (rowsecurity = true)
select tablename, rowsecurity from pg_tables
where schemaname = 'public'
  and tablename in ('car_washes', 'boxes', 'services', 'eta_config', 'staff', 'orders', 'order_services', 'queue_signals')
order by tablename;
