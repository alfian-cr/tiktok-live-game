'use strict';

/**
 * Klasifikasi komentar TikTok LIVE menjadi aksi game secara real-time.
 */
function classifyComment(rawText) {
  const lower = String(rawText || '').toLowerCase();

  if (/\b(bom|boom|ledak|serang|attack|ult|ulti)\b/.test(lower)) {
    return { kind: 'boom', label: 'BOM', power: 12 };
  }
  if (/\b(merah|red|api|fire|panas|kiri|1)\b/.test(lower)) {
    return { kind: 'red', label: 'MERAH', power: 10 };
  }
  if (/\b(biru|blue|es|ice|dingin|kanan|2)\b/.test(lower)) {
    return { kind: 'blue', label: 'BIRU', power: 10 };
  }
  if (/\b(gas|go|lompat|jump|semangat|boost|turbo)\b/.test(lower)) {
    return { kind: 'boost', label: 'GAS', power: 6 };
  }
  return { kind: 'comment', label: '', power: 2 };
}

/**
 * Pengelola antrean Text-to-Speech Bahasa Indonesia.
 * Menjamin suara dibacakan satu per satu tanpa bertumpuk, termasuk
 * watchdog timer untuk menghindari bug SpeechSynthesis macet di Android Chrome.
 */
class TTSQueueManager {
  constructor(onStateChange) {
    this.onStateChange = onStateChange;
    this.supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
    this.enabled = true;
    this.commandsOnly = false;
    this.queue = [];
    this.maxQueue = 20;
    this.isSpeaking = false;
    this.currentText = '';
    this.lastFingerprint = '';
    this.lastFingerprintAt = 0;
    this.selectedVoice = null;
    this.watchdogTimer = null;

    if (this.supported) {
      this.refreshVoices();
      if (typeof window.speechSynthesis.onvoiceschanged !== 'undefined') {
        window.speechSynthesis.onvoiceschanged = () => this.refreshVoices();
      }
    }

    this.notify();
  }

  refreshVoices() {
    if (!this.supported) return;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return;

    this.selectedVoice =
      voices.find((v) => v.lang && v.lang.toLowerCase() === 'id-id') ||
      voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('id')) ||
      voices.find((v) => v.name && v.name.toLowerCase().includes('indonesia')) ||
      voices[0] ||
      null;
  }

  /**
   * Wajib dipanggil dari interaksi tombol pengguna agar browser Android
   * mengizinkan pemutaran suara otomatis.
   */
  unlockAudio() {
    if (!this.supported) {
      this.notify('Browser ini tidak mendukung Text-to-Speech.');
      return;
    }
    this.refreshVoices();
    try {
      window.speechSynthesis.cancel();
      const test = new SpeechSynthesisUtterance('Audio suara bahasa Indonesia aktif.');
      test.lang = 'id-ID';
      if (this.selectedVoice) test.voice = this.selectedVoice;
      test.rate = 1.05;
      test.volume = 1;
      test.onend = () => this.notify('Audio aktif dan siap membaca komentar.');
      test.onerror = () => this.notify('Gagal memutar audio TTS. Cek izin suara browser Android.');
      window.speechSynthesis.speak(test);
    } catch (_) {
      this.notify('Tidak dapat mengaktifkan suara di browser ini.');
    }
  }

  setEnabled(value) {
    this.enabled = Boolean(value);
    if (!this.enabled) {
      this.stopCurrent();
    } else {
      this.processNext();
    }
    this.notify();
  }

  toggleEnabled() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  toggleMode() {
    this.commandsOnly = !this.commandsOnly;
    this.notify();
    return this.commandsOnly;
  }

  enqueue(text, { isCommand = false, priority = false } = {}) {
    if (!this.supported || !this.enabled) return;
    if (this.commandsOnly && !isCommand && !priority) return;

    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;

    // Potong teks terlalu panjang agar antrean tetap cepat
    const speechText = clean.length > 140 ? `${clean.slice(0, 140)}` : clean;

    // Cegah duplikasi spam beruntun dalam 2,5 detik
    const now = Date.now();
    const fingerprint = speechText.toLowerCase();
    if (fingerprint === this.lastFingerprint && now - this.lastFingerprintAt < 2500) {
      return;
    }
    this.lastFingerprint = fingerprint;
    this.lastFingerprintAt = now;

    if (priority) {
      this.queue.unshift(speechText);
    } else {
      this.queue.push(speechText);
    }

    // Batasi ukuran antrean agar tidak ketinggalan jauh saat live ramai
    while (this.queue.length > this.maxQueue) {
      this.queue.shift();
    }

    this.notify();
    this.processNext();
  }

  clearWatchdog() {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  processNext() {
    if (!this.supported || !this.enabled || this.isSpeaking) return;
    if (this.queue.length === 0) {
      this.currentText = '';
      this.notify();
      return;
    }

    const nextText = this.queue.shift();
    this.isSpeaking = true;
    this.currentText = nextText;
    this.notify();

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      this.clearWatchdog();
      this.isSpeaking = false;
      this.currentText = '';
      this.notify();
      setTimeout(() => this.processNext(), 140);
    };

    try {
      const utterance = new SpeechSynthesisUtterance(nextText);
      utterance.lang = 'id-ID';
      if (this.selectedVoice) utterance.voice = this.selectedVoice;
      utterance.rate = 1.06;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;

      utterance.onend = finish;
      utterance.onerror = finish;

      // Pengaman jika browser Android tidak memanggil onend
      const timeoutMs = Math.max(4500, Math.min(14000, nextText.length * 130));
      this.watchdogTimer = setTimeout(() => {
        try {
          window.speechSynthesis.cancel();
        } catch (_) {
          // Abaikan
        }
        finish();
      }, timeoutMs);

      window.speechSynthesis.speak(utterance);
    } catch (_) {
      finish();
    }
  }

  stopCurrent() {
    this.clearWatchdog();
    this.isSpeaking = false;
    this.currentText = '';
    if (this.supported) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {
        // Abaikan
      }
    }
    this.notify();
  }

  skip() {
    this.stopCurrent();
    setTimeout(() => this.processNext(), 80);
  }

  clearQueue() {
    this.queue = [];
    this.stopCurrent();
    this.notify('Antrean suara dibersihkan.');
  }

  notify(customMessage) {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({
        supported: this.supported,
        enabled: this.enabled,
        commandsOnly: this.commandsOnly,
        isSpeaking: this.isSpeaking,
        currentText: this.currentText,
        queueLength: this.queue.length,
        customMessage: customMessage || ''
      });
    }
  }
}

/**
 * Engine Arena Game HTML5 Canvas (Tim Merah vs Tim Biru + Efek Komentar).
 */
class ArenaGame {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks || {};

    this.width = 640;
    this.height = 260;
    this.dpr = 1;

    this.redScore = 0;
    this.blueScore = 0;
    this.redWins = 0;
    this.blueWins = 0;
    this.round = 1;

    // Posisi tarik tambang: 0 = Tim Biru menang, 100 = Tim Merah menang, 50 = seimbang
    this.battlePos = 50;
    this.targetBattlePos = 50;

    this.roundLocked = false;
    this.roundResetTimer = null;
    this.shakeAmount = 0;
    this.corePulse = 0;

    this.projectiles = [];
    this.particles = [];
    this.rings = [];
    this.floatingTexts = [];
    this.stars = [];

    this.initStars();
    this.resize();
    window.addEventListener('resize', () => this.resize());

    this.lastTime = performance.now();
    this.loop = (now) => this.tick(now);
    requestAnimationFrame(this.loop);
  }

  initStars() {
    this.stars = [];
    for (let i = 0; i < 36; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.8 + Math.random() * 1.8,
        speed: 0.008 + Math.random() * 0.02,
        alpha: 0.2 + Math.random() * 0.55
      });
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  emitScore() {
    if (typeof this.callbacks.onScoreUpdate === 'function') {
      this.callbacks.onScoreUpdate({
        redScore: this.redScore,
        blueScore: this.blueScore,
        redWins: this.redWins,
        blueWins: this.blueWins,
        round: this.round,
        battlePos: this.targetBattlePos
      });
    }
  }

  handleComment(username, comment, action) {
    const safeUser = username.length > 16 ? `${username.slice(0, 15)}…` : username;
    const coreX = this.width * (this.battlePos / 100);
    const coreY = this.height * 0.52;

    if (action.kind === 'red') {
      this.redScore += action.power;
      this.pushBattle(4.5);
      this.spawnProjectile('red', safeUser, action.label);
      this.callbacks.onActionText?.(`@${username} menyerang dengan TIM MERAH (+${action.power})`);
    } else if (action.kind === 'blue') {
      this.blueScore += action.power;
      this.pushBattle(-4.5);
      this.spawnProjectile('blue', safeUser, action.label);
      this.callbacks.onActionText?.(`@${username} menyerang dengan TIM BIRU (+${action.power})`);
    } else if (action.kind === 'boom') {
      this.shakeAmount = Math.max(this.shakeAmount, 10);
      this.corePulse = 1;
      this.spawnRing(coreX, coreY, '#f59e0b', 115);
      this.spawnParticles(coreX, coreY, '#f59e0b', 22, 4.4);
      this.spawnFloatingText(coreX, coreY - 26, `BOOM! @${safeUser}`, '#fde68a', 15);
      // Ledakan memberi dorongan kecil sesuai tim yang sedang tertinggal
      if (this.targetBattlePos < 50) {
        this.redScore += action.power;
        this.pushBattle(3);
      } else {
        this.blueScore += action.power;
        this.pushBattle(-3);
      }
      this.callbacks.onActionText?.(`@${username} memicu ledakan BOM!`);
    } else if (action.kind === 'boost') {
      this.corePulse = 0.8;
      this.spawnRing(coreX, coreY, '#22c55e', 80);
      this.spawnParticles(coreX, coreY, '#4ade80', 14, 3.2);
      this.spawnFloatingText(coreX, coreY - 22, `GAS! @${safeUser}`, '#86efac', 14);
      this.callbacks.onActionText?.(`@${username} memberi energi semangat!`);
    } else {
      // Komentar biasa tetap memicu meteor visual agar semua penonton terasa terlibat
      const x = this.width * (0.18 + Math.random() * 0.64);
      const y = this.height * (0.28 + Math.random() * 0.44);
      const shortText = comment.length > 22 ? `${comment.slice(0, 21)}…` : comment;
      this.spawnParticles(x, y, '#cbd5e1', 7, 2.0);
      this.spawnFloatingText(x, y, `${safeUser}: ${shortText}`, '#e2e8f0', 12);
      this.callbacks.onActionText?.(`@${username}: "${shortText}"`);
    }

    this.emitScore();
  }

  handleLike(username, likeCount) {
    const amount = Math.min(Math.max(likeCount, 1), 15);
    const x = this.width * (0.2 + Math.random() * 0.6);
    const y = this.height * (0.35 + Math.random() * 0.4);
    this.spawnParticles(x, y, '#fb7185', Math.min(8, Math.ceil(amount / 2)), 2.4);
    if (amount >= 5) {
      this.spawnFloatingText(x, y, `♥ +${amount} @${username.slice(0, 12)}`, '#fda4af', 11);
    }
  }

  handleGift(username, giftName, repeatCount, diamondCount) {
    const bonus = Math.min(40, Math.max(8, repeatCount * Math.max(1, Math.min(diamondCount, 10)) * 2));
    const coreX = this.width * (this.battlePos / 100);
    const coreY = this.height * 0.52;
    this.shakeAmount = Math.max(this.shakeAmount, 9);
    this.spawnRing(coreX, coreY, '#e879f9', 120);
    this.spawnParticles(coreX, coreY, '#e879f9', 26, 4.2);
    this.spawnFloatingText(
      coreX,
      coreY - 30,
      `GIFT ${giftName} x${repeatCount} (@${username.slice(0, 12)})`,
      '#f5d0fe',
      13
    );
    // Gift memperkuat tim yang unggul atau menyeimbangkan arena
    this.redScore += Math.round(bonus / 2);
    this.blueScore += Math.round(bonus / 2);
    this.emitScore();
    this.callbacks.onActionText?.(`@${username} mengirim gift ${giftName} x${repeatCount}!`);
  }

  pushBattle(delta) {
    if (this.roundLocked) return;
    this.targetBattlePos = Math.max(0, Math.min(100, this.targetBattlePos + delta));

    if (this.targetBattlePos >= 100) {
      this.finishRound('MERAH');
    } else if (this.targetBattlePos <= 0) {
      this.finishRound('BIRU');
    }
  }

  finishRound(winner) {
    this.roundLocked = true;
    const color = winner === 'MERAH' ? '#ff3b6b' : '#00d4ff';

    if (winner === 'MERAH') {
      this.redWins += 1;
    } else {
      this.blueWins += 1;
    }

    // Kembang api kemenangan
    for (let i = 0; i < 4; i++) {
      const fx = this.width * (0.2 + i * 0.2);
      const fy = this.height * (0.25 + (i % 2) * 0.25);
      this.spawnParticles(fx, fy, color, 24, 5.0);
      this.spawnRing(fx, fy, color, 90);
    }

    this.emitScore();
    if (typeof this.callbacks.onRoundWin === 'function') {
      this.callbacks.onRoundWin(winner, this.round);
    }

    clearTimeout(this.roundResetTimer);
    this.roundResetTimer = setTimeout(() => {
      this.round += 1;
      this.targetBattlePos = 50;
      this.battlePos = 50;
      this.roundLocked = false;
      this.emitScore();
      if (typeof this.callbacks.onRoundStart === 'function') {
        this.callbacks.onRoundStart(this.round);
      }
    }, 3500);
  }

  resetAll() {
    clearTimeout(this.roundResetTimer);
    this.redScore = 0;
    this.blueScore = 0;
    this.redWins = 0;
    this.blueWins = 0;
    this.round = 1;
    this.battlePos = 50;
    this.targetBattlePos = 50;
    this.roundLocked = false;
    this.projectiles = [];
    this.particles = [];
    this.rings = [];
    this.floatingTexts = [];
    this.emitScore();
    if (typeof this.callbacks.onRoundStart === 'function') {
      this.callbacks.onRoundStart(this.round);
    }
    this.callbacks.onActionText?.('Skor arena telah direset.');
  }

  spawnProjectile(team, username, label) {
    const isRed = team === 'red';
    const startX = isRed ? 24 : this.width - 24;
    const startY = this.height * (0.24 + Math.random() * 0.56);
    const targetX = this.width * (this.battlePos / 100);
    const targetY = this.height * 0.52;

    this.projectiles.push({
      x: startX,
      y: startY,
      targetX,
      targetY,
      color: isRed ? '#ff3b6b' : '#00d4ff',
      radius: 9,
      speed: 360 + Math.random() * 90,
      label: username,
      tag: label
    });
  }

  spawnParticles(x, y, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const vel = (0.35 + Math.random() * 0.85) * speed * 60;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * vel,
        vy: Math.sin(angle) * vel,
        radius: 2 + Math.random() * 3.5,
        color,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9
      });
    }
  }

  spawnRing(x, y, color, maxRadius) {
    this.rings.push({
      x,
      y,
      color,
      radius: 12,
      maxRadius,
      alpha: 0.95
    });
  }

  spawnFloatingText(x, y, text, color, size = 13) {
    this.floatingTexts.push({
      x: Math.max(58, Math.min(this.width - 58, x)),
      y: Math.max(24, Math.min(this.height - 20, y)),
      text,
      color,
      size,
      life: 1.8,
      maxLife: 1.8
    });
    if (this.floatingTexts.length > 18) {
      this.floatingTexts.shift();
    }
  }

  tick(now) {
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    this.update(dt);
    this.render(now);

    requestAnimationFrame(this.loop);
  }

  update(dt) {
    // Haluskan pergerakan posisi tarik tambang
    this.battlePos += (this.targetBattlePos - this.battlePos) * Math.min(1, dt * 8);
    this.corePulse = Math.max(0, this.corePulse - dt * 2.5);
    this.shakeAmount = Math.max(0, this.shakeAmount - dt * 28);

    const coreX = this.width * (this.battlePos / 100);
    const coreY = this.height * 0.52;

    for (let i = this.stars.length - 1; i >= 0; i--) {
      this.stars[i].y += this.stars[i].speed * dt;
      if (this.stars[i].y > 1) this.stars[i].y = 0;
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.targetX = coreX;
      p.targetY = coreY;
      const dx = p.targetX - p.x;
      const dy = p.targetY - p.y;
      const dist = Math.hypot(dx, dy);

      if (dist < 18) {
        this.spawnParticles(coreX, coreY, p.color, 12, 3.0);
        this.spawnRing(coreX, coreY, p.color, 56);
        this.spawnFloatingText(coreX, coreY - 24, `@${p.label}`, p.color, 12);
        this.corePulse = Math.max(this.corePulse, 0.75);
        this.shakeAmount = Math.max(this.shakeAmount, 3.8);
        this.projectiles.splice(i, 1);
        continue;
      }

      const step = p.speed * dt;
      p.x += (dx / dist) * step;
      p.y += (dy / dist) * step;
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
      pt.life -= dt;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.radius += (r.maxRadius - r.radius) * Math.min(1, dt * 6);
      r.alpha -= dt * 1.45;
      if (r.alpha <= 0) this.rings.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.y -= 26 * dt;
      ft.life -= dt;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  render(now) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.save();
    if (this.shakeAmount > 0.2) {
      const sx = (Math.random() - 0.5) * this.shakeAmount;
      const sy = (Math.random() - 0.5) * this.shakeAmount;
      ctx.translate(sx, sy);
    }

    // Latar belakang arena gradien Merah vs Biru
    const bgGrad = ctx.createLinearGradient(0, 0, w, 0);
    bgGrad.addColorStop(0, '#2a0918');
    bgGrad.addColorStop(0.5, '#090e1c');
    bgGrad.addColorStop(1, '#062133');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Bintang bergerak
    for (const s of this.stars) {
      ctx.fillStyle = `rgba(226, 232, 240, ${s.alpha})`;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Garis tengah & lintasan arena
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(w / 2, 16);
    ctx.lineTo(w / 2, h - 16);
    ctx.stroke();
    ctx.setLineDash([]);

    const coreX = w * (this.battlePos / 100);
    const coreY = h * 0.52;

    // Tali energi antara basis Merah dan Biru
    ctx.strokeStyle = 'rgba(255, 59, 107, 0.45)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(22, coreY);
    ctx.lineTo(coreX, coreY);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(0, 212, 255, 0.45)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(w - 22, coreY);
    ctx.lineTo(coreX, coreY);
    ctx.stroke();

    // Pilar basis Tim Merah & Tim Biru
    this.drawBase(22, coreY, '#ff3b6b', 'M');
    this.drawBase(w - 22, coreY, '#00d4ff', 'B');

    // Ring efek ledakan
    for (const r of this.rings) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, r.alpha);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Inti energi (Bola Tarik Tambang)
    const pulse = Math.sin(now * 0.006) * 2.5 + this.corePulse * 10;
    const coreRadius = 22 + pulse;
    const coreGrad = ctx.createRadialGradient(coreX, coreY, 4, coreX, coreY, coreRadius * 1.4);
    if (this.battlePos > 53) {
      coreGrad.addColorStop(0, '#fff');
      coreGrad.addColorStop(0.45, '#ff3b6b');
      coreGrad.addColorStop(1, 'rgba(255, 59, 107, 0)');
    } else if (this.battlePos < 47) {
      coreGrad.addColorStop(0, '#fff');
      coreGrad.addColorStop(0.45, '#00d4ff');
      coreGrad.addColorStop(1, 'rgba(0, 212, 255, 0)');
    } else {
      coreGrad.addColorStop(0, '#fff');
      coreGrad.addColorStop(0.5, '#fde68a');
      coreGrad.addColorStop(1, 'rgba(253, 230, 138, 0)');
    }

    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(coreX, coreY, coreRadius * 1.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(coreX, coreY, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(this.battlePos)}%`, coreX, coreY);

    // Proyektil serangan komentar
    for (const p of this.projectiles) {
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.label, p.x, p.y - 14);
    }

    // Partikel
    for (const pt of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Teks mengambang
    for (const ft of this.floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
      ctx.font = `bold ${ft.size}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(2, 6, 23, 0.75)';
      ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }

    ctx.restore();
  }

  drawBase(x, y, color, letter) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#070b14';
    ctx.font = '900 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(letter, x, y + 0.5);
  }
}

/**
 * Klien WebSocket dengan auto-reconnect menuju server Node.js lokal.
 */
class LiveSocketClient {
  constructor(handlers) {
    this.handlers = handlers;
    this.ws = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.manualClose = false;
  }

  getUrl() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}`;
  }

  connect() {
    clearTimeout(this.reconnectTimer);
    this.manualClose = false;
    this.handlers.onWsStatus?.('connecting', 'WS: Menghubungkan');

    let socket;
    try {
      socket = new WebSocket(this.getUrl());
    } catch (_) {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempts = 0;
      this.handlers.onWsStatus?.('connected', 'WS: Terhubung');
      this.send({ type: 'get_status' });
    };

    socket.onmessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (_) {
        return;
      }
      this.handlers.onMessage?.(data);
    };

    socket.onclose = () => {
      this.handlers.onWsStatus?.('disconnected', 'WS: Terputus');
      if (!this.manualClose) {
        this.scheduleReconnect();
      }
    };

    socket.onerror = () => {
      // onclose akan otomatis menangani jadwal hubung ulang
    };
  }

  scheduleReconnect() {
    this.reconnectAttempts += 1;
    const delay = Math.min(15000, 1500 * Math.pow(1.5, Math.min(this.reconnectAttempts, 6)));
    const seconds = Math.ceil(delay / 1000);
    this.handlers.onWsStatus?.('reconnecting', `WS: Ulang (${seconds}d)`);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }
}

/**
 * Inisialisasi UI & menghubungkan seluruh komponen tanpa fungsi palsu.
 */
document.addEventListener('DOMContentLoaded', () => {
  const els = {
    wsIndicator: document.getElementById('ws-indicator'),
    wsStatusText: document.getElementById('ws-status-text'),
    tiktokIndicator: document.getElementById('tiktok-indicator'),
    tiktokStatusText: document.getElementById('tiktok-status-text'),
    connectForm: document.getElementById('connect-form'),
    usernameInput: document.getElementById('username-input'),
    btnConnect: document.getElementById('btn-connect'),
    btnDisconnect: document.getElementById('btn-disconnect'),
    connectionMessage: document.getElementById('connection-message'),

    statViewers: document.getElementById('stat-viewers'),
    statComments: document.getElementById('stat-comments'),
    statRound: document.getElementById('stat-round'),
    statQueue: document.getElementById('stat-queue'),

    redScore: document.getElementById('red-score'),
    blueScore: document.getElementById('blue-score'),
    redWins: document.getElementById('red-wins'),
    blueWins: document.getElementById('blue-wins'),
    tugRedFill: document.getElementById('tug-red-fill'),
    tugMarker: document.getElementById('tug-marker'),
    winnerBanner: document.getElementById('winner-banner'),
    winnerTitle: document.getElementById('winner-title'),
    winnerSubtitle: document.getElementById('winner-subtitle'),
    lastActionText: document.getElementById('last-action-text'),
    btnResetGame: document.getElementById('btn-reset-game'),
    gameCanvas: document.getElementById('game-canvas'),

    ttsBadge: document.getElementById('tts-status-badge'),
    btnTtsToggle: document.getElementById('btn-tts-toggle'),
    btnTtsUnlock: document.getElementById('btn-tts-unlock'),
    btnTtsMode: document.getElementById('btn-tts-mode'),
    btnTtsSkip: document.getElementById('btn-tts-skip'),
    btnTtsClear: document.getElementById('btn-tts-clear'),
    ttsNowPlaying: document.getElementById('tts-now-playing'),

    commentFeed: document.getElementById('comment-feed'),
    feedEmpty: document.getElementById('feed-empty'),
    btnClearFeed: document.getElementById('btn-clear-feed')
  };

  let totalComments = 0;
  const MAX_FEED_ITEMS = 100;

  // Muat kembali username terakhir yang diketik pengguna (bukan data palsu)
  try {
    const savedUser = localStorage.getItem('tiktok_live_last_username');
    if (savedUser) {
      els.usernameInput.value = savedUser;
    }
  } catch (_) {
    // Abaikan jika penyimpanan dibatasi
  }

  function formatTime(timestamp) {
    return new Date(timestamp || Date.now()).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function setPillStatus(el, statusClass) {
    el.classList.remove(
      'status-connected',
      'status-connecting',
      'status-reconnecting',
      'status-disconnected',
      'status-error',
      'status-stream_ended'
    );
    el.classList.add(`status-${statusClass}`);
  }

  function updateConnectionMessage(text, tone = '') {
    els.connectionMessage.textContent = text;
    els.connectionMessage.classList.remove('is-error', 'is-ok', 'is-warn');
    if (tone) els.connectionMessage.classList.add(`is-${tone}`);
  }

  function appendFeedItem({ username, text, actionKind, actionLabel, timestamp }) {
    if (els.feedEmpty) {
      els.feedEmpty.style.display = 'none';
    }

    const item = document.createElement('div');
    item.className = `comment-item action-${actionKind || 'comment'}`;

    const top = document.createElement('div');
    top.className = 'comment-top';

    const userEl = document.createElement('span');
    userEl.className = 'comment-user';
    userEl.textContent = `@${username}`;

    const meta = document.createElement('div');
    meta.className = 'comment-meta';

    if (actionLabel) {
      const tag = document.createElement('span');
      tag.className = `action-tag ${actionKind}`;
      tag.textContent = actionLabel;
      meta.appendChild(tag);
    }

    const timeEl = document.createElement('span');
    timeEl.className = 'comment-time';
    timeEl.textContent = formatTime(timestamp);
    meta.appendChild(timeEl);

    top.appendChild(userEl);
    top.appendChild(meta);

    const textEl = document.createElement('p');
    textEl.className = 'comment-text';
    textEl.textContent = text;

    item.appendChild(top);
    item.appendChild(textEl);

    els.commentFeed.appendChild(item);

    // Batasi jumlah elemen DOM agar ringan di HP Android
    while (els.commentFeed.querySelectorAll('.comment-item').length > MAX_FEED_ITEMS) {
      const first = els.commentFeed.querySelector('.comment-item');
      if (first) first.remove();
    }

    els.commentFeed.scrollTop = els.commentFeed.scrollHeight;
  }

  const tts = new TTSQueueManager((state) => {
    els.statQueue.textContent = String(state.queueLength);
    els.btnTtsToggle.textContent = state.enabled ? 'TTS: Aktif' : 'TTS: Mati';
    els.btnTtsToggle.setAttribute('aria-pressed', String(state.enabled));
    els.btnTtsToggle.classList.toggle('btn-success', state.enabled);
    els.btnTtsToggle.classList.toggle('btn-muted', !state.enabled);

    els.btnTtsMode.textContent = state.commandsOnly
      ? 'Mode: Hanya Perintah'
      : 'Mode: Semua Komentar';

    els.ttsBadge.classList.remove('tts-idle', 'tts-speaking', 'tts-muted');
    if (!state.supported) {
      els.ttsBadge.textContent = 'Tidak Didukung';
      els.ttsBadge.classList.add('tts-muted');
    } else if (!state.enabled) {
      els.ttsBadge.textContent = 'Nonaktif';
      els.ttsBadge.classList.add('tts-muted');
    } else if (state.isSpeaking) {
      els.ttsBadge.textContent = 'Membaca...';
      els.ttsBadge.classList.add('tts-speaking');
    } else {
      els.ttsBadge.textContent = 'Siap';
      els.ttsBadge.classList.add('tts-idle');
    }

    if (state.customMessage) {
      els.ttsNowPlaying.textContent = state.customMessage;
    } else if (state.isSpeaking && state.currentText) {
      els.ttsNowPlaying.textContent = `Membaca: "${state.currentText}"`;
    } else if (state.queueLength > 0) {
      els.ttsNowPlaying.textContent = `${state.queueLength} suara dalam antrean.`;
    } else {
      els.ttsNowPlaying.textContent = 'Antrean suara kosong.';
    }
  });

  const game = new ArenaGame(els.gameCanvas, {
    onScoreUpdate(info) {
      els.redScore.textContent = String(info.redScore);
      els.blueScore.textContent = String(info.blueScore);
      els.redWins.textContent = `${info.redWins} Menang`;
      els.blueWins.textContent = `${info.blueWins} Menang`;
      els.statRound.textContent = String(info.round);
      els.tugRedFill.style.width = `${info.battlePos}%`;
      els.tugMarker.style.left = `${info.battlePos}%`;
    },
    onActionText(text) {
      els.lastActionText.textContent = text;
    },
    onRoundWin(winner, roundNumber) {
      els.winnerTitle.textContent = `TIM ${winner} MENANG!`;
      els.winnerTitle.style.color = winner === 'MERAH' ? '#ff809f' : '#7ae9ff';
      els.winnerSubtitle.textContent = `Ronde ${roundNumber + 1} segera dimulai...`;
      els.winnerBanner.classList.remove('hidden');
      tts.enqueue(`Tim ${winner.toLowerCase()} memenangkan ronde ${roundNumber}!`, {
        priority: true
      });
    },
    onRoundStart() {
      els.winnerBanner.classList.add('hidden');
    }
  });

  const wsClient = new LiveSocketClient({
    onWsStatus(status, label) {
      setPillStatus(els.wsIndicator, status);
      els.wsStatusText.textContent = label;
    },
    onMessage(msg) {
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'tiktok_status': {
          const status = msg.status || 'disconnected';
          setPillStatus(els.tiktokIndicator, status);

          const labelMap = {
            connected: 'TikTok: Terhubung',
            connecting: 'TikTok: Menghubungkan',
            reconnecting: 'TikTok: Mencoba ulang',
            disconnected: 'TikTok: Terputus',
            error: 'TikTok: Error',
            stream_ended: 'TikTok: Selesai'
          };
          els.tiktokStatusText.textContent = labelMap[status] || 'TikTok: Terputus';

          const isBusy =
            status === 'connected' ||
            status === 'connecting' ||
            status === 'reconnecting';
          els.btnConnect.disabled = status === 'connected' || status === 'connecting';
          els.btnDisconnect.disabled = !isBusy;

          if (typeof msg.viewerCount === 'number') {
            els.statViewers.textContent = String(msg.viewerCount);
          }

          if (status === 'connected') {
            updateConnectionMessage(msg.message || 'Terhubung ke TikTok LIVE.', 'ok');
          } else if (status === 'reconnecting' || status === 'connecting') {
            updateConnectionMessage(msg.message || 'Menghubungkan...', 'warn');
          } else if (status === 'error') {
            updateConnectionMessage(msg.message || 'Gagal terhubung.', 'error');
          } else {
            updateConnectionMessage(msg.message || 'Belum terhubung ke TikTok LIVE.');
          }
          break;
        }

        case 'comment': {
          const username = msg.username || 'penonton';
          const comment = msg.comment || '';
          if (!comment) return;

          totalComments += 1;
          els.statComments.textContent = String(totalComments);

          const action = classifyComment(comment);
          appendFeedItem({
            username,
            text: comment,
            actionKind: action.kind,
            actionLabel: action.label,
            timestamp: msg.timestamp
          });

          game.handleComment(username, comment, action);

          const isCommand = action.kind !== 'comment';
          tts.enqueue(`${username} berkata: ${comment}`, { isCommand });
          break;
        }

        case 'like': {
          game.handleLike(msg.username || 'penonton', Number(msg.likeCount) || 1);
          break;
        }

        case 'gift': {
          const username = msg.username || 'penonton';
          const giftName = msg.giftName || 'Gift';
          const repeatCount = Number(msg.repeatCount) || 1;
          const diamondCount = Number(msg.diamondCount) || 1;
          appendFeedItem({
            username,
            text: `Mengirim ${giftName} x${repeatCount}`,
            actionKind: 'gift',
            actionLabel: 'GIFT',
            timestamp: msg.timestamp
          });
          game.handleGift(username, giftName, repeatCount, diamondCount);
          tts.enqueue(`Terima kasih ${username} atas gift ${giftName}!`, {
            isCommand: true,
            priority: true
          });
          break;
        }

        case 'viewer_count': {
          els.statViewers.textContent = String(Number(msg.viewerCount) || 0);
          break;
        }

        case 'server_log': {
          if (msg.message) {
            updateConnectionMessage(msg.message, msg.level === 'warning' ? 'warn' : '');
          }
          break;
        }

        default:
          break;
      }
    }
  });

  // Hubungkan ke TikTok LIVE saat form disubmit
  els.connectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = els.usernameInput.value.trim();
    if (!raw) {
      updateConnectionMessage('Masukkan username TikTok terlebih dahulu.', 'error');
      els.usernameInput.focus();
      return;
    }

    try {
      localStorage.setItem('tiktok_live_last_username', raw);
    } catch (_) {
      // Abaikan
    }

    const sent = wsClient.send({ type: 'connect', username: raw });
    if (!sent) {
      updateConnectionMessage('WebSocket belum terhubung ke server. Tunggu sebentar...', 'warn');
    }
  });

  // Putuskan koneksi TikTok LIVE
  els.btnDisconnect.addEventListener('click', () => {
    wsClient.send({ type: 'disconnect' });
  });

  // Reset skor game
  els.btnResetGame.addEventListener('click', () => {
    game.resetAll();
  });

  // Kontrol TTS Bahasa Indonesia
  els.btnTtsToggle.addEventListener('click', () => {
    tts.toggleEnabled();
  });

  els.btnTtsUnlock.addEventListener('click', () => {
    tts.unlockAudio();
  });

  els.btnTtsMode.addEventListener('click', () => {
    tts.toggleMode();
  });

  els.btnTtsSkip.addEventListener('click', () => {
    tts.skip();
  });

  els.btnTtsClear.addEventListener('click', () => {
    tts.clearQueue();
  });

  // Bersihkan tampilan komentar
  els.btnClearFeed.addEventListener('click', () => {
    const items = els.commentFeed.querySelectorAll('.comment-item');
    items.forEach((node) => node.remove());
    if (els.feedEmpty) {
      els.feedEmpty.style.display = 'block';
    }
  });

  // Mulai koneksi WebSocket ke server lokal
  wsClient.connect();
});
