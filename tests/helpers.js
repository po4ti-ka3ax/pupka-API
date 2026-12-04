// tests/helpers.js — общие помощники для тестов
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import app from '../app.js';
import { pool } from '../db/pool.js';

// Уникальный e-mail: тесты можно запускать сколько угодно раз без 409
export function uniqueEmail(prefix = 'user') {
  return `${prefix}${Date.now()}${Math.floor(Math.random() * 1000)}@test.kz`;
}

// Регистрирует нового покупателя и возвращает его токен
export async function getUserToken() {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Тестовый покупатель', email: uniqueEmail(), password: 'qwerty123' });
  return res.body.token;
}

// Входит администратором (данные из .env.test) и возвращает токен
export async function getAdminToken() {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  return res.body.token;
}

// ===== ЛР13: подготовка данных для тестов заказов =====

// payload — как в routes/auth.js: id пользователя лежит в sub (строкой)
export const tokenFor = (user) =>
  jwt.sign({ sub: String(user.id), role: user.role }, process.env.JWT_SECRET);

export async function seed() {
  // защита от катастрофы: TRUNCATE на продакшен-базе стёр бы всех пользователей
  if (!process.env.DATABASE_URL.includes('test')) throw new Error('seed() — только для тестовой базы');
  // пароль не нужен: токен подписываем сами (tokenFor)
  await pool.query('TRUNCATE farmer_reviews, order_items, orders, products, users RESTART IDENTITY CASCADE');
  const { rows: [farmer] } = await pool.query(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Ержан', 'farmer@test.kz', '-', 'farmer') RETURNING id, role");
  const { rows: [buyer] } = await pool.query(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Айгерим', 'buyer@test.kz', '-', 'buyer') RETURNING id, role");
  const { rows: [buyer2] } = await pool.query(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Данияр', 'buyer2@test.kz', '-', 'buyer') RETURNING id, role");
  const { rows: [honey] } = await pool.query(
    "INSERT INTO products (name, price, category, farmer_id, stock) VALUES ('Мёд гречишный', 3500, 'Мёд', $1, 10) RETURNING id",
    [farmer.id]);
  const { rows: [potato] } = await pool.query(
    "INSERT INTO products (name, price, category, farmer_id, stock) VALUES ('Картофель молодой', 250, 'Овощи', $1, 1) RETURNING id",
    [farmer.id]);
  // TRUNCATE стёр и администратора — возвращаем его, иначе getAdminToken() в других файлах тестов сломается
  const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 10);
  await pool.query(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Администратор', $1, $2, 'admin')",
    [process.env.ADMIN_EMAIL.toLowerCase(), hash]);
  return { farmer, buyer, buyer2, honey, potato };
}

export const stockOf = async (id) =>
  (await pool.query('SELECT stock FROM products WHERE id = $1', [id])).rows[0].stock;
export const ordersCount = async () =>
  Number((await pool.query('SELECT count(*) FROM orders')).rows[0].count);

// ===== ЛР14: отзывы о фермерах =====

// Заказ «в обход API» — для тестов отзывов нужен только факт покупки
export async function placeOrder(buyer, productId, status = 'new') {
  const { rows: [o] } = await pool.query(
    "INSERT INTO orders (buyer_id, total, address, status) VALUES ($1, 100, 'Астана, ул. Женис, 62', $2) RETURNING id",
    [buyer.id, status]);
  await pool.query(
    'INSERT INTO order_items (order_id, product_id, quantity, price) VALUES ($1, $2, 1, 100)', [o.id, productId]);
  return o;
}

export const reviewsCount = async () =>
  Number((await pool.query('SELECT count(*) FROM farmer_reviews')).rows[0].count);
