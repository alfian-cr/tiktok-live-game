'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');
const {
  TikTokLiveConnection,
  WebcastEvent,
  ControlEvent
} = require('tiktok-live-connector');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

const RECONNECT_CONFIG = {
  initialDelayMs: 3000,
  maxDelayMs: 30000,
  multiplier: 1.6,
  maxAttempts: 12
};

/**
 * Normalisasi username TikTok dari input mentah seperti "@nama", "nama",
 * atau URL penuh "https://www.tiktok.com/@nama/live".
 */
function normalizeUsername(rawInput) {
  if (typeof rawInput !== 'string') return '';
  let value = rawInput.trim();
  if (!value) return '';

  const urlMatch = value.match(/tiktok\.com\/@([a-zA-Z0-9._-]+)/i);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1].trim();
  }

  value = value.replace(/^@+/, '').split(/[/?#\s]/)[0] || '';
  return value.replace(/[^a-zA-Z0-9._-]/g, '');
}

/**
 * Mengambil data pengguna secara aman dari payload event tiktok-live-connector v2.
 */
function extractUser(data) {
  const userObj = (data && typeof data.user === 'object' && data.user) || {};
  const uniqueId =
    userObj.uniqueId ||
    userObj.displayId ||
    (data && data.uniqueId) ||
    'penonton';
  const nickname =
    userObj.nickname ||
    (data && data.nickname) ||
    uniqueId;

  let profilePictureUrl = '';
  if (typeof userObj.profilePictureUrl === 'string') {
    profilePictureUrl = userObj.profilePictureUrl;
  } else if (userObj.avatarThumb && Array.isArray(userObj.avatarThumb.urlList)) {
    profilePictureUrl = userObj.avatarThumb.urlList[0] || '';
  } else if (userObj.profilePicture && Array.isArray(userObj.profilePicture.urlList)) {
    profilePictureUrl = userObj.profilePicture.urlList[0] || '';
  } else if (data && typeof data.profilePictureUrl === 'string') {
    profilePictureUrl = data.profilePictureUrl;
  }

  return {
    username: String(uniqueId),
    nickname: String(nickname),
    profilePictureUrl
  };
}

/**
 * Membangun pesan error berbahasa Indonesia yang mudah dipahami.
 */
function formatTikTokError(err) {
  const raw = err && (err.message || String(err)) || 'Terjadi kesalahan tidak diketahui.';
  const lower = raw.toLowerCase();

  if (lower.includes('offline') || lower.includes('not live') || lower.includes('isn\'t online')) {
    return 'Akun tersebut sedang tidak LIVE di TikTok saat ini.';
  }
  if (lower.includes('not found') || lower.includes('user_not_found')) {
    return 'Username TikTok tidak ditemukan. Periksa kembali penulisan username.';
  }
  if (lower.includes('rate limit') || lower.includes('429')) {
    return 'Terlalu banyak percobaan koneksi. Tunggu beberapa saat sebelum mencoba lagi.';
  }
  if (lower.includes('enotfound') || lower.includes('eai_again') || lower.includes('network')) {
    return 'Koneksi internet tidak tersedia atau bermasalah.';
  }
  if (lower.includes('cancel')) {
    return 'Koneksi dibatalkan.';
  }
  return raw;
}

/**
 * Menjaga koneksi TikTok LIVE beserta auto-reconnect dan broadcast event ke WebSocket.
 */
class TikTokLiveManager {
  constructor(broadcastFn) {
    this.broadcast = broadcastFn;
    this.connection = null;
    this.currentUsername = '';
    this.status = 'disconnected';
    this.message = 'Belum terhubung ke TikTok LIVE.';
    this.roomId = '';
    this.viewerCount = 0;
    this.manualDisconnect = false;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.nextRetryAt = null;
    this.sessionToken = 0;
  }

  getStatusPayload() {
    return {
      type: 'tiktok_status',
      status: this.status,
      username: this.currentUsername,
      roomId: this.roomId,
      viewerCount: this.viewerCount,
      message: this.message,
      reconnectAttempts: this.reconnectAttempts,
      maxReconnectAttempts: RECONNECT_CONFIG.maxAttempts,
      nextRetryAt: this.nextRetryAt,
      timestamp: Date.now()
    };
  }

  emitStatus(status, message, extra = {}) {
    this.status = status;
    this.message = message;
    if (extra.roomId !== undefined) this.roomId = extra.roomId;
    if (extra.viewerCount !== undefined) this.viewerCount = extra.viewerCount;
    if (extra.nextRetryAt !== undefined) this.nextRetryAt = extra.nextRetryAt;
    this.broadcast(this.getStatusPayload());
  }

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.nextRetryAt = null;
  }

  async cleanupConnection() {
    const conn = this.connection;
    this.connection = null;
    if (!conn) return;

    try {
      conn.removeAllListeners();
    } catch (_) {
      // Abaikan error saat melepas listener
    }

    try {
      await conn.disconnect();
    } catch (_) {
      // Abaikan error saat menutup koneksi lama
    }
  }

  async connect(rawUsername, { isReconnect = false } = {}) {
    const username = normalizeUsername(rawUsername);
    if (!username) {
      this.emitStatus('error', 'Username TikTok tidak valid. Masukkan username tanpa spasi.');
      return;
    }

    this.clearReconnectTimer();
    this.manualDisconnect = false;

    if (!isReconnect) {
      this.reconnectAttempts = 0;
    }

    this.currentUsername = username;
    const token = ++this.sessionToken;

    await this.cleanupConnection();

    // Cek apakah sudah dibatalkan saat proses cleanup
    if (token !== this.sessionToken || this.manualDisconnect) {
      return;
    }

    this.emitStatus(
      isReconnect ? 'reconnecting' : 'connecting',
      isReconnect
        ? `Mencoba menghubungkan ulang ke @${username} (percobaan ${this.reconnectAttempts}/${RECONNECT_CONFIG.maxAttempts})...`
        : `Menghubungkan ke @${username}...`,
      { roomId: '', viewerCount: 0, nextRetryAt: null }
    );

    const connection = new TikTokLiveConnection(username, {
      processInitialData: false,
      fetchRoomInfoOnConnect: true,
      enableExtendedGiftInfo: false
    });
    this.connection = connection;

    this.registerConnectionEvents(connection, username, token);

    try {
      const state = await connection.connect();
      if (token !== this.sessionToken || this.manualDisconnect) {
        await this.cleanupConnection();
        return;
      }

      this.reconnectAttempts = 0;
      const roomId = (state && state.roomId) || connection.roomId || '';
      const initialViewers = Number(
        (state && state.roomInfo && (state.roomInfo.user_count || state.roomInfo.viewer_count)) || 0
      );

      this.emitStatus(
        'connected',
        `Terhubung ke LIVE @${username}.`,
        { roomId: String(roomId), viewerCount: initialViewers, nextRetryAt: null }
      );
      console.log(`[TikTok] Terhubung ke @${username} (Room ID: ${roomId || '-'})`);
    } catch (err) {
      if (token !== this.sessionToken || this.manualDisconnect) {
        return;
      }

      const friendly = formatTikTokError(err);
      console.error(`[TikTok] Gagal terhubung ke @${username}:`, friendly);
      await this.cleanupConnection();

      // Hanya auto-reconnect jika error bersifat sementara atau sebelumnya sudah terhubung/reconnecting
      const lower = String(friendly).toLowerCase();
      const isPermanent =
        lower.includes('tidak ditemukan') ||
        lower.includes('tidak valid') ||
        lower.includes('sedang tidak live');

      if (!isPermanent || isReconnect) {
        this.scheduleReconnect(friendly);
      } else {
        this.emitStatus('error', friendly, { roomId: '', viewerCount: 0 });
      }
    }
  }

  registerConnectionEvents(connection, username, token) {
    connection.on(ControlEvent.CONNECTED, (state) => {
      if (token !== this.sessionToken) return;
      const roomId = (state && state.roomId) || connection.roomId || this.roomId;
      this.reconnectAttempts = 0;
      this.emitStatus('connected', `Terhubung ke LIVE @${username}.`, {
        roomId: String(roomId || ''),
        nextRetryAt: null
      });
    });

    connection.on(ControlEvent.DISCONNECTED, () => {
      if (token !== this.sessionToken) return;
      console.warn(`[TikTok] Koneksi ke @${username} terputus.`);
      if (this.manualDisconnect) {
        this.emitStatus('disconnected', `Terputus dari @${username}.`, {
          roomId: '',
          viewerCount: 0
        });
      } else {
        this.scheduleReconnect(`Koneksi ke @${username} terputus.`);
      }
    });

    connection.on(ControlEvent.ERROR, (err) => {
      if (token !== this.sessionToken) return;
      const msg = formatTikTokError(err);
      console.error(`[TikTok] Error pada @${username}:`, msg);
      this.broadcast({
        type: 'server_log',
        level: 'warning',
        message: `TikTok: ${msg}`,
        timestamp: Date.now()
      });
    });

    // Event komentar real-time
    connection.on(WebcastEvent.CHAT, (data) => {
      if (token !== this.sessionToken) return;
      const user = extractUser(data);
      const comment = typeof (data && data.comment) === 'string'
        ? data.comment.trim()
        : '';

      if (!comment) return;

      this.broadcast({
        type: 'comment',
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        username: user.username,
        nickname: user.nickname,
        profilePictureUrl: user.profilePictureUrl,
        comment,
        timestamp: Date.now()
      });
    });

    // Event like real-time
    connection.on(WebcastEvent.LIKE, (data) => {
      if (token !== this.sessionToken) return;
      const user = extractUser(data);
      const likeCount = Number((data && (data.likeCount || data.totalLikeCount)) || 1);
      const totalLikeCount = Number((data && data.totalLikeCount) || 0);

      this.broadcast({
        type: 'like',
        username: user.username,
        nickname: user.nickname,
        likeCount: Number.isFinite(likeCount) ? likeCount : 1,
        totalLikeCount: Number.isFinite(totalLikeCount) ? totalLikeCount : 0,
        timestamp: Date.now()
      });
    });

    // Event gift real-time
    connection.on(WebcastEvent.GIFT, (data) => {
      if (token !== this.sessionToken) return;
      // Hindari dobel untuk gift streak yang masih berjalan
      const giftDetails = (data && data.giftDetails) || {};
      const giftType = giftDetails.giftType || (data && data.giftType);
      if (giftType === 1 && data && !data.repeatEnd) {
        return;
      }

      const user = extractUser(data);
      const giftName =
        (data && data.giftName) ||
        giftDetails.giftName ||
        (data && data.extendedGiftInfo && data.extendedGiftInfo.name) ||
        'Gift';
      const repeatCount = Number((data && data.repeatCount) || 1);
      const diamondCount = Number(
        (data && data.diamondCount) ||
        giftDetails.diamondCount ||
        (data && data.extendedGiftInfo && data.extendedGiftInfo.diamond_count) ||
        1
      );

      this.broadcast({
        type: 'gift',
        username: user.username,
        nickname: user.nickname,
        giftName: String(giftName),
        repeatCount: Number.isFinite(repeatCount) ? repeatCount : 1,
        diamondCount: Number.isFinite(diamondCount) ? diamondCount : 1,
        timestamp: Date.now()
      });
    });

    // Jumlah penonton real-time
    connection.on(WebcastEvent.ROOM_USER, (data) => {
      if (token !== this.sessionToken) return;
      const viewerCount = Number((data && data.viewerCount) || 0);
      if (!Number.isFinite(viewerCount)) return;
      this.viewerCount = viewerCount;
      this.broadcast({
        type: 'viewer_count',
        viewerCount,
        timestamp: Date.now()
      });
    });

    // Event saat penonton bergabung
    connection.on(WebcastEvent.MEMBER, (data) => {
      if (token !== this.sessionToken) return;
      const user = extractUser(data);
      this.broadcast({
        type: 'member',
        username: user.username,
        nickname: user.nickname,
        timestamp: Date.now()
      });
    });

    // Event saat siaran LIVE berakhir
    connection.on(WebcastEvent.STREAM_END, () => {
      if (token !== this.sessionToken) return;
      console.log(`[TikTok] Siaran LIVE @${username} telah berakhir.`);
      this.manualDisconnect = true;
      this.clearReconnectTimer();
      this.cleanupConnection();
      this.emitStatus('stream_ended', `Siaran LIVE @${username} telah berakhir.`, {
        roomId: '',
        viewerCount: 0
      });
    });
  }

  scheduleReconnect(reason) {
    if (this.manualDisconnect || !this.currentUsername) return;
    if (this.reconnectAttempts >= RECONNECT_CONFIG.maxAttempts) {
      this.emitStatus(
        'error',
        `${reason} Batas otomatis hubung ulang (${RECONNECT_CONFIG.maxAttempts}x) tercapai. Tekan Hubungkan untuk mencoba lagi.`,
        { nextRetryAt: null }
      );
      return;
    }

    this.reconnectAttempts += 1;
    const delay = Math.min(
      Math.round(
        RECONNECT_CONFIG.initialDelayMs *
          Math.pow(RECONNECT_CONFIG.multiplier, this.reconnectAttempts - 1)
      ),
      RECONNECT_CONFIG.maxDelayMs
    );
    const nextRetryAt = Date.now() + delay;
    const seconds = Math.ceil(delay / 1000);

    this.emitStatus(
      'reconnecting',
      `${reason} Mencoba ulang dalam ${seconds} detik (${this.reconnectAttempts}/${RECONNECT_CONFIG.maxAttempts})...`,
      { nextRetryAt }
    );

    this.clearReconnectTimer();
    this.nextRetryAt = nextRetryAt;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect || !this.currentUsername) return;
      this.connect(this.currentUsername, { isReconnect: true });
    }, delay);
  }

  async disconnect() {
    this.manualDisconnect = true;
    this.sessionToken += 1;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    const prevUser = this.currentUsername;
    await this.cleanupConnection();
    this.emitStatus(
      'disconnected',
      prevUser
        ? `Terputus dari @${prevUser}.`
        : 'Belum terhubung ke TikTok LIVE.',
      { roomId: '', viewerCount: 0, nextRetryAt: null }
    );
  }
}

/**
 * HTTP static file server sederhana tanpa framework berat.
 */
const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (reqUrl.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        uptime: Math.floor(process.uptime()),
        clients: wss.clients.size,
        tiktokStatus: tiktokManager.status,
        username: tiktokManager.currentUsername
      })
    );
    return;
  }

  let relativePath = decodeURIComponent(reqUrl.pathname);
  if (relativePath === '/') {
    relativePath = '/index.html';
  }

  const normalizedPath = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, normalizedPath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Akses ditolak');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('File tidak ditemukan');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60'
    });

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Gagal membaca file');
    });
    stream.pipe(res);
  });
});

/**
 * WebSocket server untuk komunikasi real-time server <-> browser Android.
 */
const wss = new WebSocketServer({ server });

function broadcast(payload) {
  const serialized = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(serialized);
      } catch (err) {
        console.error('[WS] Gagal mengirim pesan ke klien:', err.message);
      }
    }
  }
}

const tiktokManager = new TikTokLiveManager(broadcast);

wss.on('connection', (ws) => {
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  // Kirim status TikTok LIVE terkini begitu browser terhubung
  ws.send(JSON.stringify(tiktokManager.getStatusPayload()));

  ws.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch (_) {
      ws.send(
        JSON.stringify({
          type: 'server_log',
          level: 'warning',
          message: 'Format pesan WebSocket tidak valid.',
          timestamp: Date.now()
        })
      );
      return;
    }

    if (!message || typeof message.type !== 'string') return;

    switch (message.type) {
      case 'connect':
        tiktokManager.connect(message.username || '');
        break;
      case 'disconnect':
        tiktokManager.disconnect();
        break;
      case 'get_status':
        ws.send(JSON.stringify(tiktokManager.getStatusPayload()));
        break;
      case 'ping':
        ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        break;
      default:
        break;
    }
  });

  ws.on('error', (err) => {
    console.error('[WS] Error klien:', err.message);
  });
});

// Heartbeat untuk mendeteksi browser Android yang terputus diam-diam
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch (_) {
      // Abaikan error ping
    }
  }
}, 25000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

server.listen(PORT, HOST, () => {
  console.log('===============================================');
  console.log('  TIKTOK LIVE INTERACTIVE GAME SERVER AKTIF');
  console.log(`  Buka di browser Android: http://localhost:${PORT}`);
  console.log('  Tekan Ctrl + C untuk menghentikan server.');
  console.log('===============================================');

  // Opsional: hubungkan otomatis jika user mengisi env TIKTOK_USERNAME
  if (process.env.TIKTOK_USERNAME) {
    tiktokManager.connect(process.env.TIKTOK_USERNAME);
  }
});

// Penutupan bersih saat Termux mengirim SIGINT / SIGTERM
async function shutdown() {
  console.log('\n[Server] Menghentikan server...');
  clearInterval(heartbeatInterval);
  await tiktokManager.disconnect();
  wss.close(() => {
    server.close(() => {
      process.exit(0);
    });
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
