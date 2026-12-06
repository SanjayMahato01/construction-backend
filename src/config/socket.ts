import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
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

  // Auth middleware — validate JWT on connection
  io.use(async (socket: Socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.replace('Bearer ', '');
      if (!token) return next(new Error('Unauthorized'));

      const payload = verifyToken(token); // { userId, organizationId, role }
      socket.data.userId = payload.userId;
      socket.data.organizationId = payload.organizationId;
      socket.data.role = payload.role;
      next();
    } catch (err) {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, organizationId } = socket.data;

    // auto-join org + personal room
    socket.join(rooms.org(organizationId));
    socket.join(rooms.user(userId));

    // client can explicitly join a project room to receive project-scoped events
    socket.on('join:project', (projectId: string) => {
      socket.join(rooms.project(projectId));
    });

    socket.on('leave:project', (projectId: string) => {
      socket.leave(rooms.project(projectId));
    });

    socket.on('disconnect', () => {
      // optional cleanup
    });
  });

  return io;
}

// safe accessor used by services
export function getIO(): Server {
  if (!io) throw new Error('Socket.IO not initialized');
  return io;
}