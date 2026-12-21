import { startServer } from './src/bootstrap.js';

const { port } = await startServer();
console.log(`Krikbuzz Live listening on http://localhost:${port}`);
