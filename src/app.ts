import 'dotenv/config';
import http from 'http';
import express, {
  type Express,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import cors from 'cors';
import { connectDB } from './config/connectDB';
import authRoutes from './routes/auth.routes';
import superAdminOrgRoutes from './routes/superadmin.organization.routes';
import userRoutes from './routes/user.routes';
import inventoryRoutes from './routes/inventory.routes';
import { initSocket } from './config/socket';  
import projectRoutes from './routes/project.routes';
import contractorRoutes from './routes/contractor.routes';
import taskRoutes from './routes/task.routes';
import invoiceRoutes from "./routes/invoice.routes";
import expenseRoutes from "./routes/expense.route";
import activityRoutes from "./routes/activity.route";
import notificationRoutes from "./routes/notification.route";
import dashboardRoutes from './routes/dashboard.routes';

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

// ========== ROUTES ==========
app.get('/', (_req: Request, res: Response) => {
  res.send('Construction API is Working...');
});

app.use('/api/auth', authRoutes);
app.use('/api/superadmin/organizations', superAdminOrgRoutes);
app.use('/api/users', userRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/contractors', contractorRoutes);

app.use("/api/expenses", expenseRoutes);
app.use('/api/tasks', taskRoutes);
app.use("/api/activity",activityRoutes)

app.use("/api/invoices", invoiceRoutes);


app.use("/api/notifications", notificationRoutes);
app.use("/api/dashboard", dashboardRoutes);
// 404 catch-all
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Route not found' });
});

// Global error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[Error]', err.stack);
  res.status(500).json({
    error:
      process.env.NODE_ENV === 'production'
        ? 'Internal server error'
        : err.message,
  });
});

async function start() {
  await connectDB();

  
  const server = http.createServer(app);

 
  initSocket(server);

  const port = Number(process.env.PORT) || 5000;
  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}`);
    console.log(`Socket.IO listening on the same port`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});