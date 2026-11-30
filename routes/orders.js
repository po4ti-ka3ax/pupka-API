// routes/orders.js — заказы покупателей (ЛР13)
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth as auth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParam } from '../middleware/idParam.js';

const router = Router();

const orderSchema = z.object({
  items: z.array(z.object({
    productId: z.number().int().positive(),
    quantity: z.number().int().min(1, 'Количество — не меньше 1').max(100, 'Не больше 100 штук одного товара'),
  })).min(1, 'Корзина пуста').max(50),
  address: z.string().trim().min(5, 'Укажите адрес доставки').max(200),
});

// POST /api/orders — оформить заказ (одна транзакция: всё или ничего)
router.post('/', auth, validate(orderSchema), async (req, res, next) => {
  // одинаковые товары складываем: [{id 1, 2 шт}, {id 1, 3 шт}] → {id 1: 5 шт}
  const wanted = new Map();
  for (const { productId, quantity } of req.body.items) {
    wanted.set(productId, (wanted.get(productId) || 0) + quantity);
  }
  const ids = [...wanted.keys()];

  const client = await pool.connect(); // транзакция живёт в ОДНОМ соединении
  try {
    await client.query('BEGIN');
    // FOR UPDATE блокирует строки этих товаров до COMMIT: второй заказ на тот же товар подождёт.
    // ORDER BY id — все транзакции блокируют строки в одном порядке, взаимной блокировки не будет.
    const { rows: products } = await client.query(
      'SELECT id, name, price, stock FROM products WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
      [ids],
    );
    if (products.length !== ids.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Товар не найден' });
    }
    const shortage = products
      .filter((p) => p.stock < wanted.get(p.id))
      .map((p) => ({ productId: p.id, name: p.name, available: p.stock }));
    if (shortage.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Недостаточно товара', details: shortage });
    }

    // цену берём из базы, а не из запроса: клиенту верить нельзя (ЛР11)
    const total = products.reduce((sum, p) => sum + p.price * wanted.get(p.id), 0);
    const { rows: [order] } = await client.query(
      'INSERT INTO orders (buyer_id, total, address) VALUES ($1, $2, $3) RETURNING id, status, total, created_at',
      [req.user.id, total, req.body.address],
    );
    for (const p of products) {
      const quantity = wanted.get(p.id);
      await client.query(
        'INSERT INTO order_items (order_id, product_id, quantity, price) VALUES ($1, $2, $3, $4)',
        [order.id, p.id, quantity, p.price],
      );
      await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [quantity, p.id]);
    }
    await client.query('COMMIT');

    res.status(201).json({
      ...order,
      items: products.map((p) => ({ productId: p.id, name: p.name, quantity: wanted.get(p.id), price: p.price })),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release(); // вернуть соединение в пул — иначе через 10 заказов сервер «зависнет»
  }
});

// GET /api/orders/my — заказы текущего пользователя
router.get('/my', auth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT o.id, o.status, o.total, o.address, o.created_at,
              json_agg(json_build_object('productId', i.product_id, 'name', p.name,
                       'quantity', i.quantity, 'price', i.price) ORDER BY p.name) AS items
         FROM orders o
         JOIN order_items i ON i.order_id = o.id
         JOIN products p ON p.id = i.product_id
        WHERE o.buyer_id = $1
        GROUP BY o.id
        ORDER BY o.created_at DESC, o.id DESC`,
      [req.user.id],
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// GET /api/orders/incoming — фермер видит позиции заказов на СВОИ товары
router.get('/incoming', auth, requireRole('farmer'), async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT o.id AS "orderId", o.status, o.created_at, o.address,
              u.name AS "buyerName", p.name AS product, i.quantity, i.price
         FROM order_items i
         JOIN products p ON p.id = i.product_id
         JOIN orders o ON o.id = i.order_id
         JOIN users u ON u.id = o.buyer_id
        WHERE p.farmer_id = $1
        ORDER BY o.created_at DESC, o.id DESC`,
      [req.user.id],
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

// POST /api/orders/:id/cancel — отмена заказа (одна транзакция)
router.post('/:id/cancel', idParam, auth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 1. Читаем заказ с FOR UPDATE: параллельная отмена того же заказа подождёт,
    //    и остатки не вернутся дважды
    const { rows: [order] } = await client.query(
      'SELECT id, buyer_id, status FROM orders WHERE id = $1 FOR UPDATE',
      [req.params.id],
    );
    // 2. Нет заказа или он чужой — 404, а не 403: не подтверждаем, что такой заказ есть (IDOR)
    if (!order || order.buyer_id !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Заказ не найден' });
    }
    // 3. Отменить можно только новый заказ
    if (order.status !== 'new') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Заказ уже нельзя отменить' });
    }
    // 4. Возвращаем остатки всех позиций одним запросом
    await client.query(
      `UPDATE products p
          SET stock = p.stock + i.quantity
         FROM order_items i
        WHERE i.order_id = $1 AND p.id = i.product_id`,
      [order.id],
    );
    // 5. Меняем статус и фиксируем всё разом
    await client.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [order.id]);
    await client.query('COMMIT');
    res.json({ id: order.id, status: 'cancelled' });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

export default router;
