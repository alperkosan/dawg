/**
 * WebSocket routes for real-time collaboration
 */

import { FastifyInstance } from 'fastify';
import {
  joinSession,
  leaveSession,
  updateCursor,
  getSessionUsers,
} from '../services/collaboration.js';
import {
  registerConnection,
  unregisterConnection,
  broadcastToProject,
  sendToUser,
} from '../services/websocket-manager.js';
import { canAccessProject, canEditProject } from '../services/projects.js';
import { findUserById } from '../services/auth.js';
import { logger } from '../utils/logger.js';
import { JWTPayload } from '../middleware/auth.js';

interface WebSocketMessage {
  type: string;
  data?: any;
  timestamp?: number;
}

export async function registerWebSocketRoutes(server: FastifyInstance) {
  server.get('/ws', { websocket: true }, (socket) => {
    let userId: string | null = null;
    let projectId: string | null = null;
    let canEdit = false;
    
    // Authenticate WebSocket connection
    socket.on('message', async (message: Buffer) => {
      try {
        const msg: WebSocketMessage = JSON.parse(message.toString());
        
        // Handle connection
        if (msg.type === 'connect') {
          // Verify JWT token
          const token = msg.data?.token;
          if (!token) {
            socket.send(JSON.stringify({
              type: 'error',
              data: { message: 'Token required' },
            }));
            socket.close();
            return;
          }
          
          try {
            const claims = server.jwt.verify<JWTPayload>(token);
            const requestedProject = msg.data?.projectId;
            const refuse = (message: string) => {
              socket.send(JSON.stringify({ type: 'error', data: { message } }));
              socket.close();
            };

            if (!requestedProject) return refuse('Project ID required');
            if (!(await canAccessProject(claims.userId, requestedProject))) return refuse('Access denied');
            const user = await findUserById(claims.userId);
            if (!user) return refuse('Access denied');

            // Set only now: until here every other message is ignored
            canEdit = await canEditProject(claims.userId, requestedProject);
            const displayName = user.display_name || user.displayName;
            await joinSession(requestedProject, claims.userId, claims.username, displayName);
            userId = claims.userId;
            projectId = requestedProject as string;
            const username = claims.username;
            
            // Send connection success
            socket.send(JSON.stringify({
              type: 'connected',
              data: {
                userId,
                projectId,
                timestamp: Date.now(),
              },
            }));
            
            // Register WebSocket connection
            registerConnection(projectId, userId, socket);
            
            // Send current session users
            const users = getSessionUsers(projectId);
            sendToUser(projectId, userId, {
              type: 'session:users',
              data: {
                users: users.map(u => ({
                  userId: u.userId,
                  username: u.username,
                  displayName: u.displayName,
                  cursor: u.cursor,
                })),
              },
            });
            
            // Broadcast user joined to others
            broadcastToProject(projectId, {
              type: 'collaboration:user_joined',
              data: {
                userId,
                username,
                displayName,
                timestamp: Date.now(),
              },
            }, userId);
            
            logger.info(`WebSocket connected: user ${userId} to project ${projectId}`);
          } catch (error: any) {
            logger.error('WebSocket authentication failed', error);
            socket.send(JSON.stringify({
              type: 'error',
              data: { message: 'Authentication failed' },
            }));
            socket.close();
            return;
          }
          
          return;
        }
        
        // Only process messages after connection
        if (!userId || !projectId) {
          return;
        }
        
        // Handle cursor movement
        if (msg.type === 'collaboration:cursor_moved') {
          updateCursor(projectId, userId, msg.data?.cursor || {});
          
          // Broadcast to other users
          broadcastToProject(projectId, {
            type: 'collaboration:cursor_moved',
            data: {
              userId,
              cursor: msg.data?.cursor,
              timestamp: Date.now(),
            },
          }, userId);
          
          return;
        }
        
        // Handle project changes
        if (msg.type === 'collaboration:change') {
          // Validate change
          if (!canEdit || !msg.data?.change) {
            return;
          }
          
          // Broadcast to all users (including sender for confirmation)
          broadcastToProject(projectId, {
            type: 'collaboration:change',
            data: {
              userId,
              change: msg.data.change,
              timestamp: Date.now(),
            },
          });
          
          return;
        }
        
        // Handle ping (keep-alive)
        if (msg.type === 'ping') {
          socket.send(JSON.stringify({
            type: 'pong',
            timestamp: Date.now(),
          }));
          return;
        }
        
      } catch (error: any) {
        logger.error('WebSocket message error', error);
        socket.send(JSON.stringify({
          type: 'error',
          data: { message: 'Invalid message format' },
        }));
      }
    });
    
    // Handle disconnect
    socket.on('close', () => {
      if (userId && projectId) {
        leaveSession(projectId, userId);
        unregisterConnection(projectId, userId);
        
        // Broadcast user left
        broadcastToProject(projectId, {
          type: 'collaboration:user_left',
          data: {
            userId,
            timestamp: Date.now(),
          },
        }, userId);
        
        logger.info(`WebSocket disconnected: user ${userId} from project ${projectId}`);
      }
    });
    
    // Handle errors
    socket.on('error', (error: Error) => {
      logger.error('WebSocket error', error);
      if (userId && projectId) {
        leaveSession(projectId, userId);
        unregisterConnection(projectId, userId);
      }
    });
  });
}


