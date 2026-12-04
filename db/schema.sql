DROP TABLE IF EXISTS farmer_reviews; -- ЛР14: ссылается на users, удаляем первой
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS order_requests;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS users;
 

CREATE TABLE users (                 
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);


CREATE TABLE products (
  id         SERIAL PRIMARY KEY,
  name       TEXT    NOT NULL,
  category   TEXT,
  price      INTEGER NOT NULL CHECK (price >= 0),
  unit       TEXT    NOT NULL DEFAULT 'кг',
  image      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- заказы (orders, order_items), stock и farmer_id создаёт миграция db/migrations/013_orders.sql
