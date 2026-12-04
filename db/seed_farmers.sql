-- seed_farmers.sql — демо-фермеры, их товары, заказ и отзывы для базы РАЗРАБОТКИ (ЛР14).
-- Нужны миграции 013 и 014. Можно запускать повторно: ничего не задвоится.
-- Применить: node scripts/migrate.js db/seed_farmers.sql
-- Пароль у всех демо-пользователей: farmer123 (хэш bcrypt, 10 раундов).
BEGIN;

-- 1. Фермеры и покупатель. Если e-mail уже есть — обновляем роль и профиль
INSERT INTO users (name, email, password_hash, role, bio, region) VALUES
  ('Айгерим', 'farmer@agro.kz',  '$2b$10$yu3iyaeKylmjwyhybUkf3.A0L08GHPBQQHt.IQbY1MiCGxtHlCEKK', 'farmer',
   'Семейная пасека в Бурабае с 1998 года. Гречишный и цветочный мёд, прополис.', 'Акмолинская обл.'),
  ('Болат',   'farmer2@agro.kz', '$2b$10$yu3iyaeKylmjwyhybUkf3.A0L08GHPBQQHt.IQbY1MiCGxtHlCEKK', 'farmer',
   'Выращиваю картофель и овощи без химии на 12 гектарах.', 'Костанайская обл.'),
  ('Гульнара', 'farmer3@agro.kz', '$2b$10$yu3iyaeKylmjwyhybUkf3.A0L08GHPBQQHt.IQbY1MiCGxtHlCEKK', 'farmer',
   'Небольшая молочная ферма: молоко, творог, сыр и курт.', 'Северо-Казахстанская обл.'),
  ('Данияр',  'buyer@agro.kz',   '$2b$10$yu3iyaeKylmjwyhybUkf3.A0L08GHPBQQHt.IQbY1MiCGxtHlCEKK', 'buyer', NULL, NULL),
  ('Асель',   'buyer2@agro.kz',  '$2b$10$yu3iyaeKylmjwyhybUkf3.A0L08GHPBQQHt.IQbY1MiCGxtHlCEKK', 'buyer', NULL, NULL)
ON CONFLICT (email) DO UPDATE
  SET role = EXCLUDED.role, bio = EXCLUDED.bio, region = EXCLUDED.region, password_hash = EXCLUDED.password_hash;

-- 2. Товары из db.json без владельца раздаём фермерам и ставим категории
UPDATE products SET farmer_id = (SELECT id FROM users WHERE email = 'farmer@agro.kz'),  category = COALESCE(category, 'Мёд')
 WHERE farmer_id IS NULL AND name ILIKE '%мёд%';
UPDATE products SET farmer_id = (SELECT id FROM users WHERE email = 'farmer2@agro.kz'), category = COALESCE(category, 'Овощи')
 WHERE farmer_id IS NULL AND name ILIKE '%картоф%';
UPDATE products SET farmer_id = (SELECT id FROM users WHERE email = 'farmer3@agro.kz'), category = COALESCE(category, 'Молочное')
 WHERE farmer_id IS NULL AND name ILIKE '%молок%';

-- 3. Ещё товары — у каждого фермера несколько категорий. Добавляем, только если такого товара у него нет
INSERT INTO products (name, category, price, unit, image, stock, farmer_id)
SELECT p.name, p.category, p.price, p.unit, 'https://placehold.co/300x200', p.stock, u.id
  FROM (VALUES
    ('farmer@agro.kz',  'Мёд гречишный',        'Мёд',        3500, 'кг', 25),
    ('farmer@agro.kz',  'Мёд цветочный',        'Мёд',        3000, 'кг', 30),
    ('farmer@agro.kz',  'Прополис',             'Продукты пчеловодства', 1500, 'шт', 15),
    ('farmer@agro.kz',  'Пыльца цветочная',     'Продукты пчеловодства', 2000, 'шт', 10),
    ('farmer2@agro.kz', 'Картофель молодой',    'Овощи',       250, 'кг', 300),
    ('farmer2@agro.kz', 'Морковь',              'Овощи',       200, 'кг', 150),
    ('farmer2@agro.kz', 'Лук репчатый',         'Овощи',       180, 'кг', 200),
    ('farmer2@agro.kz', 'Пшено',                'Крупы',       450, 'кг', 80),
    ('farmer3@agro.kz', 'Творог домашний',      'Молочное',   1800, 'кг', 20),
    ('farmer3@agro.kz', 'Сыр домашний',         'Молочное',   4000, 'кг', 12),
    ('farmer3@agro.kz', 'Курт',                 'Молочное',    300, 'шт', 60),
    ('farmer3@agro.kz', 'Яйца куриные, 10 шт',  'Яйца',        900, 'шт', 40)
  ) AS p(email, name, category, price, unit, stock)
  JOIN users u ON u.email = p.email
 WHERE NOT EXISTS (SELECT 1 FROM products x WHERE x.name = p.name AND x.farmer_id = u.id);

-- 4. Заказы покупателей (без них отзыв оставить нельзя) — только если у покупателя заказов ещё нет
DO $$
DECLARE
  b record;
  o_id integer;
BEGIN
  FOR b IN SELECT id, email FROM users WHERE email IN ('buyer@agro.kz', 'buyer2@agro.kz') LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM orders WHERE buyer_id = b.id);
    INSERT INTO orders (buyer_id, total, address, status)
    VALUES (b.id, 1, 'Астана, ул. Женис, 62', 'shipped') RETURNING id INTO o_id;
    -- по одному товару каждого фермера: Данияр покупал у всех, Асель — только у Айгерим и Болата
    INSERT INTO order_items (order_id, product_id, quantity, price)
    SELECT o_id, p.id, 1, p.price
      FROM (SELECT DISTINCT ON (farmer_id) id, price, farmer_id FROM products
             WHERE farmer_id IN (SELECT id FROM users WHERE email IN ('farmer@agro.kz', 'farmer2@agro.kz', 'farmer3@agro.kz'))
             ORDER BY farmer_id, id) p
     WHERE b.email = 'buyer@agro.kz'
        OR p.farmer_id IN (SELECT id FROM users WHERE email IN ('farmer@agro.kz', 'farmer2@agro.kz'));
    UPDATE orders SET total = (SELECT sum(price * quantity) FROM order_items WHERE order_id = o_id) WHERE id = o_id;
  END LOOP;
END $$;

-- 5. Отзывы — только от тех, кто заказывал у этого фермера (Асель у Гульнары не покупала, отзыва от неё нет)
INSERT INTO farmer_reviews (farmer_id, buyer_id, rating, text)
SELECT f.id, b.id, r.rating, r.text
  FROM (VALUES
    ('farmer@agro.kz',  'buyer@agro.kz',  5, 'Отличный гречишный мёд, густой и ароматный. Возьму ещё!'),
    ('farmer@agro.kz',  'buyer2@agro.kz', 4, 'Мёд вкусный, но доставка задержалась на день.'),
    ('farmer2@agro.kz', 'buyer@agro.kz',  4, 'Картофель крупный и чистый.'),
    ('farmer2@agro.kz', 'buyer2@agro.kz', 3, 'Морковь хорошая, лук мелковат.'),
    ('farmer3@agro.kz', 'buyer@agro.kz',  5, 'Лучший творог в Астане.')
  ) AS r(farmer_email, buyer_email, rating, text)
  JOIN users f ON f.email = r.farmer_email
  JOIN users b ON b.email = r.buyer_email
ON CONFLICT ON CONSTRAINT farmer_reviews_one_per_buyer DO NOTHING;

COMMIT;

-- Проверка: SELECT name, region FROM users WHERE role = 'farmer';  → три фермера
