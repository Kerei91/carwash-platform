-- ============================================================
-- СХЕМА БАЗЫ ДАННЫХ: Платформа управления очередями автомоек
-- Вставить в Supabase → SQL Editor → Run
-- ============================================================

-- Автомойки
create table if not exists car_washes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  phone text,
  is_active boolean default true,
  created_at timestamptz default now()
);

-- Боксы (посты мойки)
create table if not exists boxes (
  id uuid primary key default gen_random_uuid(),
  car_wash_id uuid references car_washes(id) on delete cascade,
  number int not null,
  name text,
  is_active boolean default true
);

-- Услуги автомойки
create table if not exists services (
  id uuid primary key default gen_random_uuid(),
  car_wash_id uuid references car_washes(id) on delete cascade,
  name text not null,
  duration_minutes int not null default 20,
  price int not null default 0,
  is_active boolean default true
);

-- Сотрудники (операторы, менеджеры)
create table if not exists staff (
  id uuid primary key default gen_random_uuid(),
  car_wash_id uuid references car_washes(id) on delete cascade,
  phone text unique not null,
  name text,
  role text not null default 'operator' check (role in ('operator', 'manager', 'admin')),
  pin text,
  is_active boolean default true,
  created_at timestamptz default now()
);

-- Заказы (очередь)
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  car_wash_id uuid references car_washes(id) on delete cascade not null,
  box_id uuid references boxes(id),
  client_phone text,
  client_name text,
  car_number text,
  car_type text default 'sedan',
  status text not null default 'waiting' check (status in ('waiting', 'in_progress', 'done', 'cancelled', 'no_show')),
  source text default 'offline' check (source in ('online', 'offline')),
  position int,
  total_price int default 0,
  notes text,
  created_at timestamptz default now(),
  started_at timestamptz,
  completed_at timestamptz
);

-- Услуги в заказе (один заказ — несколько услуг)
create table if not exists order_services (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  service_id uuid references services(id),
  price int not null,
  duration_minutes int not null
);

-- Настройки ETA для каждой автомойки
create table if not exists eta_config (
  id uuid primary key default gen_random_uuid(),
  car_wash_id uuid references car_washes(id) on delete cascade unique,
  k_coefficient decimal default 1.2,
  default_duration_minutes int default 20
);

-- ============================================================
-- ТЕСТОВЫЕ ДАННЫЕ (для разработки)
-- ============================================================

-- Добавляем тестовую автомойку
insert into car_washes (id, name, address, phone) values
  ('11111111-1111-1111-1111-111111111111', 'АвтоЧистка №1', 'Астана, ул. Кунаева 10', '+7 701 123 4567');

-- Добавляем боксы
insert into boxes (car_wash_id, number, name) values
  ('11111111-1111-1111-1111-111111111111', 1, 'Бокс 1'),
  ('11111111-1111-1111-1111-111111111111', 2, 'Бокс 2'),
  ('11111111-1111-1111-1111-111111111111', 3, 'Бокс 3');

-- Добавляем услуги
insert into services (car_wash_id, name, duration_minutes, price) values
  ('11111111-1111-1111-1111-111111111111', 'Экспресс мойка', 15, 2000),
  ('11111111-1111-1111-1111-111111111111', 'Стандарт', 25, 3500),
  ('11111111-1111-1111-1111-111111111111', 'Полная мойка', 40, 5000),
  ('11111111-1111-1111-1111-111111111111', 'Химчистка салона', 90, 15000);

-- Добавляем оператора
insert into staff (car_wash_id, phone, name, role, pin) values
  ('11111111-1111-1111-1111-111111111111', '+70000000001', 'Асель Нурова', 'operator', '1234'),
  ('11111111-1111-1111-1111-111111111111', '+70000000002', 'Берик Сейтов', 'manager', '5678');

-- Настройки ETA
insert into eta_config (car_wash_id, k_coefficient, default_duration_minutes) values
  ('11111111-1111-1111-1111-111111111111', 1.2, 20);

-- ============================================================
-- ВКЛЮЧИТЬ REALTIME (выполнить отдельно в Supabase)
-- ============================================================
-- alter publication supabase_realtime add table orders;
-- alter publication supabase_realtime add table boxes;
