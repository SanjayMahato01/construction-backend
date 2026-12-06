import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'migrations',
    seed: 'tsx src/prisma/seed.ts',  
  },
  engine: 'classic',
  datasource: {
    url: env('DATABASE_URL'),
  },
});