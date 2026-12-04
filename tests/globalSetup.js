import { execSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

export default function setup() {
  // Защита от катастрофы: db:init удаляет все таблицы!
  // Работаем, только если в настройках подключения есть слово test
  const target = process.env.DATABASE_URL || process.env.PGDATABASE || '';
  if (!target.includes('test')) {
    throw new Error('Тесты должны работать с тестовой базой! Проверьте .env.test');
  }
  // Пересоздаём таблицы и заполняем тестовую базу — как npm run db:init
  execSync('npm run db:init', { stdio: 'inherit' });
  execSync('npm run db:migrate', { stdio: 'inherit' });
  // ЛР14: ВСЕ миграции по порядку номеров (013, 014, …) — новую не нужно дописывать сюда руками.
  // Каждую применяем дважды: так тесты проверяют, что миграция запускается повторно без ошибок
  const migrations = readdirSync('db/migrations').filter((f) => f.endsWith('.sql')).sort();
  for (const f of migrations) {
    for (let i = 0; i < 2; i++) {
      execSync(`node scripts/migrate.js db/migrations/${f}`, { stdio: 'inherit' });
    }
  }
}
