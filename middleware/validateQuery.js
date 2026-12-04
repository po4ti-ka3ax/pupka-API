// middleware/validateQuery.js — как validate (ЛР11), но для параметров строки запроса (?category=Мёд&page=2)
export const validateQuery = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.query);
  if (!r.success) {
    return res.status(400).json({
      error: 'Ошибка валидации',
      details: r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  req.valid = r.data; // в Express 5 req.query только для чтения — кладём результат отдельно
  next();
};
