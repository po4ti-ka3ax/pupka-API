-- 013_orders.sql — заказы (ЛР13). Скрипт можно запускать повторно: он ничего не сломает.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'orders' AND column_name = 'product_id')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name = 'orders' AND column_name = 'buyer_id') THEN
    ALTER TABLE orders RENAME TO order_requests;
  END IF;
END $$;

-- остаток товара на складе фермера; CHECK — последняя линия защиты от «минус 3 банок мёда»
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock integer NOT NULL DEFAULT 0;
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_stock_check;
ALTER TABLE products ADD CONSTRAINT products_stock_check CHECK (stock >= 0);

-- владелец товара (фермер): по нему /api/orders/incoming показывает «заказы на мои товары»
ALTER TABLE products ADD COLUMN IF NOT EXISTS farmer_id integer REFERENCES users(id);

-- роли покупателя и фермера (раньше были только user и admin)
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('user', 'admin', 'buyer', 'farmer'));

CREATE TABLE IF NOT EXISTS orders (
    id         serial PRIMARY KEY,
    buyer_id   integer NOT NULL REFERENCES users(id),
    status     text NOT NULL DEFAULT 'new'
               CHECK (status IN ('new', 'confirmed', 'shipped', 'cancelled')),
    total      integer NOT NULL CHECK (total > 0),
    address    text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- позиции заказа; price — цена НА МОМЕНТ заказа, а не ссылка на текущую цену товара
CREATE TABLE IF NOT EXISTS order_items (
    order_id   integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id integer NOT NULL REFERENCES products(id),
    quantity   integer NOT NULL CHECK (quantity > 0),
    price      integer NOT NULL CHECK (price > 0),
    PRIMARY KEY (order_id, product_id)
);

CREATE INDEX IF NOT EXISTS orders_buyer_id_idx ON orders (buyer_id);
CREATE INDEX IF NOT EXISTS order_items_product_id_idx ON order_items (product_id);

COMMIT;
