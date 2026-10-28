/* Applies migrations/*.sql in order, tracking them in schema_migrations.
 *   npm run migrate            apply pending migrations
 *   node scripts/migrate.js --reset   DROP and recreate the database first (dev/demo only)
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../src/config/env');

async function main() {
  const reset = process.argv.includes('--reset');
  if (reset && env.isProd) throw new Error('Refusing to --reset in production.');

  const admin = await mysql.createConnection({
    host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password, multipleStatements: true,
  });
  const dbName = env.db.database.replace(/[^\w]/g, '');
  if (reset) {
    console.log(`Dropping database ${dbName}...`);
    await admin.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
  }
  await admin.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.query(`USE \`${dbName}\``);
  // Allow trigger/function creation without SUPER privilege (needed for migration 004).
  try { await admin.query('SET GLOBAL log_bin_trust_function_creators = 1'); } catch { /* ignore if user lacks GLOBAL rights */ }
  await admin.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(190) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`);

  const [done] = await admin.query('SELECT name FROM schema_migrations');
  const applied = new Set(done.map((r) => r.name));
  const dir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    console.log(`Applying ${file}...`);
    await admin.query(fs.readFileSync(path.join(dir, file), 'utf8'));
    await admin.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
    count++;
  }
  console.log(count ? `Done. ${count} migration(s) applied.` : 'Database is up to date.');
  await admin.end();
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
