import fs from 'node:fs';
import path from 'node:path';
import { makeProviders } from './lib/providers.js';
import { Router } from './lib/router.js';
import { Store } from './lib/store.js';
import { createApp } from './lib/app.js';

const envFile = path.join(import.meta.dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const store = new Store(process.env.HUB_DATA || path.join(import.meta.dirname, 'data'));
const router = new Router(makeProviders(process.env), store, { allowPaid: process.env.ALLOW_PAID === '1' });
const port = Number(process.env.PORT) || 4141;

// 127.0.0.1 keeps it on this computer: nothing else on the network can open it.
createApp({ store, router }).listen(port, '127.0.0.1', () => console.log(`Hub is at http://localhost:${port}`));
