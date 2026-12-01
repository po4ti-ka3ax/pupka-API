import { Router } from "express";
import { pool } from "../db/pool.js";
import { requireAuth, requireRole } from '../middleware/auth.js';   
import { productSchema, productUpdateSchema } from "../validation/schemas.js";
import { idParam } from "../middleware/idParam.js";
import { validate } from "../middleware/validate.js";
const router = Router();
const adminOnly = [requireAuth, requireRole('admin')];   


function validateProduct(body) {
  const { name, price } = body;
  if (!name || !String(name).trim()) return "Поле name обязательно";
  const n = Number(price);
  if (price === undefined || price === "" || !Number.isInteger(n) || n < 0) {
    return "Поле price должно быть целым числом ≥ 0";
  }
  return null;
}

// Пути — ОТНОСИТЕЛЬНО точки подключения роутера:
// '/' -> /api/products
// '/:id' -> /api/products/:id
router.get("/", async (req, res) => {
  const search = req.query.search || "";
  const { rows } = await pool.query(
    "SELECT * FROM products WHERE name ILIKE $1 ORDER BY id",
    [`%${search}%`],
  );
  res.json(rows);
});

// GET /api/products/2
router.get("/:id", idParam, async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM products WHERE id = $1", [
    req.params.id,
  ]);
  if (rows.length === 0) {
    return res.status(404).json({ error: "Товар не найден" });
  }
  res.json(rows[0]);
});

router.post("/", requireAuth, requireRole('admin','farmer'), validate(productSchema), async (req, res) => {
  const body = req.body || {};
  const error = validateProduct(body);
  if (error) return res.status(400).json({ error });

  const { name, category, price, unit, image, stock } = body;
  // владелец — тот, кто создал товар (из токена); товар админа ничей
  const farmerId = req.user.role === 'farmer' ? req.user.id : null;
  const { rows } = await pool.query(
    `INSERT INTO products (name, category, price, unit, image, stock, farmer_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [name, category ?? null, Number(price), unit ?? "кг", image ?? null, stock ?? 0, farmerId],
  );
  res.status(201).json(rows[0]); // вернули созданный товар вместе с новым id
});

// PUT /api/products/5 — заменить товар целиком
router.put("/:id", idParam, requireAuth, requireRole('admin', 'farmer'), validate(productUpdateSchema), async (req, res) => {
  const body = req.body || {};
  const error = validateProduct(body);
  if (error) return res.status(400).json({ error });

  const { name, category, price, unit, image, stock } = body;
  // stock не передан — COALESCE оставляет текущий остаток.
  // Фермер меняет только СВОИ товары ($8 = его id), админ — любые ($8 = NULL).
  // Чужой товар — 404, а не 403: не подтверждаем, что он существует (IDOR, ЛР11)
  const ownerId = req.user.role === 'farmer' ? req.user.id : null;
  const { rows } = await pool.query(
    `UPDATE products
     SET name = $1, category = $2, price = $3, unit = $4, image = $5,
         stock = COALESCE($6, stock)
     WHERE id = $7 AND ($8::int IS NULL OR farmer_id = $8)
     RETURNING *`,
    [
      name,
      category ?? null,
      Number(price),
      unit ?? "кг",
      image ?? null,
      stock ?? null,
      req.params.id,
      ownerId,
    ],
  );
  if (rows.length === 0) {
    return res.status(404).json({ error: "Товар не найден" });
  }
  res.json(rows[0]);
});

router.delete("/:id", idParam, adminOnly, async (req, res) => {
  const { rowCount } = await pool.query("DELETE FROM products WHERE id = $1",[req.params.id]);
  if (rowCount === 0) {
    return res.status(404).json({ error: "Товар не найден" });
  } else {
    return res.status(204).end();
    
  }
});

export default router;
