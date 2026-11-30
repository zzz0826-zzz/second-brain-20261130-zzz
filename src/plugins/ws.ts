import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import fp from 'fastify-plugin';
import { WebSocket, WebSocketServer } from 'ws';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { resolveSession } from '../services/auth';
import { COOKIE_NAME } from './auth';

declare module 'fastify' {
  interface FastifyInstance {
    broadcastChange(userId: string, change: Record<string, unknown>): void;
  }
}

type Socket = WebSocket & { userId?: string; alive?: boolean };

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function envelope(type: string, payload: Record<string, unknown>) {
  return JSON.stringify({ type, id: randomUUID(), ts: new Date().toISOString(), payload });
}

export const wsPlugin = fp<{ db: AppDb; config: Config }>(async (app, opts) => {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, Set<Socket>>();
  const HEARTBEAT_MS = 30_000;

  app.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    const ctx = token ? resolveSession(opts.db, token) : null;
    if (!ctx) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client = ws as Socket;
      client.userId = ctx.user.id;
      client.alive = true;
      wss.emit('connection', client, req);
    });
  });

  wss.on('connection', (raw) => {
    const ws = raw as Socket;
    const userId = ws.userId!;
    let room = rooms.get(userId);
    if (!room) {
      room = new Set();
      rooms.set(userId, room);
    }
    room.add(ws);

    ws.on('pong', () => {
      ws.alive = true;
    });
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as { type?: string; id?: string };
        if (msg.type === 'ping') {
          ws.alive = true;
          ws.send(JSON.stringify({ type: 'pong', id: msg.id ?? null, ts: new Date().toISOString(), payload: {} }));
        }
      } catch {
        // 非法消息直接忽略，不影响连接
      }
    });
    const leave = () => {
      const set = rooms.get(userId);
      if (!set) return;
      set.delete(ws);
      if (!set.size) rooms.delete(userId);
    };
    ws.on('close', leave);
    ws.on('error', leave);
    ws.send(envelope('ready', { serverTime: new Date().toISOString(), userId }));
  });

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const ws of room) {
        if (ws.alive === false) {
          ws.terminate();
          continue;
        }
        ws.alive = false;
        ws.ping();
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  app.decorate('broadcastChange', (userId: string, change: Record<string, unknown>) => {
    const room = rooms.get(userId);
    if (!room) return;
    const message = envelope('change', change);
    for (const ws of room) {
      if (ws.readyState === WebSocket.OPEN) ws.send(message);
    }
  });

  app.addHook('onClose', async () => {
    clearInterval(heartbeat);
    wss.close();
    for (const room of rooms.values()) {
      for (const ws of room) ws.close();
    }
    rooms.clear();
  });
}, { name: 'wb-ws' });
