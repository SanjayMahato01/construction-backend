import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { parse } from 'cookie'; 
import { verifyToken } from '../utils/jwt'; 

let io: Server;

export const rooms = {
  org: (orgId: string) => `org:${orgId}`,
  user: (userId: string) => `user:${userId}`,
  project: (projectId: string) => `project:${projectId}`,
};

export function initSocket(httpServer: HttpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL?.split(',') ?? ['http://localhost:3000'],
      credentials: true,
    },
  });
   
  // ─── Auth Middleware ────────────────────────────────────────────────
  io.use(async (socket: Socket, next) => {
    try {
      // 1. Check handshake auth payload
      let token = socket.handshake.auth?.token;

      // 2. Check Bearer header (fallback)
      if (!token) {
        token = socket.handshake.headers?.authorization?.replace('Bearer ', '');
      }

      // 3. Check HTTP-Only Cookie (This is what your app uses)
      if (!token && socket.handshake.headers?.cookie) {
        const cookies = parse(socket.handshake.headers.cookie);
        token = cookies['token']; // Matches the COOKIE_NAME in authGuard
      }

      if (!token) {
        console.warn('[SOCKET AUTH] No token found');
        return next(new Error('Unauthorized'));
      }

      const payload = verifyToken(token);
      socket.data.userId = payload.userId;
      socket.data.organizationId = payload.organizationId;
      socket.data.role = payload.role;
      
      next();
    } catch (err) {
      console.error('[SOCKET AUTH] Invalid token:', err);
      next(new Error('Unauthorized'));
    }
  });

  // ─── Connection Handler ─────────────────────────────────────────────
  io.on('connection', (socket) => {
    const { userId, organizationId } = socket.data;

    console.log(`[SOCKET] Connected: ${socket.id} | User: ${userId} | Org: ${organizationId}`);

    if (!organizationId) {
      console.warn(`[SOCKET] ⚠️ No organizationId for user ${userId}. Skipping room join.`);
      return;
    }

    // Auto-join org + personal room
    socket.join(rooms.org(organizationId));
    socket.join(rooms.user(userId));

    console.log(`[SOCKET] Joined rooms: ${rooms.org(organizationId)}, ${rooms.user(userId)}`);

    // Client can explicitly join a project room
    socket.on('join:project', (projectId: string) => {
      socket.join(rooms.project(projectId));
      console.log(`[SOCKET] ${userId} joined project: ${projectId}`);
    });

    // Client can leave a project room
    socket.on('leave:project', (projectId: string) => {
      socket.leave(rooms.project(projectId));
      console.log(`[SOCKET] ${userId} left project: ${projectId}`);
    });

    socket.on('disconnect', (reason) => {
      console.log(`[SOCKET] Disconnected: ${socket.id} | Reason: ${reason}`);
    });
  });

  return io;
}

// Safe accessor used by services
export function getIO(): Server {
  if (!io) throw new Error('Socket.IO not initialized');
  return io;
}