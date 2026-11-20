import { config } from 'dotenv';
import { resolveEnvFilePaths } from './config/resolve-env-files';

// A process started as production (PM2 pins NODE_ENV and PORT) stays production: a .env
// copied from the example says NODE_ENV=development, and letting it win would quietly turn
// on Swagger, drop Secure from the auth cookies and skip the production-only checks.
const startedAsProduction = process.env.NODE_ENV === 'production';
const pinned = startedAsProduction ? { NODE_ENV: 'production', PORT: process.env.PORT, API_HOST: process.env.API_HOST } : {};

/**
 * Runs before Nest loads ConfigModule / JwtModule. Later paths override earlier ones.
 */
for (const p of resolveEnvFilePaths(__dirname)) {
  config({ path: p, override: true });
}

for (const [key, value] of Object.entries(pinned)) {
  if (value !== undefined) process.env[key] = value;
}
