// =========================================================
// PEERJS P2P + LOCAL TAB MULTIPLAYER ROOM (CO-OP & PVP)
// =========================================================

const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun.cloudflare.com:3478" },
      { urls: "stun:global.stun.twilio.com:3478" },
    ],
  },
};

let peer = null;
let conn = null;
let joinTimeoutTimer = null;
let joinRetryTimer = null;

function ensurePeerJsLoaded() {
  if (typeof Peer !== "undefined") return Promise.resolve(true);
  const cdns = [
    "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js",
  ];
  return new Promise((resolve) => {
    let idx = 0;
    const tryNext = () => {
      if (typeof Peer !== "undefined") return resolve(true);
      if (idx >= cdns.length) return resolve(false);
      const s = document.createElement("script");
      s.src = cdns[idx++];
      s.onload = () => resolve(typeof Peer !== "undefined");
      s.onerror = tryNext;
      document.head.appendChild(s);
    };
    tryNext();
  });
}

function resetPeerConnectionState() {
  if (joinTimeoutTimer) {
    clearTimeout(joinTimeoutTimer);
    joinTimeoutTimer = null;
  }
  if (joinRetryTimer) {
    clearTimeout(joinRetryTimer);
    joinRetryTimer = null;
  }
  if (conn) {
    try {
      conn.close();
    } catch {}
    conn = null;
  }
  if (peer) {
    try {
      peer.destroy();
    } catch {}
    peer = null;
  }
  state.partner.connected = false;
  state.partner.ready = false;
  if (typeof stopReadyAlerts === "function") stopReadyAlerts();
  const nextBtn = document.getElementById("coopNextBtn");
  if (nextBtn) nextBtn.disabled = true;
}

const localTabChannel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("cswap_coop_room_v3")
    : null;

const myPeerSessionId = "usr-" + Math.random().toString(36).slice(2, 9);

if (localTabChannel) {
  localTabChannel.onmessage = (ev) => {
    const msg = ev.data;
    if (!msg || msg.room !== state.roomCode) return;
    if (msg.senderId === myPeerSessionId) return;
    handleIncomingCoopMessage(msg.payload);
  };
}

function selectMultiSubMode(subMode) {
  SFX.click();
  state.multiSubMode = subMode;
  state.gameMode = subMode;
  document
    .getElementById("subModeCoop")
    .classList.toggle("active", subMode === "COOP");
  document
    .getElementById("subModePvp")
    .classList.toggle("active", subMode === "PVP");
  const diffInfo = document.getElementById("lobbyAiDiffLabel");
  if (diffInfo) {
    diffInfo.innerText =
      subMode === "COOP" ? "Co-op 5 Tahap Seimbang" : "Duel 1v1 • 5 Ronde";
  }
  if (state.partner.connected && state.coopRole === "HOST") {
    sendPeer({ type: "SET_SUBMODE", subMode });
  }
}

async function hostCoopRoom(retryCount = 0) {
  if (retryCount === 0) SFX.click();
  const nameVal =
    document.getElementById("inputStudentName").value.trim() || "Player 1";
  state.studentName = nameVal;

  resetPeerConnectionState();

  const random4 = Math.floor(1000 + Math.random() * 9000).toString();
  state.roomCode = random4;
  state.coopRole = "HOST";

  const statusEl = document.getElementById("coopConnStatus");
  const codeEl = document.getElementById("hostCodeDisplay");
  codeEl.innerText = `KODE RUANG: ${random4}`;
  statusEl.style.color = "#f59e0b";
  statusEl.innerText = `⏳ Menyiapkan Ruang ${random4} (${state.multiSubMode === "COOP" ? "Co-op" : "Duel 1v1"})...`;

  const peerReady = await ensurePeerJsLoaded();
  if (!peerReady || typeof Peer === "undefined") {
    statusEl.style.color = "#f59e0b";
    statusEl.innerText = `⚠️ Koneksi internet/CDN PeerJS tidak tersedia — Mode Tab Lokal aktif (Kode: ${random4}, hanya untuk 2 tab di perangkat yang sama).`;
    return;
  }

  peer = new Peer("cswap-room-" + random4, PEER_CONFIG);

  peer.on("open", () => {
    statusEl.style.color = "#f59e0b";
    statusEl.innerText = `📡 Ruang ${random4} AKTIF [${state.multiSubMode === "COOP" ? "Co-op" : "Duel 1v1"}]! Menunggu Pemain 2...`;
  });

  peer.on("connection", (incomingConn) => {
    if (conn && conn !== incomingConn) {
      try {
        conn.close();
      } catch {}
    }
    conn = incomingConn;
    setupPeerDataHandlers();
  });

  peer.on("disconnected", () => {
    if (peer && !peer.destroyed) {
      try {
        peer.reconnect();
      } catch {}
    }
  });

  peer.on("error", (err) => {
    if (err.type === "unavailable-id" && retryCount < 3) {
      hostCoopRoom(retryCount + 1);
      return;
    }
    statusEl.style.color = "#ef4444";
    if (err.type === "unavailable-id") {
      notifyToast("Kode bentrok, tekan Buat Kode Ruang sekali lagi.", "warn");
      statusEl.innerText = "❌ Kode bentrok di server. Tekan Buat Kode Ruang lagi.";
    } else if (err.type === "network" || err.type === "server-error" || err.type === "socket-error") {
      statusEl.innerText = `❌ Server mabar tidak terjangkau (${err.type}). Periksa koneksi internet atau coba lagi.`;
    } else {
      statusEl.innerText = `❌ Gagal terhubung ke jaringan (${err.type}).`;
    }
  });
}

async function joinCoopRoom() {
  SFX.click();
  const code = document
    .getElementById("joinCodeInput")
    .value.replace(/\s+/g, "")
    .trim();
  if (!code) {
    notifyToast("Masukkan kode 4 angka dari Tuan Rumah!", "warn");
    return;
  }

  const nameVal =
    document.getElementById("inputStudentName").value.trim() || "Player 2";
  state.studentName = nameVal;

  resetPeerConnectionState();

  state.roomCode = code;
  state.coopRole = "GUEST";

  const statusEl = document.getElementById("coopConnStatus");
  statusEl.style.color = "#f59e0b";
  statusEl.innerText = `⏳ Mencari Ruang ${code}...`;

  sendPeer({ type: "HELLO", name: state.studentName, cmd: state.cmd });

  const peerReady = await ensurePeerJsLoaded();
  if (!peerReady || typeof Peer === "undefined") {
    if (!state.partner.connected) {
      statusEl.style.color = "#ef4444";
      statusEl.innerText =
        "⚠️ Server PeerJS gagal dimuat (hanya tab lokal di perangkat yang sama yang bisa tersambung). Cek internet/adblocker.";
    }
    return;
  }

  let unavailableRetries = 0;
  peer = new Peer(PEER_CONFIG);

  const attemptConnect = () => {
    if (!peer || peer.destroyed || state.partner.connected) return;
    statusEl.style.color = "#f59e0b";
    statusEl.innerText = `⏳ Menyambungkan ke Tuan Rumah (${code})...`;
    conn = peer.connect("cswap-room-" + code, {
      reliable: true,
      serialization: "json",
    });
    setupPeerDataHandlers();
  };

  peer.on("open", () => {
    attemptConnect();

    joinTimeoutTimer = setTimeout(() => {
      if (!state.partner.connected) {
        statusEl.style.color = "#ef4444";
        statusEl.innerText = `❌ Batas waktu habis (20 detik): Gagal menembus koneksi ke Ruang ${code}. Jika beda WiFi/kuota HP, coba samakan jaringan WiFi atau gunakan hotspot yang sama.`;
      }
    }, 20000);
  });

  peer.on("disconnected", () => {
    if (peer && !peer.destroyed && !state.partner.connected) {
      try {
        peer.reconnect();
      } catch {}
    }
  });

  peer.on("error", (err) => {
    if (err.type === "peer-unavailable" && unavailableRetries < 2 && !state.partner.connected) {
      unavailableRetries++;
      statusEl.style.color = "#f59e0b";
      statusEl.innerText = `⏳ Ruang ${code} belum merespons, mencoba ulang (${unavailableRetries}/2)...`;
      joinRetryTimer = setTimeout(attemptConnect, 1500);
      return;
    }
    if (joinTimeoutTimer) clearTimeout(joinTimeoutTimer);
    statusEl.style.color = "#ef4444";
    statusEl.innerText =
      err.type === "peer-unavailable"
        ? `❌ Ruang ${code} tidak ditemukan! Pastikan Tuan Rumah sudah klik Buat Kode Ruang.`
        : `❌ Gangguan jaringan: ${err.type}. Periksa internet atau samakan jaringan WiFi/hotspot.`;
  });
}

function setupPeerDataHandlers() {
  if (!conn) return;

  const onConnOpen = () => {
    if (joinTimeoutTimer) clearTimeout(joinTimeoutTimer);
    if (joinRetryTimer) clearTimeout(joinRetryTimer);
    state.partner.connected = true;
    sendPeer({
      type: "HELLO",
      name: state.studentName,
      cmd: state.cmd,
      subMode: state.coopRole === "HOST" ? state.multiSubMode : undefined,
      aiDifficulty: state.coopRole === "HOST" ? state.aiDifficulty : undefined,
    });
  };

  if (conn.open) {
    onConnOpen();
  } else {
    conn.on("open", onConnOpen);
  }

  conn.on("data", (msg) => {
    handleIncomingCoopMessage(msg);
  });

  conn.on("error", (err) => {
    const statusEl = document.getElementById("coopConnStatus");
    if (statusEl && !state.partner.connected) {
      statusEl.style.color = "#ef4444";
      statusEl.innerText = `❌ Koneksi P2P bermasalah (${err?.type || err?.message || "error"}). Coba gunakan WiFi/hotspot yang sama.`;
    }
  });

  if (conn.peerConnection) {
    conn.peerConnection.addEventListener("iceconnectionstatechange", () => {
      const iceState = conn?.peerConnection?.iceConnectionState;
      if (iceState === "failed" && !state.partner.connected) {
        if (joinTimeoutTimer) clearTimeout(joinTimeoutTimer);
        const statusEl = document.getElementById("coopConnStatus");
        if (statusEl) {
          statusEl.style.color = "#ef4444";
          statusEl.innerText =
            "❌ Koneksi WebRTC (ICE) diblokir jaringan/NAT. Sambungkan kedua perangkat ke WiFi atau hotspot yang sama.";
        }
      }
    });
  }

  conn.on("close", () => {
    state.partner.connected = false;
    state.partner.ready = false;
    if (typeof stopReadyAlerts === "function") stopReadyAlerts();
    const nextBtn = document.getElementById("coopNextBtn");
    if (nextBtn) nextBtn.disabled = true;
    notifyToast("Koneksi dengan pemain lain terputus.", "err");
    const statusEl = document.getElementById("coopConnStatus");
    if (statusEl) {
      statusEl.style.color = "#ef4444";
      statusEl.innerText = "⚠️ Koneksi terputus. Tekan Buat Kode Ruang / Gabung ulang.";
    }
  });
}

function handleIncomingCoopMessage(msg) {
  if (!msg || !msg.type) return;

  if (msg.type === "HELLO") {
    const wasConnected = state.partner.connected;
    state.partner.connected = true;
    state.partner.name = msg.name || "Teman";
    if (msg.cmd) state.partner.cmd = msg.cmd;
    if (msg.subMode && state.coopRole === "GUEST") {
      selectMultiSubMode(msg.subMode);
    }
    if (msg.aiDifficulty && state.coopRole === "GUEST") {
      state.aiDifficulty = msg.aiDifficulty;
    }

    const statusEl = document.getElementById("coopConnStatus");
    if (statusEl) {
      statusEl.style.color = "#22c55e";
      statusEl.innerText = `🟢 TERHUBUNG DENGAN ${state.partner.name} • Mode: ${state.multiSubMode === "COOP" ? "Co-op" : "Duel 1v1"} (Ruang ${state.roomCode})`;
    }
    const nextBtn = document.getElementById("coopNextBtn");
    if (nextBtn) nextBtn.disabled = false;

    if (!wasConnected || !msg.isReply) {
      sendPeer({
        type: "HELLO",
        name: state.studentName,
        cmd: state.cmd,
        subMode: state.coopRole === "HOST" ? state.multiSubMode : undefined,
        aiDifficulty: state.coopRole === "HOST" ? state.aiDifficulty : undefined,
        isReply: true,
      });
    }

    if (
      state.gameMode === "COOP" &&
      document.getElementById("screen-arena").classList.contains("active")
    ) {
      renderSeqStrip();
      if (state.coopRole === "HOST") {
        broadcastSharedBoard();
      }
    }
  }

    if (msg.type === "SET_SUBMODE" && state.coopRole === "GUEST") {
    selectMultiSubMode(msg.subMode);
    if (msg.aiDifficulty) state.aiDifficulty = msg.aiDifficulty;
    notifyToast(`Tuan Rumah memilih mode: ${msg.subMode === "COOP" ? "Co-op" : "Duel 1v1"}`, "info");
  }

  if (msg.type === "SYNC_BOARD" && state.gameMode === "COOP") {
    state.lineup = msg.lineup;
    if (typeof msg.coins === "number") state.coins = msg.coins;
    state.totalSwaps = msg.totalSwaps;
    state.optimalSwaps = msg.optimalSwaps;
    if (msg.trackedRecipeId !== undefined) {
      state.trackedRecipeId = msg.trackedRecipeId;
    }
    if (Array.isArray(msg.trackedPetIds)) {
      state.trackedPetIds = msg.trackedPetIds;
    }
    updateArenaHud();
    renderSeqStrip();
    if (document.getElementById("shopModal")?.classList.contains("open")) {
      renderShop();
    }
    if (document.getElementById("recipeModal")?.classList.contains("open")) {
      renderRecipes();
    }
  }

  if (msg.type === "SYNC_TRACKING" && state.gameMode === "COOP") {
    if (msg.trackedRecipeId !== undefined) {
      state.trackedRecipeId = msg.trackedRecipeId;
    }
    if (Array.isArray(msg.trackedPetIds)) {
      state.trackedPetIds = msg.trackedPetIds;
    }
    renderShop();
    renderRecipes();
  }

  if (msg.type === "SYNC_SPEED") {
    state.battleSpeed = msg.speed;
    document.getElementById("speedBtn").innerText = `⏩ ${state.battleSpeed}x`;
  }

  if (msg.type === "POST_BATTLE_SYNC") {
    state.battleRunId++;
    state.myReady = false;
    state.partner.ready = false;
    state.stageIdx = msg.stageIdx;
    state.coins = msg.coins;
    state.battlesWon = msg.battlesWon;
    if (typeof msg.seqBattleScoreSum === "number") {
      state.seqBattleScoreSum = msg.seqBattleScoreSum;
      state.seqBattleCount = msg.seqBattleCount || 0;
      state.seqComboHits = msg.seqComboHits || 0;
      state.seqComboChecks = msg.seqComboChecks || 0;
    }
    state.lineup = msg.lineup;

    if (msg.finishedAll) {
      finishToEvaluation();
    } else {
      loadStage(state.stageIdx);
      rerollShop(true);
      renderShop();
      finalizeBattleToPrep("✅ SIAP BERTARUNG");
      autoOpenShopOnStagePrep();
    }
  }

  if (msg.type === "READY_STATE") {
    const prevReady = state.partner.ready;
    state.partner.ready = msg.ready;
    if (state.gameMode === "PVP" && msg.lineup) {
      state.pvpEnemyLineup = msg.lineup;
      state.pvpPartnerLineupReady = msg.ready;
    }
    if (msg.ready && !prevReady && !state.myReady && state.arenaPhase === "PREP") {
      SFX.readyPing();
      notifyToast(`🔔 ${state.partner.name} sudah SIAP (1/2)! Menunggu kamu menekan Siap.`, "info");
    }
    if (typeof syncReadyUiAndAlerts === "function") syncReadyUiAndAlerts();

    if (state.myReady && state.partner.ready && state.arenaPhase === "PREP") {
      if (typeof stopReadyAlerts === "function") stopReadyAlerts();
      if (state.gameMode === "PVP") {
        startPvpBattleSequence();
      } else {
        startBattleSequence();
      }
    }
  }

  if (msg.type === "START_BATTLE") {
    if (state.arenaPhase === "PREP") {
      if (state.gameMode === "PVP") {
        if (msg.hostLineup && state.coopRole === "GUEST") {
          state.pvpEnemyLineup = msg.hostLineup;
        }
        startPvpBattleSequence();
      } else {
        startBattleSequence();
      }
    }
  }

  if (msg.type === "POST_PVP_SYNC" && state.coopRole === "GUEST") {
    state.battleRunId++;
    state.pvpRound = msg.pvpRound;
    state.pvpMyWins = msg.guestWins;
    state.pvpPartnerWins = msg.hostWins;
    state.battlesWon = state.pvpMyWins;
    state.coins += msg.guestCoinBonus;
    state.pvpEnemyLineup = null;
    restoreLineupBaseStats();

    if (msg.finishedMatch) {
      finishToEvaluation();
    } else {
      loadPvpRoundHud();
      rerollShop(true);
      finalizeBattleToPrep("✅ SIAP DUEL 1V1");
      autoOpenShopOnStagePrep();
    }
  }
}

function sendPeer(payload) {
  if (conn && conn.open) {
    conn.send(payload);
  }
  if (localTabChannel && state.roomCode) {
    localTabChannel.postMessage({
      room: state.roomCode,
      senderId: myPeerSessionId,
      payload,
    });
  }
}

function broadcastSharedBoard() {
  if (state.gameMode !== "COOP") return;
  sendPeer({
    type: "SYNC_BOARD",
    lineup: state.lineup,
    coins: state.coins,
    totalSwaps: state.totalSwaps,
    optimalSwaps: state.optimalSwaps,
    trackedRecipeId: state.trackedRecipeId,
    trackedPetIds: state.trackedPetIds,
  });
}

function broadcastTracking() {
  if (state.gameMode !== "COOP") return;
  sendPeer({
    type: "SYNC_TRACKING",
    trackedRecipeId: state.trackedRecipeId,
    trackedPetIds: state.trackedPetIds,
  });
}
