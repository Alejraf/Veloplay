const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

// Ruta de salud para servicios de monitoreo (como UptimeRobot)
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', activeStreams: streams.size });
});

// Registro en memoria de transmisiones activas
// roomId -> { id, title, category, streamerName, mode, externalUrl, broadcasterId, viewers: Set, startedAt }
const streams = new Map();

function getPublicStreamsList() {
  const list = [];
  for (const s of streams.values()) {
    list.push({
      id: s.id,
      title: s.title,
      category: s.category,
      streamerName: s.streamerName,
      mode: s.mode,
      externalUrl: s.externalUrl || '',
      viewerCount: s.viewers.size,
      startedAt: s.startedAt
    });
  }
  return list.sort((a, b) => b.viewerCount - a.viewerCount);
}

io.on('connection', (socket) => {
  // Enviar lista actual al conectar
  socket.emit('streams-list', getPublicStreamsList());

  socket.on('get-streams', () => {
    socket.emit('streams-list', getPublicStreamsList());
  });

  // Iniciar una transmisión
  socket.on('start-stream', (data, callback) => {
    const roomId = 'vp_' + Math.random().toString(36).substring(2, 9);
    const streamData = {
      id: roomId,
      title: (data.title || 'Transmisión en vivo').trim().slice(0, 80),
      category: (data.category || 'Juegos Móviles').trim().slice(0, 40),
      streamerName: (data.streamerName || 'Jugador').trim().slice(0, 30),
      mode: data.mode || 'camera', // 'screen' | 'camera' | 'external'
      externalUrl: (data.externalUrl || '').trim(),
      broadcasterId: socket.id,
      viewers: new Set(),
      startedAt: Date.now()
    };

    streams.set(roomId, streamData);
    socket.join(roomId);
    socket.data.broadcastingRoom = roomId;

    io.emit('streams-list', getPublicStreamsList());

    if (typeof callback === 'function') {
      callback({ ok: true, roomId, stream: {
        id: streamData.id,
        title: streamData.title,
        category: streamData.category,
        streamerName: streamData.streamerName,
        mode: streamData.mode,
        externalUrl: streamData.externalUrl,
        viewerCount: 0
      }});
    }
  });

  // Detener transmisión manualmente
  socket.on('stop-stream', (roomId) => {
    endStreamIfOwner(socket, roomId);
  });

  // Espectador entra a ver una sala
  socket.on('join-stream', (roomId, callback) => {
    const stream = streams.get(roomId);
    if (!stream) {
      if (typeof callback === 'function') callback({ ok: false, error: 'La transmisión ya terminó.' });
      return;
    }

    socket.join(roomId);
    socket.data.watchingRoom = roomId;
    stream.viewers.add(socket.id);

    // Notificar al broadcaster para iniciar conexión WebRTC (si no es externo)
    if (stream.mode !== 'external') {
      io.to(stream.broadcasterId).emit('watcher', socket.id);
    }

    io.to(roomId).emit('viewer-count', stream.viewers.size);
    io.emit('streams-list', getPublicStreamsList());

    if (typeof callback === 'function') {
      callback({
        ok: true,
        stream: {
          id: stream.id,
          title: stream.title,
          category: stream.category,
          streamerName: stream.streamerName,
          mode: stream.mode,
          externalUrl: stream.externalUrl,
          viewerCount: stream.viewers.size
        }
      });
    }
  });

  // Espectador sale de la sala
  socket.on('leave-stream', (roomId) => {
    removeViewerFromRoom(socket, roomId);
  });

  // Señalización WebRTC
  socket.on('offer', (watcherId, description) => {
    io.to(watcherId).emit('offer', socket.id, description);
  });

  socket.on('answer', (broadcasterId, description) => {
    io.to(broadcasterId).emit('answer', socket.id, description);
  });

  socket.on('candidate', (targetId, candidate) => {
    io.to(targetId).emit('candidate', socket.id, candidate);
  });

  // Chat en tiempo real
  socket.on('chat-message', ({ roomId, user, text }) => {
    if (!streams.has(roomId)) return;
    const cleanText = String(text || '').trim().slice(0, 300);
    if (!cleanText) return;
    const cleanUser = String(user || 'Invitado').trim().slice(0, 25);
    const stream = streams.get(roomId);
    const isStreamer = stream.broadcasterId === socket.id;

    io.to(roomId).emit('chat-message', {
      user: cleanUser,
      text: cleanText,
      isStreamer,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });
  });

  // Reacciones / Regalos flotantes
  socket.on('send-reaction', ({ roomId, emoji, user }) => {
    if (!streams.has(roomId)) return;
    const allowed = ['🔥', '❤️', '⚡', '💎', '🎮'];
    const safeEmoji = allowed.includes(emoji) ? emoji : '❤️';
    io.to(roomId).emit('reaction', {
      emoji: safeEmoji,
      user: String(user || 'Fan').slice(0, 20)
    });
  });

  // Desconexión
  socket.on('disconnect', () => {
    if (socket.data.broadcastingRoom) {
      endStreamIfOwner(socket, socket.data.broadcastingRoom);
    }
    if (socket.data.watchingRoom) {
      removeViewerFromRoom(socket, socket.data.watchingRoom);
    }
  });
});

function removeViewerFromRoom(socket, roomId) {
  const stream = streams.get(roomId);
  if (!stream) return;
  if (stream.viewers.delete(socket.id)) {
    socket.leave(roomId);
    io.to(stream.broadcasterId).emit('watcher-left', socket.id);
    io.to(roomId).emit('viewer-count', stream.viewers.size);
    io.emit('streams-list', getPublicStreamsList());
  }
  if (socket.data.watchingRoom === roomId) {
    socket.data.watchingRoom = null;
  }
}

function endStreamIfOwner(socket, roomId) {
  const stream = streams.get(roomId);
  if (!stream || stream.broadcasterId !== socket.id) return;
  io.to(roomId).emit('stream-ended');
  streams.delete(roomId);
  socket.leave(roomId);
  socket.data.broadcastingRoom = null;
  io.emit('streams-list', getPublicStreamsList());
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`VeloPlay corriendo en puerto ${PORT}`);
});
