import 'dotenv/config';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import cors from 'cors';
import { connectDB } from "./config/connectDB";
import authRoutes from './routes/auth.routes';
import superAdminOrgRoutes from './routes/superadmin.organization.routes';
import userRoutes from './routes/user.routes';

const app: Express = express();

app.use(
  cors({
    origin: process.env.FRONTEND_URL,
    credentials: true,
  })
);
app.use(morgan('combined'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// ==========  MIDDLEWARE  ==========

// ==========  ROUTES  ==========
app.get('/', (req: Request, res: Response) => {
  res.send('Construction API is Working...');
});

app.use('/api/auth', authRoutes);
app.use('/api/superadmin/organizations', superAdminOrgRoutes);
app.use('/api/users', userRoutes);
// 404 catch-all — keep last, after all routes
app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'Route not found' });
});

// Global error handler — must have 4 params and be registered last
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error('[Error]', err.stack);
  res.status(500).json({
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
  });
});

async function start() {
  await connectDB();
  const port = Number(process.env.PORT) || 5000;
  app.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

start();