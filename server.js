import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './src/bootstrap.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(root, '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

const { port } = await startServer();
console.log(`Krikbuzz Live listening on http://localhost:${port}`);
