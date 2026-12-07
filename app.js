const socket = io();

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

// Estado de la aplicación
let username = localStorage.getItem('vp_username') || ('Jugador' + Math.floor(100 + Math.random() * 900));
let allStreams = [];
let selectedCategory = 'Todos';
let selectedMode = 'screen';

let currentRoomId = null;
let isBroadcaster = false;
let localStream = null;
let facingMode = 'user';
let micEnabled = true;

// Conexiones WebRTC
const peerConnections = new Map(); // broadcaster: watcherId -> RTCPeerConnection
let viewerPeerConnection = null;   // viewer: RTCPeerConnection

// Elementos del DOM
const navUsername = document.getElementById('navUsername');
const viewHome = document.getElementById('viewHome');
const viewRoom = document.getElementById('viewRoom');
const streamsGrid = document.getElementById('streamsGrid');
const emptyState = document.getElementById('emptyState');

const videoPlayer = document.getElementById('videoPlayer');
const externalPlayer = document.getElementById('externalPlayer');
const floatingReactions = document.getElementById('floatingReactions');
const streamerControls = document.getElementById('streamerControls');
const roomViewerBadge = document.getElementById('roomViewerBadge');
const roomTitle = document.getElementById('roomTitle');
const roomMeta = document.getElementById('roomMeta');

const chatMessages = document.getElementById('chatMessages');
const chatForm = document.getElementById('chatForm');
const chatInput = document.getElementById('chatInput');

const modalGoLive = document.getElementById('modalGoLive');
const modalProfile = document.getElementById('modalProfile');
const goLiveError = document.getElementById('goLiveError');

navUsername.textContent = username;

// ==========================================
// NAVEGACIÓN Y DIRECTORIO
// ==========================================
function renderStreams() {
  const filtered = selectedCategory === 'Todos'
    ? allStreams
    : allStreams.filter(s => s.category === selectedCategory);

  streamsGrid.innerHTML = '';

  if (filtered.length === 0) {
    emptyState.classList.remove('hidden');
    return;
  }

  emptyState.classList.add('hidden');
  filtered.forEach(stream => {
    const card = document.createElement('div');
    card.className = 'stream-card';
    const icon = stream.mode === 'screen' ? '🎮' : (stream.mode === 'external' ? '📡' : '📱');
    card.innerHTML = `
      <div class="stream-thumb">
        <span>${icon}</span>
        <span class="badge-live">EN VIVO</span>
        <span class="badge-viewers">👁️ ${stream.viewerCount}</span>
      </div>
      <div class="stream-info">
        <div class="stream-title">${escapeHtml(stream.title)}</div>
        <div class="stream-meta">
          <span>${escapeHtml(stream.streamerName)}</span>
          <span>${escapeHtml(stream.category)}</span>
        </div>
      </div>
    `;
    card.addEventListener('click', () => joinRoomAsViewer(stream.id));
    streamsGrid.appendChild(card);
  });
}

document.querySelectorAll('.cat-pill').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.cat-pill').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedCategory = btn.dataset.cat;
    renderStreams();
  });
});

document.getElementById('btnRefresh').addEventListener('click', () => {
  socket.emit('get-streams');
});

document.getElementById('btnHome').addEventListener('click', () => {
  if (currentRoomId) leaveCurrentRoom();
});

// ==========================================
// MODAL PERFIL
// ==========================================
document.getElementById('btnProfile').addEventListener('click', () => {
  document.getElementById('inputUsername').value = username;
  modalProfile.classList.remove('hidden');
});

document.getElementById('btnCancelProfile').addEventListener('click', () => {
  modalProfile.classList.add('hidden');
});

document.getElementById('btnSaveProfile').addEventListener('click', () => {
  const val = document.getElementById('inputUsername').value.trim();
  if (val) {
    username = val.slice(0, 25);
    localStorage.setItem('vp_username', username);
    navUsername.textContent = username;
  }
  modalProfile.classList.add('hidden');
});

// ==========================================
// MODAL TRANSMITIR (GO LIVE)
// ==========================================
function openGoLiveModal() {
  goLiveError.classList.add('hidden');
  modalGoLive.classList.remove('hidden');
}

document.getElementById('btnOpenGoLive').addEventListener('click', openGoLiveModal);
document.getElementById('btnEmptyGoLive').addEventListener('click', openGoLiveModal);

document.getElementById('btnCancelGoLive').addEventListener('click', () => {
  modalGoLive.classList.add('hidden');
});

document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedMode = btn.dataset.mode;
    document.getElementById('modeInfoScreen').classList.toggle('hidden', selectedMode !== 'screen');
    document.getElementById('modeInfoCamera').classList.toggle('hidden', selectedMode !== 'camera');
    document.getElementById('modeInfoExternal').classList.toggle('hidden', selectedMode !== 'external');
    goLiveError.classList.add('hidden');
  });
});

document.getElementById('btnStartLive').addEventListener('click', async () => {
  const title = document.getElementById('inputTitle').value.trim() || `Directo de ${username}`;
  const category = document.getElementById('inputCategory').value;
  const externalUrl = document.getElementById('inputExternalUrl').value.trim();

  goLiveError.classList.add('hidden');

  if (selectedMode === 'external') {
    if (!externalUrl.startsWith('http')) {
      showGoLiveError('Ingresa un enlace válido que empiece con https://');
      return;
    }
    startRoomOnServer({ title, category, mode: 'external', externalUrl });
    return;
  }

  try {
    if (selectedMode === 'screen') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        showGoLiveError('Tu navegador móvil no permite capturar pantalla directamente. Usa "Cámara", "Stream Externo" o compila el APK nativo.');
        return;
      }
      localStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: true
      });
    } else {
      localStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode },
        audio: true
      });
    }

    // Si el usuario detiene la pantalla compartida desde la barra del sistema
    localStream.getVideoTracks()[0].onended = () => {
      if (isBroadcaster && currentRoomId) leaveCurrentRoom();
    };

    startRoomOnServer({ title, category, mode: selectedMode, externalUrl: '' });
  } catch (err) {
    showGoLiveError('No se pudo acceder a la pantalla o cámara: ' + err.message);
  }
});

function showGoLiveError(msg) {
  goLiveError.textContent = msg;
  goLiveError.classList.remove('hidden');
}

function startRoomOnServer(payload) {
  socket.emit('start-stream', { ...payload, streamerName: username }, (res) => {
    if (!res || !res.ok) {
      showGoLiveError('Error al iniciar la transmisión en el servidor.');
      return;
    }
    modalGoLive.classList.add('hidden');
    isBroadcaster = true;
    currentRoomId = res.roomId;
    openRoomUI(res.stream);

    if (res.stream.mode === 'external') {
      videoPlayer.classList.add('hidden');
      externalPlayer.classList.remove('hidden');
      externalPlayer.src = res.stream.externalUrl;
      document.getElementById('btnToggleMic').classList.add('hidden');
      document.getElementById('btnFlipCam').classList.add('hidden');
    } else {
      externalPlayer.classList.add('hidden');
      videoPlayer.classList.remove('hidden');
      videoPlayer.srcObject = localStream;
      videoPlayer.muted = true; // Evitar eco en el dispositivo del streamer
      document.getElementById('btnToggleMic').classList.remove('hidden');
      document.getElementById('btnFlipCam').classList.toggle('hidden', res.stream.mode !== 'camera');
    }
    streamerControls.classList.remove('hidden');
  });
}

// ==========================================
// CONTROLES DEL STREAMER
// ==========================================
document.getElementById('btnToggleMic').addEventListener('click', () => {
  if (!localStream) return;
  micEnabled = !micEnabled;
  localStream.getAudioTracks().forEach(t => t.enabled = micEnabled);
  document.getElementById('btnToggleMic').textContent = micEnabled ? '🎙️ Silenciar Mic' : '🔇 Activar Mic';
});

document.getElementById('btnFlipCam').addEventListener('click', async () => {
  if (!localStream || !isBroadcaster) return;
  facingMode = facingMode === 'user' ? 'environment' : 'user';
  try {
    const newStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode }, audio: true });
    const newVideoTrack = newStream.getVideoTracks()[0];
    const oldVideoTrack = localStream.getVideoTracks()[0];
    localStream.removeTrack(oldVideoTrack);
    oldVideoTrack.stop();
    localStream.addTrack(newVideoTrack);
    videoPlayer.srcObject = localStream;

    // Reemplazar track en todas las conexiones WebRTC activas
    peerConnections.forEach(pc => {
      const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender) sender.replaceTrack(newVideoTrack);
    });
  } catch (e) {
    alert('No se pudo cambiar de cámara.');
  }
});

document.getElementById('btnStopStream').addEventListener('click', leaveCurrentRoom);
document.getElementById('btnLeaveRoom').addEventListener('click', leaveCurrentRoom);

document.getElementById('btnShareLink').addEventListener('click', () => {
  const url = `${window.location.origin}/?watch=${currentRoomId}`;
  navigator.clipboard?.writeText(url).then(() => {
    alert('Enlace copiado: ' + url);
  }).catch(() => {
    prompt('Copia este enlace para compartir:', url);
  });
});

// ==========================================
// ESPECTADOR (UNIRSE A SALA)
// ==========================================
function joinRoomAsViewer(roomId) {
  socket.emit('join-stream', roomId, (res) => {
    if (!res || !res.ok) {
      alert(res?.error || 'No se pudo entrar a la transmisión.');
      socket.emit('get-streams');
      return;
    }
    isBroadcaster = false;
    currentRoomId = roomId;
    streamerControls.classList.add('hidden');
    openRoomUI(res.stream);

    if (res.stream.mode === 'external') {
      videoPlayer.classList.add('hidden');
      externalPlayer.classList.remove('hidden');
      externalPlayer.src = res.stream.externalUrl;
    } else {
      externalPlayer.classList.add('hidden');
      videoPlayer.classList.remove('hidden');
      videoPlayer.muted = false;
    }
  });
}

function openRoomUI(stream) {
  viewHome.classList.add('hidden');
  viewRoom.classList.remove('hidden');
  roomTitle.textContent = stream.title;
  roomMeta.textContent = `${stream.streamerName} · ${stream.category}`;
  roomViewerBadge.textContent = `● EN VIVO · ${stream.viewerCount} viendo`;
  chatMessages.innerHTML = '<div style="color:var(--text-muted); font-size:0.82rem;">Bienvenido al chat en vivo de VeloPlay.</div>';
}

function leaveCurrentRoom() {
  if (isBroadcaster && currentRoomId) {
    socket.emit('stop-stream', currentRoomId);
    peerConnections.forEach(pc => pc.close());
    peerConnections.clear();
    if (localStream) {
      localStream.getTracks().forEach(t => t.stop());
      localStream = null;
    }
  } else if (currentRoomId) {
    socket.emit('leave-stream', currentRoomId);
    if (viewerPeerConnection) {
      viewerPeerConnection.close();
      viewerPeerConnection = null;
    }
  }

  videoPlayer.srcObject = null;
  externalPlayer.src = '';
  currentRoomId = null;
  isBroadcaster = false;
  viewRoom.classList.add('hidden');
  viewHome.classList.remove('hidden');
  window.history.replaceState({}, '', '/');
  socket.emit('get-streams');
}

// ==========================================
// SEÑALIZACIÓN WEBRTC
// ==========================================
socket.on('watcher', async (watcherId) => {
  if (!isBroadcaster || !localStream) return;
  const pc = new RTCPeerConnection(rtcConfig);
  peerConnections.set(watcherId, pc);

  localStream.getTracks().forEach(track => pc.addTrack(track, localStream));

  pc.onicecandidate = (e) => {
    if (e.candidate) socket.emit('candidate', watcherId, e.candidate);
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit('offer', watcherId, pc.localDescription);
});

socket.on('offer', async (broadcasterId, description) => {
  if (viewerPeerConnection) viewerPeerConnection.close();
  viewerPeerConnection = new RTCPeerConnection(rtcConfig);

  viewerPeerConnection.ontrack = (e) => {
    videoPlayer.srcObject = e.streams[0];
    videoPlayer.play().catch(() => {});
  };

  viewerPeerConnection.onicecandidate = (e) => {
    if (e.candidate) socket.emit('candidate', broadcasterId, e.candidate);
  };

  await viewerPeerConnection.setRemoteDescription(description);
  const answer = await viewerPeerConnection.createAnswer();
  await viewerPeerConnection.setLocalDescription(answer);
  socket.emit('answer', broadcasterId, viewerPeerConnection.localDescription);
});

socket.on('answer', (watcherId, description) => {
  const pc = peerConnections.get(watcherId);
  if (pc) pc.setRemoteDescription(description);
});

socket.on('candidate', (senderId, candidate) => {
  const pc = isBroadcaster ? peerConnections.get(senderId) : viewerPeerConnection;
  if (pc) pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
});

socket.on('watcher-left', (watcherId) => {
  const pc = peerConnections.get(watcherId);
  if (pc) {
    pc.close();
    peerConnections.delete(watcherId);
  }
});

socket.on('stream-ended', () => {
  if (!isBroadcaster && currentRoomId) {
    alert('El streamer finalizó la transmisión.');
    leaveCurrentRoom();
  }
});

// ==========================================
// CHAT Y REACCIONES
// ==========================================
socket.on('streams-list', (list) => {
  allStreams = list;
  renderStreams();
});

socket.on('viewer-count', (count) => {
  roomViewerBadge.textContent = `● EN VIVO · ${count} viendo`;
});

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text || !currentRoomId) return;
  socket.emit('chat-message', { roomId: currentRoomId, user: username, text });
  chatInput.value = '';
});

socket.on('chat-message', (msg) => {
  const div = document.createElement('div');
  div.className = 'chat-msg';
  div.innerHTML = `<span class="chat-user ${msg.isStreamer ? 'streamer' : ''}">${escapeHtml(msg.user)}${msg.isStreamer ? ' (Live)' : ''}:</span><span>${escapeHtml(msg.text)}</span>`;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
});

document.querySelectorAll('.react-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (!currentRoomId) return;
    socket.emit('send-reaction', { roomId: currentRoomId, emoji: btn.dataset.emoji, user: username });
  });
});

socket.on('reaction', ({ emoji }) => {
  const el = document.createElement('div');
  el.className = 'float-emoji';
  el.textContent = emoji;
  el.style.left = (15 + Math.random() * 70) + '%';
  floatingReactions.appendChild(el);
  setTimeout(() => el.remove(), 2200);
});

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

// Auto-entrar si viene con enlace compartido (?watch=ID)
const params = new URLSearchParams(window.location.search);
if (params.get('watch')) {
  setTimeout(() => joinRoomAsViewer(params.get('watch')), 500);
}
