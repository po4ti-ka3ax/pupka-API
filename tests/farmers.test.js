// tests/farmers.test.js — страница фермера: профиль, категории, товары, отзывы (ЛР14)
import { describe, test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { pool } from '../db/pool.js';
import { seed, tokenFor, placeOrder, reviewsCount } from './helpers.js';

let d;
let other; // второй фермер: у него свои товары, а покупатель у него ничего не заказывал
beforeEach(async () => {
  d = await seed();
  ({ rows: [other] } = await pool.query(
    "INSERT INTO users (name, email, password_hash, role, region) VALUES ('Болат', 'farmer2@test.kz', '-', 'farmer', 'Костанай') RETURNING id, role"));
  await pool.query(
    "INSERT INTO products (name, price, category, farmer_id, stock) VALUES ('Сыр домашний', 4000, 'Молочное', $1, 5)", [other.id]);
});

const as = (user) => ({ Authorization: `Bearer ${tokenFor(user)}` });
const review = (user, farmerId, body) =>
  request(app).post(`/api/farmers/${farmerId}/reviews`).set(as(user)).send(body);

describe('GET /api/farmers и /api/farmers/:id', () => {
  test('список — только фермеры, с числом товаров', async () => {
    const res = await request(app).get('/api/farmers');
    expect(res.status).toBe(200);
    expect(res.body.map((f) => f.name)).toEqual(['Болат', 'Ержан']); // покупатели и админ не попали
    expect(res.body.find((f) => f.id === d.farmer.id)).toMatchObject({ productsCount: 2, reviewsCount: 0, rating: null });
  });

  test('профиль содержит категории, которые продаёт именно этот фермер', async () => {
    const res = await request(app).get(`/api/farmers/${d.farmer.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: d.farmer.id, name: 'Ержан' });
    expect(res.body.categories).toEqual([{ name: 'Мёд', count: 1 }, { name: 'Овощи', count: 1 }]); // «Молочное» Болата не попало
    expect(res.body).not.toHaveProperty('email');          // лишние данные не утекают
    expect(res.body).not.toHaveProperty('password_hash');
  });

  test('id покупателя или несуществующий — 404, «abc» — 400', async () => {
    expect((await request(app).get(`/api/farmers/${d.buyer.id}`)).status).toBe(404);
    expect((await request(app).get('/api/farmers/9999')).status).toBe(404);
    expect((await request(app).get('/api/farmers/abc')).status).toBe(400);
  });
});

describe('GET /api/farmers/:id/products', () => {
  test('только товары этого фермера; фильтр по категории', async () => {
    const all = await request(app).get(`/api/farmers/${d.farmer.id}/products`);
    expect(all.status).toBe(200);
    expect(all.body.map((p) => p.name)).toEqual(['Картофель молодой', 'Мёд гречишный']);

    const honey = await request(app).get(`/api/farmers/${d.farmer.id}/products`).query({ category: 'Мёд' });
    expect(honey.body.map((p) => p.name)).toEqual(['Мёд гречишный']);
  });

  test('категория-«инъекция» — просто пустой список, а не ошибка SQL', async () => {
    const res = await request(app).get(`/api/farmers/${d.farmer.id}/products`).query({ category: "Мёд' OR 1=1 --" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  test('слишком длинная категория — 400 с details', async () => {
    const res = await request(app).get(`/api/farmers/${d.farmer.id}/products`).query({ category: 'x'.repeat(51) });
    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe('category');
  });
});

describe('POST /api/farmers/:id/reviews', () => {
  test('покупатель с заказом оставляет отзыв, рейтинг пересчитывается', async () => {
    await placeOrder(d.buyer, d.honey.id);
    const res = await review(d.buyer, d.farmer.id, { rating: 5, text: '  Отличный мёд!  ' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ rating: 5, text: 'Отличный мёд!', buyerId: d.buyer.id });

    await placeOrder(d.buyer2, d.potato.id);
    await review(d.buyer2, d.farmer.id, { rating: 4 });
    const profile = await request(app).get(`/api/farmers/${d.farmer.id}`);
    expect(profile.body).toMatchObject({ rating: 4.5, reviewsCount: 2 });

    const list = await request(app).get(`/api/farmers/${d.farmer.id}/reviews`);
    expect(list.body).toHaveLength(2);
    expect(list.body[0]).toMatchObject({ buyerName: 'Данияр', rating: 4, text: '' }); // новые сверху
  });

  test('чужое нельзя: без заказа у ЭТОГО фермера — 403, отзыв не создан', async () => {
    await placeOrder(d.buyer, d.honey.id); // заказывал у Ержана, а не у Болата
    const res = await review(d.buyer, other.id, { rating: 1, text: 'Не покупал, но осуждаю' });
    expect(res.status).toBe(403);
    expect(await reviewsCount()).toBe(0);
  });

  test('отменённый заказ не даёт права на отзыв — 403', async () => {
    await placeOrder(d.buyer, d.honey.id, 'cancelled');
    expect((await review(d.buyer, d.farmer.id, { rating: 5 })).status).toBe(403);
  });

  test('фермер не может оценить сам себя — 403', async () => {
    expect((await review(d.farmer, d.farmer.id, { rating: 5 })).status).toBe(403);
  });

  test('второй отзыв тому же фермеру — 409, в базе один', async () => {
    await placeOrder(d.buyer, d.honey.id);
    expect((await review(d.buyer, d.farmer.id, { rating: 5 })).status).toBe(201);
    const again = await review(d.buyer, d.farmer.id, { rating: 1 });
    expect(again.status).toBe(409);
    expect(await reviewsCount()).toBe(1);
  });

  test('неверные данные → 400: оценка 0, 6, 4.5, строкой; текст 1001 символ', async () => {
    await placeOrder(d.buyer, d.honey.id);
    for (const body of [{ rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: '5' }, {}, { rating: 5, text: 'a'.repeat(1001) }]) {
      const res = await review(d.buyer, d.farmer.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await reviewsCount()).toBe(0);
  });

  test('без токена — 401; несуществующий фермер — 404', async () => {
    const anon = await request(app).post(`/api/farmers/${d.farmer.id}/reviews`).send({ rating: 5 });
    expect(anon.status).toBe(401);
    expect((await review(d.buyer, 9999, { rating: 5 })).status).toBe(404);
  });

  test('база сама не пускает оценку 7 и второй отзыв — даже в обход API', async () => {
    const insert = (rating) => pool.query(
      'INSERT INTO farmer_reviews (farmer_id, buyer_id, rating) VALUES ($1, $2, $3)', [d.farmer.id, d.buyer.id, rating]);
    await expect(insert(7)).rejects.toMatchObject({ code: '23514' }); // CHECK
    await insert(5);
    await expect(insert(4)).rejects.toMatchObject({ code: '23505' }); // UNIQUE
  });
});

describe('DELETE /api/farmers/:id/reviews/:reviewId', () => {
  test('автор удаляет свой отзыв; чужой — 404, отзыв остаётся', async () => {
    await placeOrder(d.buyer, d.honey.id);
    const { body: r } = await review(d.buyer, d.farmer.id, { rating: 5 });

    const stranger = await request(app).delete(`/api/farmers/${d.farmer.id}/reviews/${r.id}`).set(as(d.buyer2));
    expect(stranger.status).toBe(404);
    expect(await reviewsCount()).toBe(1);

    const own = await request(app).delete(`/api/farmers/${d.farmer.id}/reviews/${r.id}`).set(as(d.buyer));
    expect(own.status).toBe(204);
    expect(await reviewsCount()).toBe(0);
  });
});

describe('PUT /api/farmers/me', () => {
  test('фермер меняет только свой профиль', async () => {
    const res = await request(app).put('/api/farmers/me').set(as(d.farmer)).send({ bio: 'Пасека с 1998 года', region: 'Акмолинская обл.' });
    expect(res.status).toBe(200);
    const mine = await request(app).get(`/api/farmers/${d.farmer.id}`);
    expect(mine.body).toMatchObject({ bio: 'Пасека с 1998 года', region: 'Акмолинская обл.' });
    const others = await request(app).get(`/api/farmers/${other.id}`);
    expect(others.body).toMatchObject({ bio: null, region: 'Костанай' }); // чужой профиль не тронут
  });

  test('покупатель — 403; пустое тело и слишком длинный bio — 400', async () => {
    expect((await request(app).put('/api/farmers/me').set(as(d.buyer)).send({ bio: 'x' })).status).toBe(403);
    expect((await request(app).put('/api/farmers/me').set(as(d.farmer)).send({})).status).toBe(400);
    expect((await request(app).put('/api/farmers/me').set(as(d.farmer)).send({ bio: 'x'.repeat(1001) })).status).toBe(400);
  });
});
