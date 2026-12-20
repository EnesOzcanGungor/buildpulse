import { BuildPulseStorage } from '../db/storage.js';
import { seedDemoDatabase } from './demoSeed.js';

const storage = new BuildPulseStorage();
const result = await seedDemoDatabase(storage, { force: process.argv.includes('--force') });
console.log(
  result.seeded
    ? `Demo verisi oluşturuldu: ${result.rowsInserted} satır (project_id=${result.projectId})`
    : `Demo verisi zaten mevcut: ${result.rowsInserted} satır`,
);
storage.close();
