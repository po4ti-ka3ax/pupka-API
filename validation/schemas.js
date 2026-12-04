import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Имя — минимум 2 символа').max(100),
  email: z.string().trim().toLowerCase().email('Некорректный e-mail'),
  password: z.string().min(8, 'Пароль — минимум 8 символов').max(72),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(72),
});

export const productSchema = z.object({
  name: z.string().trim().min(2).max(200),
  price: z.coerce.number().positive('Цена должна быть больше 0').max(10_000_000),
  category: z.string().trim().min(1).max(50),
  unit: z.string().trim().min(1).max(20).optional(),
  // farmer_id в схеме нет намеренно: владельца ставит сервер из токена, а не клиент
  // остаток на складе (ЛР13); не передан при создании — в базе будет 0
  stock: z.number().int('Остаток — целое число').min(0, 'Остаток не может быть отрицательным').optional(),
  // ЗАДАНИЕ: добавьте свои поля (stock, unit, description...) с ограничениями
});

// для PATCH/PUT: все поля необязательны, но хотя бы одно должно быть
export const productUpdateSchema = productSchema
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'Нет полей для обновления');

// ===== ЛР14: страница фермера и отзывы =====

// отзыв о фермере; farmer_id и buyer_id в схеме нет: фермер — из URL, автор — из токена
export const reviewSchema = z.object({
  rating: z.number().int('Оценка — целое число').min(1, 'Оценка — от 1 до 5').max(5, 'Оценка — от 1 до 5'),
  text: z.string().trim().max(1000, 'Отзыв — не длиннее 1000 символов').default(''),
});

// фермер редактирует свой профиль
export const farmerProfileSchema = z.object({
  bio: z.string().trim().max(1000, '«О себе» — не длиннее 1000 символов').optional(),
  region: z.string().trim().max(100, 'Регион — не длиннее 100 символов').optional(),
}).refine((d) => d.bio !== undefined || d.region !== undefined, 'Нет полей для обновления');

// GET /api/farmers/:id/products?category=Мёд — все значения из URL строки
export const farmerProductsQuery = z.object({
  category: z.string().trim().min(1).max(50).optional(),
});
