'use strict';

const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const { normalizeRemoteIp } = require('../utils/crypto-auth');

function createSyncHub(httpServer, options = {}) {
  const wsOpts = { server: httpServer, path: '/ws' };
  if (typeof options.verifyClient === 'function') {
    wsOpts.verifyClient = options.verifyClient;
  }

  const heartbeatMs = Math.max(100, Number(options.heartbeatMs || 30000));
  const wss = new WebSocketServer(wsOpts);
  const clients = new Set();

  wss.on('error', () => {});

  function sendJson(socket, data) {
    if (socket.readyState === 1) {
      socket.send(JSON.stringify(data));
    }
  }

  function broadcast(type, payload = {}, originClientId = null) {
    const envelope = {
      type,
      payload,
      originClientId,
      connectedClients: clients.size,
      timestamp: new Date().toISOString()
    };
    const serialized = JSON.stringify(envelope);
    for (const client of clients) {
      if (client.readyState === 1) {
        client.send(serialized);
      }
    }
  }

  const heartbeatTimer = setInterval(() => {
    for (const socket of clients) {
      if (socket.isAlive === false) {
        clients.delete(socket);
        try {
          socket.terminate();
        } catch (_err) {
          // Ignora erro de socket encerrado
        }
        continue;
      }
      socket.isAlive = false;
      try {
        socket.ping();
      } catch (_err) {
        // Ignora erro de ping em socket fechando
      }
    }
  }, heartbeatMs);
  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  wss.on('connection', (socket, req) => {
    const clientId = crypto.randomUUID();
    socket.clientId = clientId;
    socket.remoteIp = normalizeRemoteIp(req.socket?.remoteAddress || 'unknown');
    socket.connectedAt = new Date().toISOString();
    socket.isAlive = true;
    clients.add(socket);

    socket.on('pong', () => {
      socket.isAlive = true;
    });

    sendJson(socket, {
      type: 'sync:hello',
      clientId,
      connectedClients: clients.size,
      timestamp: new Date().toISOString()
    });

    broadcast('sync:clients', { connectedClients: clients.size, action: 'join', remoteIp: socket.remoteIp }, clientId);

    socket.on('message', (rawBuffer) => {
      try {
        const msg = JSON.parse(rawBuffer.toString('utf8'));
        if (msg && msg.type === 'ping') {
          socket.isAlive = true;
          sendJson(socket, { type: 'pong', timestamp: new Date().toISOString() });
        }
      } catch (_err) {
        // Ignora frames invalidos sem derrubar o hub LAN
      }
    });

    socket.on('close', () => {
      clients.delete(socket);
      broadcast('sync:clients', { connectedClients: clients.size, action: 'leave', remoteIp: socket.remoteIp }, clientId);
    });
  });

  function getConnectedCount() {
    return clients.size;
  }

  function getConnectedClients() {
    return Array.from(clients).map((socket) => ({
      clientId: socket.clientId,
      remoteIp: socket.remoteIp,
      connectedAt: socket.connectedAt
    }));
  }

  function close() {
    clearInterval(heartbeatTimer);
    for (const client of clients) {
      try {
        client.terminate();
      } catch (_err) {
        // Ignora erro de socket encerrado
      }
    }
    clients.clear();
    return new Promise((resolve) => wss.close(() => resolve()));
  }

  return {
    broadcast,
    getConnectedCount,
    getConnectedClients,
    close
  };
}

module.exports = {
  createSyncHub
};
