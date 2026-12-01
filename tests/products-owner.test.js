// tests/products-owner.test.js — владелец товара (farmer_id) и остаток (ЛР13)
import { describe, test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { pool } from '../db/pool.js';
import { seed, tokenFor } from './helpers.js';

let d;
beforeEach(async () => { d = await seed(); });

const product = { name: 'Сыр домашний', category: 'Молочное', price: 4000, unit: 'кг', stock: 7 };
const as = (user) => ({ Authorization: `Bearer ${tokenFor(user)}` });
const farmerIdOf = async (id) =>
  (await pool.query('SELECT farmer_id FROM products WHERE id = $1', [id])).rows[0].farmer_id;

describe('Владелец товара и остаток', () => {
  test('фермер создаёт товар: farmer_id = он сам, stock сохраняется', async () => {
    const res = await request(app).post('/api/products').set(as(d.farmer)).send(product);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ stock: 7, farmer_id: d.farmer.id, unit: 'кг' });
  });

  test('farmer_id из запроса игнорируется — нельзя записать товар на другого', async () => {
    const res = await request(app).post('/api/products').set(as(d.farmer))
      .send({ ...product, farmer_id: d.buyer.id });
    expect(res.status).toBe(201);
    expect(await farmerIdOf(res.body.id)).toBe(d.farmer.id);
  });

  test('отрицательный остаток — 400', async () => {
    const res = await request(app).post('/api/products').set(as(d.farmer)).send({ ...product, stock: -1 });
    expect(res.status).toBe(400);
  });

  test('фермер меняет остаток своего товара; без stock остаток не сбрасывается', async () => {
    const body = { name: 'Мёд гречишный', price: 3500, category: 'Мёд' };
    const updated = await request(app).put(`/api/products/${d.honey.id}`).set(as(d.farmer)).send({ ...body, stock: 15 });
    expect(updated.status).toBe(200);
    expect(updated.body.stock).toBe(15);

    const again = await request(app).put(`/api/products/${d.honey.id}`).set(as(d.farmer)).send({ ...body, price: 3600 });
    expect(again.body.stock).toBe(15);
  });

  test('чужой фермер не может изменить товар — 404', async () => {
    const { rows: [other] } = await pool.query(
      "INSERT INTO users (name, email, password_hash, role) VALUES ('Болат', 'farmer2@test.kz', '-', 'farmer') RETURNING id, role");
    const res = await request(app).put(`/api/products/${d.honey.id}`).set(as(other))
      .send({ name: 'Мёд гречишный', price: 1, category: 'Мёд', stock: 0 });
    expect(res.status).toBe(404);
  });

  test('админ может изменить любой товар', async () => {
    const res = await request(app).put(`/api/products/${d.honey.id}`).set(as({ id: 999, role: 'admin' }))
      .send({ name: 'Мёд гречишный', price: 3500, category: 'Мёд', stock: 3 });
    expect(res.status).toBe(200);
    expect(res.body.stock).toBe(3);
  });

  test('покупатель не может создать товар — 403', async () => {
    const res = await request(app).post('/api/products').set(as(d.buyer)).send(product);
    expect(res.status).toBe(403);
  });
});
