-- Координаты моек: нужны для карты и расстояния «рядом со мной»
-- Выполнить один раз в Supabase → SQL Editor → Run

-- 1. Новые колонки
alter table car_washes add column if not exists lat double precision;
alter table car_washes add column if not exists lng double precision;

-- 2. Координаты (примерные, по адресу — потом можно уточнить в Google Maps)
update car_washes set lat = 51.1255, lng = 71.4300 where id = '11111111-1111-1111-1111-111111111111'; -- АвтоЧистка №1, ул. Кунаева 10
update car_washes set lat = 51.1680, lng = 71.4300 where id = 'ed6217b0-175b-438d-82c8-adcab157bd2a'; -- Блеск Авто, пр. Республики 45
update car_washes set lat = 51.1790, lng = 71.4180 where id = 'f6e9e159-8f13-4757-8cfc-050da4ff2921'; -- Аква Мойка, ул. Сейфуллина 12
update car_washes set lat = 51.1180, lng = 71.4060 where id = '544edf93-5308-4e9a-a3f9-98d5ef0a9ae6'; -- Престиж Кар, пр. Туран 55
update car_washes set lat = 51.1300, lng = 71.4330 where id = 'df323984-d019-4b65-b925-4a82a448d776'; -- Чистый Город, ул. Достык 8

-- 3. Живое обновление очереди (включается, только если ещё не включено)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table orders;
  end if;
end $$;

-- 4. Проверка: должны быть видны 5 моек с координатами
select name, address, lat, lng from car_washes order by name;
