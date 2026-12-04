// routes/farmers.js — страница фермера: профиль, его категории, товары и отзывы (ЛР14)
import { Router } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { validateQuery } from '../middleware/validateQuery.js';
import { idParam } from '../middleware/idParam.js';
import { farmerProductsQuery, farmerProfileSchema, reviewSchema } from '../validation/schemas.js';

const router = Router();

// средняя оценка и число отзывов одного фермера — подзапросом, чтобы не размножать строки JOIN-ами
const RATING_SQL = `
  (SELECT round(avg(r.rating), 1)::float FROM farmer_reviews r WHERE r.farmer_id = u.id) AS rating,
  (SELECT count(*)::int FROM farmer_reviews r WHERE r.farmer_id = u.id) AS "reviewsCount"`;

// есть ли фермер с таким id; покупатель или админ с этим id — тоже 404
async function farmerExists(id) {
  const { rowCount } = await pool.query("SELECT 1 FROM users WHERE id = $1 AND role = 'farmer'", [id]);
  return rowCount > 0;
}

// GET /api/farmers — все фермеры с рейтингом и числом товаров
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.name, u.region,
              (SELECT count(*)::int FROM products p WHERE p.farmer_id = u.id) AS "productsCount",
              ${RATING_SQL}
         FROM users u
        WHERE u.role = 'farmer'
        ORDER BY u.name, u.id`,
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// PUT /api/farmers/me — фермер меняет СВОЙ профиль; id берём из токена, а не из URL — чужой профиль изменить нельзя
// (маршрут объявлен ДО /:id, иначе 'me' попал бы в idParam)
router.put('/me', requireAuth, requireRole('farmer'), validate(farmerProfileSchema), async (req, res, next) => {
  try {
    const { bio, region } = req.body;
    // не переданное поле — COALESCE оставляет как было; пустая строка — очистить
    const { rows } = await pool.query(
      `UPDATE users
          SET bio = CASE WHEN $1::text IS NULL THEN bio ELSE NULLIF($1, '') END,
              region = CASE WHEN $2::text IS NULL THEN region ELSE NULLIF($2, '') END
        WHERE id = $3 AND role = 'farmer'
        RETURNING id, name, bio, region`,
      [bio ?? null, region ?? null, req.user.id],
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Фермер не найден' });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

// GET /api/farmers/:id — профиль: имя, о себе, регион, рейтинг и категории, которые фермер продаёт
router.get('/:id', idParam, async (req, res, next) => {
  try {
    const { rows: [farmer] } = await pool.query(
      `SELECT u.id, u.name, u.bio, u.region, u.created_at, ${RATING_SQL}
         FROM users u
        WHERE u.id = $1 AND u.role = 'farmer'`,
      [req.params.id],
    );
    if (!farmer) return res.status(404).json({ error: 'Фермер не найден' });

    // категории считаем из его товаров: отдельная таблица не нужна, список всегда совпадает с товарами
    const { rows: categories } = await pool.query(
      `SELECT category AS name, count(*)::int AS count
         FROM products
        WHERE farmer_id = $1 AND category IS NOT NULL
        GROUP BY category
        ORDER BY category`,
      [req.params.id],
    );
    res.json({ ...farmer, categories });
  } catch (err) {
    next(err);
  }
});

// GET /api/farmers/:id/products?category=Мёд — товары фермера, по желанию только одной категории
router.get('/:id/products', idParam, validateQuery(farmerProductsQuery), async (req, res, next) => {
  try {
    if (!(await farmerExists(req.params.id))) return res.status(404).json({ error: 'Фермер не найден' });
    const { category } = req.valid;
    // категория — только параметром $2 (ЛР11), без склейки строк
    const { rows } = await pool.query(
      `SELECT id, name, category, price, unit, image, stock, farmer_id
         FROM products
        WHERE farmer_id = $1 AND ($2::text IS NULL OR category = $2)
        ORDER BY name, id`,
      [req.params.id, category ?? null],
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/farmers/:id/reviews — отзывы, новые сверху
router.get('/:id/reviews', idParam, async (req, res, next) => {
  try {
    if (!(await farmerExists(req.params.id))) return res.status(404).json({ error: 'Фермер не найден' });
    const { rows } = await pool.query(
      `SELECT r.id, r.rating, r.text, r.created_at, r.buyer_id AS "buyerId", u.name AS "buyerName"
         FROM farmer_reviews r
         JOIN users u ON u.id = r.buyer_id
        WHERE r.farmer_id = $1
        ORDER BY r.created_at DESC, r.id DESC`,
      [req.params.id],
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// POST /api/farmers/:id/reviews — оставить отзыв может только тот, кто заказывал товары этого фермера
router.post('/:id/reviews', idParam, requireAuth, validate(reviewSchema), async (req, res, next) => {
  const farmerId = req.params.id;
  try {
    if (!(await farmerExists(farmerId))) return res.status(404).json({ error: 'Фермер не найден' });
    if (farmerId === req.user.id) return res.status(403).json({ error: 'Нельзя оставить отзыв о себе' });

    // отменённый заказ не считается покупкой
    const { rowCount: bought } = await pool.query(
      `SELECT 1
         FROM orders o
         JOIN order_items i ON i.order_id = o.id
         JOIN products p ON p.id = i.product_id
        WHERE o.buyer_id = $1 AND p.farmer_id = $2 AND o.status <> 'cancelled'
        LIMIT 1`,
      [req.user.id, farmerId],
    );
    if (bought === 0) {
      return res.status(403).json({ error: 'Отзыв может оставить только покупатель, заказывавший товары этого фермера' });
    }

    const { rows: [review] } = await pool.query(
      `INSERT INTO farmer_reviews (farmer_id, buyer_id, rating, text)
       VALUES ($1, $2, $3, $4)
       RETURNING id, rating, text, created_at, buyer_id AS "buyerId"`,
      [farmerId, req.user.id, req.body.rating, req.body.text],
    );
    res.status(201).json(review);
  } catch (err) {
    // UNIQUE (farmer_id, buyer_id): «уже есть» ловит база — надёжнее SELECT перед INSERT (гонка, ЛР13)
    if (err.code === '23505') return res.status(409).json({ error: 'Вы уже оставили отзыв об этом фермере' });
    next(err);
  }
});

// DELETE /api/farmers/:id/reviews/:reviewId — удалить СВОЙ отзыв (админ — любой)
router.delete('/:id/reviews/:reviewId', idParam, requireAuth, async (req, res, next) => {
  const reviewId = Number(req.params.reviewId);
  if (!Number.isInteger(reviewId) || reviewId <= 0) return res.status(400).json({ error: 'Некорректный id' });
  try {
    // владелец проверяется прямо в WHERE: нет зазора «прочитать → сравнить → удалить»
    const authorId = req.user.role === 'admin' ? null : req.user.id;
    const { rowCount } = await pool.query(
      `DELETE FROM farmer_reviews
        WHERE id = $1 AND farmer_id = $2 AND ($3::int IS NULL OR buyer_id = $3)`,
      [reviewId, req.params.id, authorId],
    );
    // нет или чужой — 404, а не 403: не подтверждаем, что такой отзыв есть (IDOR)
    if (rowCount === 0) return res.status(404).json({ error: 'Отзыв не найден' });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
