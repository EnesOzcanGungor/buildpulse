import { buildApp } from './app.js';
import { seedDemoDatabase } from './seed/demoSeed.js';

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '127.0.0.1';

async function main() {
  const { app, storage } = await buildApp({ logger: false });
  const seedInfo = await seedDemoDatabase(storage);

  await app.listen({ port, host });
  console.log(
    `[BuildPulse API] Çalışıyor: http://${host}:${port} | Depolama: ${storage.mode} | Demo satır: ${seedInfo.rowsInserted}`,
  );
}

main().catch((err) => {
  console.error('[BuildPulse API] Başlatma hatası:', err);
  process.exit(1);
});
