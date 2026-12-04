-- 014_farmer_reviews.sql — страница фермера и отзывы о фермерах (ЛР14).
-- Совместима назад: только ДОБАВЛЯЕТ колонки, таблицу и индексы, ничего не удаляет и не переименовывает.
-- Можно запускать повторно: IF NOT EXISTS / DROP CONSTRAINT IF EXISTS.
BEGIN;

-- профиль фермера: «о себе» и регион; NULL — не заполнено (старый код эти колонки просто не видит)
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS region text;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_bio_length_check;
ALTER TABLE users ADD CONSTRAINT users_bio_length_check CHECK (char_length(bio) <= 1000);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_region_length_check;
ALTER TABLE users ADD CONSTRAINT users_region_length_check CHECK (char_length(region) <= 100);

CREATE TABLE IF NOT EXISTS farmer_reviews (
    id         serial PRIMARY KEY,
    -- удалили фермера — его отзывы больше не нужны
    farmer_id  integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    buyer_id   integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- оценка 1..5 даже в обход API
    rating     smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    text       text NOT NULL DEFAULT '' CHECK (char_length(text) <= 1000),
    created_at timestamptz NOT NULL DEFAULT now(),
    -- один отзыв о фермере от одного покупателя (гонку двух POST ловит база, а не SELECT)
    CONSTRAINT farmer_reviews_one_per_buyer UNIQUE (farmer_id, buyer_id),
    -- нельзя оценить самого себя
    CONSTRAINT farmer_reviews_not_self CHECK (farmer_id <> buyer_id)
);

-- страница фермера часто ищет «его товары» и «его отзывы»
CREATE INDEX IF NOT EXISTS products_farmer_id_idx ON products (farmer_id);
CREATE INDEX IF NOT EXISTS farmer_reviews_farmer_id_idx ON farmer_reviews (farmer_id);

COMMIT;
