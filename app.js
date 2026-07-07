// ============================================================
// app.js — HOUSE BLACK CRY (v4)
// ============================================================
// Ponto de entrada. Só roda após o DOM estar pronto. Init do
// Firebase com timeout de segurança (ver firebase.js) — nunca
// fica em loading infinito.
//
// Sistema de avatares: NÃO há upload de imagem em nenhum lugar
// do app. O usuário escolhe um avatar de uma lista fixa (ver
// AVATARS abaixo, com opções femininas e masculinas), com filtro
// por gênero. Apenas o id ("avatar1", "avatar2"...) é salvo no
// Firestore, em users/{uid}.avatar.
//
// Sistema de XP e nível:
//   +5   XP  por mensagem de texto no chat
//   +15  XP  por check-in diário de humor (1x por dia)
//   Nível = 1 a cada 100 XP acumulados (sobe automaticamente).
//   Rank (E/D/C/B/A/S) segue os limiares de RANKS e define a
//   cor da aura/glow ao redor do avatar em todo o app.
// ============================================================

import {
  initFirebase,
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  addDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  increment,
  arrayUnion,
  arrayRemove
} from "./firebase.js";

const XP_MESSAGE = 5;
const XP_CHECKIN = 15;
const XP_PER_LEVEL = 100;
const CHAT_MESSAGE_LIMIT = 100; // só carrega/escuta as últimas 100 mensagens
const CHAT_MAX_CHARS = 300;
const CHAT_COOLDOWN_MS = 1000; // 1s entre mensagens, evita spam

// ------------------------------------------------------------
// BLACK GARDEN — jardim evolutivo por usuário. Reaproveita o XP
// global (users/{uid}.xp) como moeda para comprar sementes.
// Cada planta fica em users/{uid}.garden (array de objetos):
//   { id, seedId, nome, raridade, nivel, xp, tempoCrescimento, plantadaEm }
// O crescimento é 100% calculado a partir da diferença entre
// Date.now() e plantadaEm — por isso funciona offline: não existe
// job de servidor, é só matemática aplicada sempre que o app abre
// ou re-renderiza, então o jardim já "chega crescido" sozinho.
// ------------------------------------------------------------
const GARDEN_MAX_SLOTS = 6;
const GARDEN_XP_PER_LEVEL = 3; // colheitas necessárias por nível do jardim

const SEEDS = [
  { id: "seed_lotus", nome: "Lótus Sombria", raridade: "Comum", emoji: "🌸", cost: 20, growthMs: 2 * 60 * 1000, xpReward: 15 },
  { id: "seed_espinho", nome: "Espinho Negro", raridade: "Comum", emoji: "🌵", cost: 30, growthMs: 4 * 60 * 1000, xpReward: 22 },
  { id: "seed_orquidea", nome: "Orquídea Rara", raridade: "Rara", emoji: "🌺", cost: 80, growthMs: 10 * 60 * 1000, xpReward: 60 },
  { id: "seed_lirio", nome: "Lírio Élfico", raridade: "Rara", emoji: "🌷", cost: 120, growthMs: 15 * 60 * 1000, xpReward: 95 },
  { id: "seed_arcano", nome: "Broto Arcano", raridade: "Épica", emoji: "🪻", cost: 250, growthMs: 30 * 60 * 1000, xpReward: 220 },
  { id: "seed_eclipse", nome: "Flor Eclipse", raridade: "Épica", emoji: "🌻", cost: 350, growthMs: 45 * 60 * 1000, xpReward: 320 },
  { id: "seed_estelar", nome: "Semente Estelar", raridade: "Lendária", emoji: "✨", cost: 600, growthMs: 90 * 60 * 1000, xpReward: 650 },
  { id: "seed_abissal", nome: "Flor Abissal", raridade: "Lendária", emoji: "🖤", cost: 900, growthMs: 120 * 60 * 1000, xpReward: 900 }
];
const RARITY_CLASS = { "Comum": "rarity-comum", "Rara": "rarity-rara", "Épica": "rarity-epica", "Lendária": "rarity-lendaria" };

// ------------------------------------------------------------
// PETS — compráveis com XP, dão bônus percentual automático em
// toda ganho de XP (mensagens e check-in). Guardado em
// users/{uid}.ownedPets (array de ids) e .equippedPet (id ou null).
// ------------------------------------------------------------
const PETS = [
  { id: "cat_blue", emoji: "🐱", name: "Gato Azul", bonus: 0.05, cost: 100 },
  { id: "wolf_dark", emoji: "🐺", name: "Lobo Sombrio", bonus: 0.10, cost: 250 },
  { id: "fox_arcane", emoji: "🦊", name: "Raposa Arcana", bonus: 0.15, cost: 500 },
  { id: "dragon_eclipse", emoji: "🐉", name: "Dragão Eclipse", bonus: 0.25, cost: 900 },
  { id: "abyssal_entity", emoji: "👁", name: "Entidade Abissal", bonus: 0.50, cost: 1500 }
];

// ------------------------------------------------------------
// AURAS — puramente visuais (CSS), equipáveis sem custo.
// Guardado em users/{uid}.equippedAura (id ou null).
// ------------------------------------------------------------
const AURAS = [
  { id: "blue", emoji: "💙", name: "Aura Azul", cssClass: "equip-aura-blue" },
  { id: "dark", emoji: "🖤", name: "Aura Sombria", cssClass: "equip-aura-dark" },
  { id: "electric", emoji: "⚡", name: "Aura Elétrica", cssClass: "equip-aura-electric" },
  { id: "flame", emoji: "🔥", name: "Aura Flamejante", cssClass: "equip-aura-flame" },
  { id: "cosmic", emoji: "🌌", name: "Aura Cósmica", cssClass: "equip-aura-cosmic" }
];

// ------------------------------------------------------------
// CONQUISTAS — derivadas dos próprios dados do usuário, sem
// precisar gravar nada extra no Firestore além do que já existe
// (totalMessages, createdAt, xp).
// ------------------------------------------------------------
const ACHIEVEMENTS = [
  { id: "first_message", icon: "🏅", name: "Primeira Mensagem", check: (d) => (d.totalMessages || 0) >= 1 },
  { id: "active_member", icon: "🏅", name: "Membro Ativo", check: (d) => (d.totalMessages || 0) >= 20 },
  { id: "hundred_messages", icon: "🏅", name: "100 Mensagens", check: (d) => (d.totalMessages || 0) >= 100 },
  { id: "veteran", icon: "🏅", name: "Veterano", check: (d) => daysSince(d.createdAt) >= 30 },
  { id: "legend", icon: "🏅", name: "Lenda da House", check: (d) => (d.xp || 0) >= 800 }
];

// Limites de XP para cada rank (define a cor da aura)
const RANKS = [
  { rank: "E", min: 0 },
  { rank: "D", min: 50 },
  { rank: "C", min: 150 },
  { rank: "B", min: 300 },
  { rank: "A", min: 500 },
  { rank: "S", min: 800 }
];

// ------------------------------------------------------------
// LISTA DE AVATARES PRONTOS (estilo anime/RPG, fem. e masc.)
// Nada de upload: são imagens geradas por seed fixo, o usuário
// só escolhe uma entre estas opções. O que é salvo no Firestore
// é sempre o "id" (ex: "avatar1"), nunca uma URL de arquivo do
// usuário.
// ------------------------------------------------------------
const AVATARS = [
  { id: "avatar1", seed: "Aria", gender: "f" },
  { id: "avatar2", seed: "Luna", gender: "f" },
  { id: "avatar3", seed: "Sakura", gender: "f" },
  { id: "avatar4", seed: "Mika", gender: "f" },
  { id: "avatar5", seed: "Yuki", gender: "f" },
  { id: "avatar6", seed: "Suzu", gender: "f" },
  { id: "avatar7", seed: "Rin", gender: "f" },
  { id: "avatar8", seed: "Nyx", gender: "f" },
  { id: "avatar9", seed: "Hana", gender: "f" },
  { id: "avatar10", seed: "Emi", gender: "f" },
  { id: "avatar11", seed: "Kira", gender: "f" },
  { id: "avatar12", seed: "Alya", gender: "f" },
  { id: "avatar13", seed: "Kaito", gender: "m" },
  { id: "avatar14", seed: "Ryo", gender: "m" },
  { id: "avatar15", seed: "Hiro", gender: "m" },
  { id: "avatar16", seed: "Zenith", gender: "m" },
  { id: "avatar17", seed: "Kuro", gender: "m" },
  { id: "avatar18", seed: "Raiden", gender: "m" },
  { id: "avatar19", seed: "Akira", gender: "m" },
  { id: "avatar20", seed: "Void", gender: "m" },
  { id: "avatar21", seed: "Ken", gender: "m" },
  { id: "avatar22", seed: "Taro", gender: "m" },
  { id: "avatar23", seed: "Ryuu", gender: "m" },
  { id: "avatar24", seed: "Sho", gender: "m" }
];
const DEFAULT_AVATAR_ID = AVATARS[0].id;

function avatarUrlFromId(avatarId) {
  const found = AVATARS.find((a) => a.id === avatarId);
  const seed = found ? found.seed : AVATARS[0].seed;
  return `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(seed)}&backgroundType=gradientLinear`;
}

// ============================================================
// PETS / AURAS / CONQUISTAS — helpers
// ============================================================
function petById(id) {
  return PETS.find((p) => p.id === id) || null;
}
function auraById(id) {
  return AURAS.find((a) => a.id === id) || null;
}
function petBonus(petId) {
  const p = petById(petId);
  return p ? p.bonus : 0;
}
/** Aplica o bônus percentual do pet equipado a um ganho de XP base. */
function applyPetBonus(baseXp, petId) {
  return Math.round(baseXp * (1 + petBonus(petId)));
}
function daysSince(timestamp) {
  if (!timestamp) return 0;
  const date = typeof timestamp.toDate === "function" ? timestamp.toDate() : new Date(timestamp);
  return (Date.now() - date.getTime()) / 86400000;
}
function formatJoinDate(timestamp) {
  if (!timestamp || typeof timestamp.toDate !== "function") return "hoje";
  return timestamp.toDate().toLocaleDateString("pt-BR");
}
function computeAchievements(data) {
  return ACHIEVEMENTS.map((a) => ({ ...a, unlocked: a.check(data || {}) }));
}
function renderAchievements(container, data) {
  if (!container) return;
  const list = computeAchievements(data);
  container.innerHTML = list.map((a) => `
    <div class="achv-badge ${a.unlocked ? "unlocked" : "locked"}" title="${escapeAttr(a.name)}">
      <span class="achv-icon">${a.icon}</span>
      <span class="achv-name">${escapeHTML(a.name)}</span>
    </div>
  `).join("");
}
function petChipHTML(petId) {
  const p = petById(petId);
  return p
    ? `<span class="equip-chip pet-chip" title="+${Math.round(p.bonus * 100)}% XP">${p.emoji} ${escapeHTML(p.name)}</span>`
    : `<span class="equip-chip empty-chip">Sem pet</span>`;
}
function auraChipHTML(auraId) {
  const a = auraById(auraId);
  return a
    ? `<span class="equip-chip aura-chip">${a.emoji} ${escapeHTML(a.name)}</span>`
    : `<span class="equip-chip empty-chip">Sem aura</span>`;
}
function auraFxClass(auraId) {
  const a = auraById(auraId);
  return a ? a.cssClass : "";
}

// ============================================================
// BLACK GARDEN — helpers
// ============================================================
function seedById(id) {
  return SEEDS.find((s) => s.id === id) || null;
}
function makePlantId() {
  return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : "plant_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
}
/** Progresso 0-100 e se já está pronta para colher, a partir do timestamp em que foi plantada. */
function plantGrowth(plant) {
  const elapsed = Date.now() - (plant.plantadaEm || 0);
  const total = plant.tempoCrescimento || 1;
  const pct = Math.max(0, Math.min(100, (elapsed / total) * 100));
  return { pct, ready: pct >= 100 };
}
function plantStageLabel(pct) {
  if (pct >= 100) return "Pronta para colher!";
  if (pct >= 75) return "Quase lá";
  if (pct >= 50) return "Crescendo";
  if (pct >= 25) return "Brotando";
  return "Semente";
}
function plantStageEmoji(seedEmoji, pct) {
  if (pct >= 100) return seedEmoji;
  if (pct >= 50) return "🌿";
  if (pct >= 25) return "🌱";
  return "🫘";
}
function formatDuration(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}min`;
  if (m > 0) return `${m}min ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

// ============================================================
// GIF DE PERFIL — apenas URL (sem Storage/upload). Se a URL não
// carregar (link quebrado, não é imagem, etc.), o handler de
// erro do <img> some com o GIF e mostra o banner padrão via CSS,
// sem quebrar o layout.
// ============================================================
function renderProfileBanner(imgEl, wrapEl, gifUrl, posX, posY) {
  if (!wrapEl) return;
  const url = (gifUrl || "").trim();
  setBannerPosition(imgEl, posX, posY);
  if (!url) {
    imgEl.classList.add("hidden");
    imgEl.removeAttribute("src");
    wrapEl.classList.remove("has-gif");
    return;
  }
  imgEl.src = url;
  imgEl.classList.remove("hidden");
  wrapEl.classList.add("has-gif");
}

/** Aplica object-position no banner a partir de valores 0-100 (%). */
function setBannerPosition(imgEl, posX, posY) {
  if (!imgEl) return;
  const x = clampPercent(posX);
  const y = clampPercent(posY);
  imgEl.style.objectPosition = `${x}% ${y}%`;
}

function clampPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(0, n));
}

/** Liga o fallback de erro uma única vez por elemento de banner. */
function bindBannerFallback(imgEl, wrapEl) {
  if (!imgEl || imgEl.dataset.fallbackBound) return;
  imgEl.dataset.fallbackBound = "1";
  imgEl.addEventListener("error", () => {
    imgEl.classList.add("hidden");
    imgEl.removeAttribute("src");
    if (wrapEl) wrapEl.classList.remove("has-gif");
  });
}

// ============================================================
// MÚSICA FAVORITA — pode ser um link (Spotify/YouTube) ou só o
// nome da música. Se for um link, "Ouvir Música" abre ele. Se
// for texto livre, o botão abre uma busca no YouTube pelo nome.
// ============================================================
function musicDisplayInfo(favoriteMusic) {
  const raw = (favoriteMusic || "").trim();
  if (!raw) return { text: "Nenhuma música definida", url: null };

  if (/^https?:\/\//i.test(raw)) {
    if (/spotify\.com/i.test(raw)) return { text: "Link Spotify", url: raw };
    if (/youtu\.?be/i.test(raw)) return { text: "Link do YouTube", url: raw };
    return { text: "Link da música", url: raw };
  }

  const searchUrl = "https://www.youtube.com/results?search_query=" + encodeURIComponent(raw);
  return { text: raw, url: searchUrl };
}

function renderMusicBlock(textEl, linkEl, favoriteMusic) {
  if (!textEl || !linkEl) return;
  const { text, url } = musicDisplayInfo(favoriteMusic);
  textEl.textContent = text;
  if (url) {
    linkEl.href = url;
    linkEl.classList.remove("hidden");
  } else {
    linkEl.href = "#";
    linkEl.classList.add("hidden");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  main().catch((err) => {
    console.error("Erro fatal não tratado:", err);
    showError("Erro inesperado ao iniciar o app: " + err.message);
  });
});

async function main() {
  const loadingScreen = document.getElementById("loading-screen");
  const errorScreen = document.getElementById("error-screen");
  const nicknameScreen = document.getElementById("nickname-screen");
  const appEl = document.getElementById("app");
  const retryBtn = document.getElementById("retry-btn");
  const nicknameForm = document.getElementById("form-nickname");
  const nicknameFeedback = document.getElementById("nickname-feedback");

  retryBtn.addEventListener("click", () => window.location.reload());

  // Monta o seletor de avatares da tela de criação de personagem
  const nickPicker = createAvatarPicker(
    document.getElementById("nick-avatar-grid"),
    document.getElementById("nick-avatar-filter"),
    DEFAULT_AVATAR_ID
  );

  let ctx;
  try {
    ctx = await initFirebase();
  } catch (err) {
    console.error("Falha ao iniciar Firebase:", err);
    loadingScreen.classList.add("hidden");
    showError(err.message || "Não foi possível conectar ao Firebase.");
    return;
  }

  const { db, user } = ctx;
  const uid = user.uid;
  const userRef = doc(db, "users", uid);

  loadingScreen.classList.add("hidden");
  errorScreen.classList.add("hidden");

  // Verifica se já existe apelido salvo (visita anterior neste navegador).
  let existingData = null;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) existingData = snap.data();
  } catch (err) {
    console.error("Erro ao verificar perfil existente:", err);
    // mesmo se falhar, não trava: segue para a tela de criação de personagem
  }

  // Backfill: garante que TODO usuário tenha o campo `vip` no Firestore
  // (usuários antigos criados antes do sistema VIP não tinham esse campo).
  if (existingData && typeof existingData.vip === "undefined") {
    try {
      await updateDoc(userRef, { vip: false });
      existingData.vip = false;
    } catch (err) {
      console.warn("Não foi possível inicializar campo vip:", err);
    }
  }

  // Backfill: garante que TODO usuário tenha os campos do Black Garden
  // (usuários antigos criados antes do sistema de jardim não tinham).
  if (existingData) {
    const gardenBackfill = {};
    if (typeof existingData.garden === "undefined") gardenBackfill.garden = [];
    if (typeof existingData.totalHarvests === "undefined") gardenBackfill.totalHarvests = 0;
    if (typeof existingData.plantsDiscovered === "undefined") gardenBackfill.plantsDiscovered = [];
    if (Object.keys(gardenBackfill).length > 0) {
      try {
        await updateDoc(userRef, gardenBackfill);
        Object.assign(existingData, gardenBackfill);
      } catch (err) {
        console.warn("Não foi possível inicializar campos do Jardim:", err);
      }
    }
  }


  if (existingData && existingData.apelido) {
    enterApp();
  } else {
    nicknameScreen.classList.remove("hidden");
  }

  nicknameForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = nicknameForm.querySelector("button[type=submit]");
    const nick = document.getElementById("nick-input").value.trim();
    const bio = document.getElementById("nick-bio").value.trim();
    if (!nick) return;

    setBtnLoading(submitBtn, true);
    nicknameFeedback.textContent = "";
    nicknameFeedback.className = "feedback";

    try {
      await setDoc(userRef, {
        apelido: nick,
        bio: bio || existingData?.bio || "",
        avatar: nickPicker.getSelected(),
        xp: existingData?.xp || 0,
        rank: existingData?.rank || "E",
        emocional: existingData?.emocional || "calmo",
        lastCheckinDate: existingData?.lastCheckinDate || "",
        createdAt: existingData?.createdAt || serverTimestamp(),
        totalMessages: existingData?.totalMessages || 0,
        ownedPets: existingData?.ownedPets || [],
        equippedPet: existingData?.equippedPet || null,
        equippedAura: existingData?.equippedAura || null,
        profileGif: existingData?.profileGif || "",
        favoriteMusic: existingData?.favoriteMusic || "",
        vip: existingData?.vip || false,
        garden: existingData?.garden || [],
        totalHarvests: existingData?.totalHarvests || 0,
        plantsDiscovered: existingData?.plantsDiscovered || []
      }, { merge: true });

      nicknameScreen.classList.add("hidden");
      enterApp();
    } catch (err) {
      console.error("Erro ao entrar na House:", err);
      nicknameFeedback.textContent = "❌ Erro ao salvar: " + err.message;
      nicknameFeedback.classList.add("err");
    } finally {
      setBtnLoading(submitBtn, false);
    }
  });

  function enterApp() {
    appEl.classList.remove("hidden");
    setupTabs();
    const perfilCtl = setupPerfil(db, uid);
    const shopCtl = setupShop(db, uid);
    const gardenCtl = setupGarden(db, uid);
    const vipChatCtl = setupChatChannelSwitch(db, uid);
    setupChat(db, uid);
    setupRanking(db);
    setupProfileModal();
    setupVipTab();
    setupUserRealtimeSync(db, uid, [perfilCtl, shopCtl, gardenCtl, vipChatCtl]);
  }
}

function showError(msg) {
  const errorScreen = document.getElementById("error-screen");
  document.getElementById("error-text").textContent = msg;
  document.getElementById("loading-screen").classList.add("hidden");
  errorScreen.classList.remove("hidden");
}

// ============================================================
// AVATAR PICKER (grid + filtro de gênero, sem input de arquivo)
// ============================================================
function renderAvatarGrid(container, selectedId, onSelect, genderFilter) {
  container.innerHTML = "";
  const list = genderFilter && genderFilter !== "all"
    ? AVATARS.filter((a) => a.gender === genderFilter)
    : AVATARS;

  list.forEach((avatar) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "avatar-option" + (avatar.id === selectedId ? " selected" : "");
    btn.dataset.avatarId = avatar.id;
    btn.innerHTML = `<img src="${avatarUrlFromId(avatar.id)}" alt="Avatar ${avatar.id}" />`;
    btn.addEventListener("click", () => {
      container.querySelectorAll(".avatar-option").forEach((b) => b.classList.remove("selected"));
      btn.classList.add("selected");
      onSelect(avatar.id);
    });
    container.appendChild(btn);
  });
}

/**
 * Cria um seletor de avatar completo (grid + filtro Todos/Feminino/Masculino).
 * Retorna { getSelected, setSelected } para ler/definir o avatar escolhido.
 */
function createAvatarPicker(gridEl, filterEl, initialId) {
  let selected = initialId;
  let currentFilter = "all";

  function draw() {
    renderAvatarGrid(gridEl, selected, (id) => { selected = id; }, currentFilter);
  }

  if (filterEl) {
    filterEl.querySelectorAll(".avatar-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        filterEl.querySelectorAll(".avatar-filter-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        currentFilter = btn.dataset.gender;
        draw();
      });
    });
  }

  draw();

  return {
    getSelected: () => selected,
    setSelected: (id) => { selected = id; draw(); }
  };
}

// ============================================================
// TABS
// ============================================================
function setupTabs() {
  const buttons = document.querySelectorAll(".tab-btn");
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      buttons.forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    });
  });
}

// ============================================================
// PERFIL (dados, avatar, XP/nível/rank/aura, check-in diário)
// ============================================================
function setupPerfil(db, uid) {
  const userRef = doc(db, "users", uid);
  const form = document.getElementById("form-perfil");
  const feedback = document.getElementById("perfil-feedback");
  const submitBtn = form.querySelector("button[type=submit]");
  const moodButtons = document.querySelectorAll(".mood-btn");
  const checkinFeedback = document.getElementById("checkin-feedback");

  let currentData = {};
  let editPicker = null;

  const bannerImg = document.getElementById("p-banner-gif");
  const bannerWrap = document.getElementById("p-banner");
  bindBannerFallback(bannerImg, bannerWrap);

  const editGifInput = document.getElementById("p-edit-gif");
  const editMusicInput = document.getElementById("p-edit-music");
  const removeGifBtn = document.getElementById("p-remove-gif-btn");
  if (removeGifBtn) {
    removeGifBtn.addEventListener("click", () => {
      if (editGifInput) editGifInput.value = "";
    });
  }

  // ---------------- Controle de posição do banner (GIF) ----------------
  // Sliders 0-100% que alteram object-position em tempo real, tanto
  // no preview do perfil quanto no valor que será salvo.
  const gifPosXInput = document.getElementById("p-edit-gif-x");
  const gifPosYInput = document.getElementById("p-edit-gif-y");
  const gifPosXValue = document.getElementById("p-edit-gif-x-value");
  const gifPosYValue = document.getElementById("p-edit-gif-y-value");

  function updateBannerPreviewFromSliders() {
    const x = gifPosXInput ? gifPosXInput.value : 50;
    const y = gifPosYInput ? gifPosYInput.value : 50;
    if (gifPosXValue) gifPosXValue.textContent = `${x}%`;
    if (gifPosYValue) gifPosYValue.textContent = `${y}%`;
    setBannerPosition(bannerImg, x, y);
  }
  if (gifPosXInput) gifPosXInput.addEventListener("input", updateBannerPreviewFromSliders);
  if (gifPosYInput) gifPosYInput.addEventListener("input", updateBannerPreviewFromSliders);

  // Renderização é acionada pelo listener único de users/{uid}
  // (ver setupUserRealtimeSync), evitando abrir um onSnapshot
  // extra só para o perfil.
  function render(d) {
    currentData = d;
    const xp = d.xp || 0;

    setText("p-nome", d.apelido || "—");
    setText("p-level", "Nível " + levelFromXp(xp));
    applyVipUI(document.getElementById("p-nome"), document.getElementById("p-vip-badge"), document.getElementById("p-avatar-wrap"), d.vip);
    setText("p-bio-display", d.bio || "Nenhuma bio ainda.");
    setText("p-xp", xp);
    setText("p-total-msgs", d.totalMessages || 0);
    setText("p-since", formatJoinDate(d.createdAt));

    // Novos stats: XP total, nível do jardim, plantas descobertas, status VIP
    setText("p-xp-total", xp);
    setText("p-garden-level", gardenLevelFromHarvests(d.totalHarvests || 0));
    setText("p-plants-discovered", (d.plantsDiscovered || []).length);
    setText("p-vip-status", d.vip ? "Ativo 👑" : "Não VIP");

    // Banner GIF é recurso exclusivo VIP: usuário comum sempre vê o
    // banner padrão, mesmo que já tenha um profileGif salvo de antes.
    const isVip = !!d.vip;
    const gifVipBlock = document.getElementById("p-gif-vip-block");
    const gifLockedBlock = document.getElementById("p-gif-locked-block");
    if (gifVipBlock) gifVipBlock.classList.toggle("hidden", !isVip);
    if (gifLockedBlock) gifLockedBlock.classList.toggle("hidden", isVip);

    const gifPosX = d.profileGifPosX != null ? d.profileGifPosX : 50;
    const gifPosY = d.profileGifPosY != null ? d.profileGifPosY : 50;
    renderProfileBanner(bannerImg, bannerWrap, isVip ? d.profileGif : "", gifPosX, gifPosY);
    renderMusicBlock(
      document.getElementById("p-music-text"),
      document.getElementById("p-music-link"),
      d.favoriteMusic
    );

    // Sincroniza os sliders com o valor salvo, sem atrapalhar o
    // usuário se ele estiver arrastando um deles agora mesmo.
    if (gifPosXInput && document.activeElement !== gifPosXInput) {
      gifPosXInput.value = gifPosX;
      if (gifPosXValue) gifPosXValue.textContent = `${gifPosX}%`;
    }
    if (gifPosYInput && document.activeElement !== gifPosYInput) {
      gifPosYInput.value = gifPosY;
      if (gifPosYValue) gifPosYValue.textContent = `${gifPosY}%`;
    }

    const equipBadges = document.getElementById("p-equip-badges");
    if (equipBadges) {
      equipBadges.innerHTML = petChipHTML(d.equippedPet) + auraChipHTML(d.equippedAura);
    }

    renderAchievements(document.getElementById("p-achievements"), d);

    const avatarId = d.avatar || DEFAULT_AVATAR_ID;
    document.getElementById("p-avatar").src = avatarUrlFromId(avatarId);
    document.getElementById("p-avatar-wrap").className =
      "avatar-wrap " + auraClass(xp) + " " + auraFxClass(d.equippedAura);

    updateRankUI(xp);

    if (document.activeElement.id !== "p-edit-apelido") {
      document.getElementById("p-edit-apelido").value = d.apelido || "";
    }
    if (document.activeElement.id !== "p-edit-bio") {
      document.getElementById("p-edit-bio").value = d.bio || "";
    }
    if (editGifInput && document.activeElement.id !== "p-edit-gif") {
      editGifInput.value = d.profileGif || "";
    }
    if (editMusicInput && document.activeElement.id !== "p-edit-music") {
      editMusicInput.value = d.favoriteMusic || "";
    }

    // Só cria o seletor de avatar na primeira carga, pra não
    // atrapalhar o usuário enquanto ele está escolhendo outro.
    if (!editPicker) {
      editPicker = createAvatarPicker(
        document.getElementById("p-edit-avatar-grid"),
        document.getElementById("p-edit-avatar-filter"),
        avatarId
      );
    }

    updateMoodUI(d.emocional, d.lastCheckinDate);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    setBtnLoading(submitBtn, true);
    feedback.textContent = "";
    feedback.className = "feedback";

    try {
      // Banner GIF é exclusivo VIP: usuário comum nunca grava/edita
      // esse campo, mesmo que tente manipular o formulário.
      const isVip = !!currentData.vip;
      const updatePayload = {
        apelido: val("p-edit-apelido"),
        bio: val("p-edit-bio"),
        avatar: editPicker ? editPicker.getSelected() : DEFAULT_AVATAR_ID,
        favoriteMusic: val("p-edit-music")
      };
      if (isVip) {
        updatePayload.profileGif = val("p-edit-gif");
        updatePayload.profileGifPosX = clampPercent(gifPosXInput ? gifPosXInput.value : 50);
        updatePayload.profileGifPosY = clampPercent(gifPosYInput ? gifPosYInput.value : 50);
      }
      await updateDoc(userRef, updatePayload);
      feedback.textContent = "✅ Perfil atualizado!";
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao atualizar perfil:", err);
      feedback.textContent = "❌ Erro ao atualizar: " + err.message;
      feedback.classList.add("err");
    } finally {
      setBtnLoading(submitBtn, false);
    }
  });

  // Check-in diário de humor
  moodButtons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const today = todayString();
      if (currentData.lastCheckinDate === today) return;

      moodButtons.forEach((b) => (b.disabled = true));
      checkinFeedback.textContent = "";
      checkinFeedback.className = "feedback";

      try {
        const gained = applyPetBonus(XP_CHECKIN, currentData.equippedPet);
        await updateDoc(userRef, {
          emocional: btn.dataset.mood,
          lastCheckinDate: today,
          xp: increment(gained)
        });
        checkinFeedback.textContent = `✅ Check-in feito! +${gained} XP`;
        checkinFeedback.classList.add("ok");
      } catch (err) {
        console.error("Erro no check-in:", err);
        checkinFeedback.textContent = "❌ Erro ao registrar: " + err.message;
        checkinFeedback.classList.add("err");
        moodButtons.forEach((b) => (b.disabled = false));
      }
    });
  });

  function updateMoodUI(currentMood, lastCheckinDate) {
    const today = todayString();
    const alreadyDone = lastCheckinDate === today;

    moodButtons.forEach((b) => {
      b.classList.toggle("selected", b.dataset.mood === currentMood);
      b.disabled = alreadyDone;
    });

    if (alreadyDone) {
      checkinFeedback.textContent = "Você já fez check-in hoje. Volte amanhã!";
      checkinFeedback.className = "feedback info";
    } else if (checkinFeedback.classList.contains("info")) {
      checkinFeedback.textContent = "";
      checkinFeedback.className = "feedback";
    }
  }

  return { render };
}

// ============================================================
// CHAT GLOBAL (texto, nível/aura/pet, responder e apagar mensagem)
// Otimizado: só ouve as últimas CHAT_MESSAGE_LIMIT mensagens,
// atualiza via docChanges() (sem re-renderizar tudo a cada
// snapshot), scroll automático só quando o usuário já está perto
// do fim, e cooldown de envio para evitar spam.
// ============================================================
function setupChat(db, uid) {
  const messagesEl = document.getElementById("chat-messages");
  const form = document.getElementById("form-chat");
  const input = document.getElementById("chat-input");
  const feedback = document.getElementById("chat-feedback");
  const userRef = doc(db, "users", uid);

  const replyPreview = document.getElementById("chat-reply-preview");
  const replyPreviewName = document.getElementById("reply-preview-name");
  const replyPreviewSnippet = document.getElementById("reply-preview-snippet");
  const replyPreviewCancel = document.getElementById("reply-preview-cancel");

  let replyingTo = null; // { id, nome, text }
  let lastSentAt = 0;
  let firstSnapshotHandled = false;
  const messageElements = new Map(); // id da mensagem -> elemento DOM (evita renderização duplicada)

  function setReplyingTo(data) {
    replyingTo = data;
    if (data) {
      replyPreviewName.textContent = data.nome;
      replyPreviewSnippet.textContent = data.text;
      replyPreview.classList.remove("hidden");
      input.focus();
    } else {
      replyPreview.classList.add("hidden");
    }
  }

  function isNearBottom(threshold = 90) {
    return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < threshold;
  }

  function buildMessageElement(id, m, currentUid) {
    const msgXp = m.xp || 0;
    const isOwn = m.userId === currentUid;

    const replyHTML = m.replyTo
      ? `<div class="msg-reply-quote">↪ <strong>${escapeHTML(m.replyTo.nome || "Anônimo")}</strong>: ${escapeHTML(m.replyTo.text || "")}</div>`
      : "";

    const pet = petById(m.pet);
    const petHTML = pet ? `<span class="msg-pet" title="${escapeAttr(pet.name)}">${pet.emoji}</span>` : "";

    const item = document.createElement("div");
    item.className = "chat-msg";
    item.dataset.id = id;
    item.innerHTML = `
      <span class="avatar-fx ${auraFxClass(m.aura)} clickable-profile" data-uid="${escapeAttr(m.userId || "")}">
        <img class="avatar ${auraClass(msgXp)}" src="${avatarUrlFromId(m.avatar)}" alt="avatar" />
      </span>
      <div class="msg-body">
        <div class="msg-header">
          <span class="msg-name clickable-profile ${m.vip ? "user-name vip-name" : ""}" data-uid="${escapeAttr(m.userId || "")}">${escapeHTML(m.nome || "Anônimo")}</span>${m.vip ? '<span class="vip-badge" title="VIP">👑 VIP</span>' : ""}
          ${petHTML}
          <span class="msg-level">Nível ${levelFromXp(msgXp)}</span>
        </div>
        ${replyHTML}
        <span class="msg-text">${escapeHTML(m.text || "")}</span>
        <div class="msg-actions">
          <button type="button" class="msg-action-btn msg-reply-btn"
            data-id="${id}"
            data-name="${escapeAttr(m.nome || "Anônimo")}"
            data-text="${escapeAttr((m.text || "").slice(0, 80))}">↩ Responder</button>
          ${isOwn ? `<button type="button" class="msg-action-btn msg-delete-btn" data-id="${id}">🗑 Apagar</button>` : ""}
        </div>
      </div>
    `;
    return item;
  }

  replyPreviewCancel.addEventListener("click", () => setReplyingTo(null));

  // Delegação de eventos: funciona para qualquer mensagem, mesmo
  // as inseridas depois via docChanges().
  messagesEl.addEventListener("click", async (e) => {
    const replyBtn = e.target.closest(".msg-reply-btn");
    if (replyBtn) {
      setReplyingTo({
        id: replyBtn.dataset.id,
        nome: replyBtn.dataset.name,
        text: replyBtn.dataset.text
      });
      return;
    }

    const delBtn = e.target.closest(".msg-delete-btn");
    if (delBtn) {
      const ok = window.confirm("Apagar esta mensagem?");
      if (!ok) return;
      try {
        await deleteDoc(doc(db, "messages", delBtn.dataset.id));
      } catch (err) {
        console.error("Erro ao apagar mensagem:", err);
        feedback.textContent = "❌ Erro ao apagar: " + err.message;
        feedback.classList.add("err");
      }
      return;
    }

    const profileTrigger = e.target.closest(".clickable-profile");
    if (profileTrigger && profileTrigger.dataset.uid) {
      openProfileModal(db, profileTrigger.dataset.uid);
    }
  });

  // Único listener em tempo real para o chat, limitado às
  // últimas CHAT_MESSAGE_LIMIT mensagens.
  const q = query(collection(db, "messages"), orderBy("timestamp", "asc"), limit(CHAT_MESSAGE_LIMIT));

  onSnapshot(q, (snap) => {
    const wasNearBottom = isNearBottom();

    snap.docChanges().forEach((change) => {
      const id = change.doc.id;

      if (change.type === "removed") {
        const el = messageElements.get(id);
        if (el) el.remove();
        messageElements.delete(id);
        return;
      }

      const m = change.doc.data();

      if (change.type === "added") {
        if (messageElements.has(id)) return; // evita duplicar se o snapshot repetir o doc
        const el = buildMessageElement(id, m, uid);
        messageElements.set(id, el);
        const ref = messagesEl.children[change.newIndex] || null;
        messagesEl.insertBefore(el, ref);
      } else if (change.type === "modified") {
        const oldEl = messageElements.get(id);
        const newEl = buildMessageElement(id, m, uid);
        if (oldEl) {
          oldEl.replaceWith(newEl);
        } else {
          messagesEl.appendChild(newEl);
        }
        messageElements.set(id, newEl);
      }
    });

    // Scroll automático inteligente: só desce sozinho se já era a
    // primeira carga ou se o usuário já estava perto do fim —
    // assim não "puxa" quem está lendo mensagens antigas.
    if (!firstSnapshotHandled || wasNearBottom) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
    firstSnapshotHandled = true;
  }, (err) => {
    console.error("Erro ao ouvir chat:", err);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const now = Date.now();
    if (now - lastSentAt < CHAT_COOLDOWN_MS) {
      feedback.textContent = "⏳ Aguarde um instante antes de enviar outra mensagem.";
      feedback.className = "feedback info";
      return;
    }

    const text = input.value.trim().slice(0, CHAT_MAX_CHARS);
    if (!text) return;

    const submitBtn = form.querySelector("button[type=submit]");
    input.disabled = true;
    submitBtn.disabled = true;
    feedback.textContent = "Enviando...";
    feedback.className = "feedback info";

    try {
      const userSnap = await getDoc(userRef);
      const userData = userSnap.exists() ? userSnap.data() : {};
      const gained = applyPetBonus(XP_MESSAGE, userData.equippedPet);

      await addDoc(collection(db, "messages"), {
        userId: uid,
        nome: userData.apelido || "Anônimo",
        avatar: userData.avatar || DEFAULT_AVATAR_ID,
        xp: userData.xp || 0,
        pet: userData.equippedPet || null,
        aura: userData.equippedAura || null,
        vip: userData.vip || false,
        text,
        replyTo: replyingTo ? { id: replyingTo.id, nome: replyingTo.nome, text: replyingTo.text } : null,
        timestamp: serverTimestamp()
      });

      await updateDoc(userRef, {
        xp: increment(gained),
        totalMessages: increment(1)
      });

      lastSentAt = now;
      input.value = "";
      setReplyingTo(null);
      feedback.textContent = `✅ Enviado! +${gained} XP`;
      feedback.classList.remove("err");
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao enviar mensagem:", err);
      feedback.textContent = "❌ Erro ao enviar: " + err.message;
      feedback.classList.remove("ok");
      feedback.classList.add("err");
    } finally {
      input.disabled = false;
      submitBtn.disabled = false;
      input.focus();
    }
  });
}

// ============================================================
// CANAL VIP (#chat-vip) — mesma mecânica do chat público, porém
// numa coleção separada (messagesVip) e só é escutado (onSnapshot)
// se o usuário for VIP. Um usuário comum nunca chega a assinar
// essa coleção, então nunca recebe/visualiza mensagens VIP no
// cliente. IMPORTANTE: isso precisa ser reforçado também nas
// Firestore Rules (ver nota ao final do arquivo) — proteção só
// no cliente não é suficiente contra alguém editando o JS local.
// ============================================================
function setupChatVip(db, uid) {
  const messagesEl = document.getElementById("chat-vip-messages");
  const form = document.getElementById("form-chat-vip");
  const input = document.getElementById("chat-vip-input");
  const feedback = document.getElementById("chat-vip-feedback");
  const userRef = doc(db, "users", uid);

  const replyPreview = document.getElementById("chat-vip-reply-preview");
  const replyPreviewName = document.getElementById("chat-vip-reply-preview-name");
  const replyPreviewSnippet = document.getElementById("chat-vip-reply-preview-snippet");
  const replyPreviewCancel = document.getElementById("chat-vip-reply-preview-cancel");

  let replyingTo = null;
  let lastSentAt = 0;
  let firstSnapshotHandled = false;
  const messageElements = new Map();

  function setReplyingTo(data) {
    replyingTo = data;
    if (data) {
      replyPreviewName.textContent = data.nome;
      replyPreviewSnippet.textContent = data.text;
      replyPreview.classList.remove("hidden");
      input.focus();
    } else {
      replyPreview.classList.add("hidden");
    }
  }

  function isNearBottom(threshold = 90) {
    return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < threshold;
  }

  function buildMessageElement(id, m, currentUid) {
    const msgXp = m.xp || 0;
    const isOwn = m.userId === currentUid;
    const replyHTML = m.replyTo
      ? `<div class="msg-reply-quote">↪ <strong>${escapeHTML(m.replyTo.nome || "Anônimo")}</strong>: ${escapeHTML(m.replyTo.text || "")}</div>`
      : "";
    const pet = petById(m.pet);
    const petHTML = pet ? `<span class="msg-pet" title="${escapeAttr(pet.name)}">${pet.emoji}</span>` : "";

    const item = document.createElement("div");
    item.className = "chat-msg";
    item.dataset.id = id;
    item.innerHTML = `
      <span class="avatar-fx ${auraFxClass(m.aura)} clickable-profile" data-uid="${escapeAttr(m.userId || "")}">
        <img class="avatar ${auraClass(msgXp)}" src="${avatarUrlFromId(m.avatar)}" alt="avatar" />
      </span>
      <div class="msg-body">
        <div class="msg-header">
          <span class="msg-name clickable-profile user-name vip-name" data-uid="${escapeAttr(m.userId || "")}">${escapeHTML(m.nome || "Anônimo")}</span><span class="vip-badge" title="VIP">👑 VIP</span>
          ${petHTML}
          <span class="msg-level">Nível ${levelFromXp(msgXp)}</span>
        </div>
        ${replyHTML}
        <span class="msg-text">${escapeHTML(m.text || "")}</span>
        <div class="msg-actions">
          <button type="button" class="msg-action-btn msg-reply-btn"
            data-id="${id}"
            data-name="${escapeAttr(m.nome || "Anônimo")}"
            data-text="${escapeAttr((m.text || "").slice(0, 80))}">↩ Responder</button>
          ${isOwn ? `<button type="button" class="msg-action-btn msg-delete-btn" data-id="${id}">🗑 Apagar</button>` : ""}
        </div>
      </div>
    `;
    return item;
  }

  replyPreviewCancel.addEventListener("click", () => setReplyingTo(null));

  messagesEl.addEventListener("click", async (e) => {
    const replyBtn = e.target.closest(".msg-reply-btn");
    if (replyBtn) {
      setReplyingTo({ id: replyBtn.dataset.id, nome: replyBtn.dataset.name, text: replyBtn.dataset.text });
      return;
    }
    const delBtn = e.target.closest(".msg-delete-btn");
    if (delBtn) {
      const ok = window.confirm("Apagar esta mensagem?");
      if (!ok) return;
      try {
        await deleteDoc(doc(db, "messagesVip", delBtn.dataset.id));
      } catch (err) {
        console.error("Erro ao apagar mensagem VIP:", err);
        feedback.textContent = "❌ Erro ao apagar: " + err.message;
        feedback.classList.add("err");
      }
      return;
    }
    const profileTrigger = e.target.closest(".clickable-profile");
    if (profileTrigger && profileTrigger.dataset.uid) {
      openProfileModal(db, profileTrigger.dataset.uid);
    }
  });

  const q = query(collection(db, "messagesVip"), orderBy("timestamp", "asc"), limit(CHAT_MESSAGE_LIMIT));

  onSnapshot(q, (snap) => {
    const wasNearBottom = isNearBottom();
    snap.docChanges().forEach((change) => {
      const id = change.doc.id;
      if (change.type === "removed") {
        const el = messageElements.get(id);
        if (el) el.remove();
        messageElements.delete(id);
        return;
      }
      const m = change.doc.data();
      if (change.type === "added") {
        if (messageElements.has(id)) return;
        const el = buildMessageElement(id, m, uid);
        messageElements.set(id, el);
        const ref = messagesEl.children[change.newIndex] || null;
        messagesEl.insertBefore(el, ref);
      } else if (change.type === "modified") {
        const oldEl = messageElements.get(id);
        const newEl = buildMessageElement(id, m, uid);
        if (oldEl) { oldEl.replaceWith(newEl); } else { messagesEl.appendChild(newEl); }
        messageElements.set(id, newEl);
      }
    });
    if (!firstSnapshotHandled || wasNearBottom) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
    firstSnapshotHandled = true;
  }, (err) => {
    console.error("Erro ao ouvir chat VIP:", err);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const now = Date.now();
    if (now - lastSentAt < CHAT_COOLDOWN_MS) {
      feedback.textContent = "⏳ Aguarde um instante antes de enviar outra mensagem.";
      feedback.className = "feedback info";
      return;
    }
    const text = input.value.trim().slice(0, CHAT_MAX_CHARS);
    if (!text) return;

    const submitBtn = form.querySelector("button[type=submit]");
    input.disabled = true;
    submitBtn.disabled = true;
    feedback.textContent = "Enviando...";
    feedback.className = "feedback info";

    try {
      const userSnap = await getDoc(userRef);
      const userData = userSnap.exists() ? userSnap.data() : {};
      if (!userData.vip) {
        feedback.textContent = "❌ Apenas membros VIP podem enviar mensagens neste canal.";
        feedback.classList.add("err");
        return;
      }
      const gained = applyPetBonus(XP_MESSAGE, userData.equippedPet);

      await addDoc(collection(db, "messagesVip"), {
        userId: uid,
        nome: userData.apelido || "Anônimo",
        avatar: userData.avatar || DEFAULT_AVATAR_ID,
        xp: userData.xp || 0,
        pet: userData.equippedPet || null,
        aura: userData.equippedAura || null,
        vip: true,
        text,
        replyTo: replyingTo ? { id: replyingTo.id, nome: replyingTo.nome, text: replyingTo.text } : null,
        timestamp: serverTimestamp()
      });

      await updateDoc(userRef, { xp: increment(gained), totalMessages: increment(1) });

      lastSentAt = now;
      input.value = "";
      setReplyingTo(null);
      feedback.textContent = `✅ Enviado! +${gained} XP`;
      feedback.classList.remove("err");
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao enviar mensagem VIP:", err);
      feedback.textContent = "❌ Erro ao enviar: " + err.message;
      feedback.classList.remove("ok");
      feedback.classList.add("err");
    } finally {
      input.disabled = false;
      submitBtn.disabled = false;
      input.focus();
    }
  });
}

/**
 * Controla a troca de canal (Global/VIP) e o estado de bloqueio.
 * O listener do canal VIP (setupChatVip) só é criado na primeira
 * vez que confirmamos, via Firestore, que o usuário é VIP —
 * assim um usuário comum nunca chega a assinar messagesVip.
 */
function setupChatChannelSwitch(db, uid) {
  const switchButtons = document.querySelectorAll(".chat-channel-btn");
  const panelPublic = document.getElementById("chat-panel-public");
  const panelVip = document.getElementById("chat-panel-vip");
  const lockedBox = document.getElementById("chat-vip-locked");
  const vipContent = document.getElementById("chat-vip-content");

  let isVip = false;
  let vipChatStarted = false;

  switchButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      switchButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const channel = btn.dataset.channel;
      panelPublic.classList.toggle("active", channel === "public");
      panelVip.classList.toggle("active", channel === "vip");
    });
  });

  function render(d) {
    isVip = !!d.vip;
    const lockIcon = document.getElementById("chat-vip-lock-icon");
    if (lockIcon) lockIcon.classList.toggle("hidden", isVip);

    lockedBox.classList.toggle("hidden", isVip);
    vipContent.classList.toggle("hidden", !isVip);

    if (isVip && !vipChatStarted) {
      vipChatStarted = true;
      setupChatVip(db, uid);
    }
  }

  return { render };
}

// ============================================================
// RANKING (leaderboard global por XP, com nível, pet e aura)
// ============================================================
function setupRanking(db) {
  const listEl = document.getElementById("ranking-list");
  const feedback = document.getElementById("ranking-feedback");

  const q = query(collection(db, "users"), orderBy("xp", "desc"), limit(50));

  onSnapshot(q, (snap) => {
    listEl.innerHTML = "";

    if (snap.empty) {
      listEl.innerHTML = `<p class="ranking-empty">Ninguém na House ainda. Seja o primeiro a ganhar XP!</p>`;
      return;
    }

    let position = 0;
    snap.forEach((docSnap) => {
      position += 1;
      const d = docSnap.data();
      const xp = d.xp || 0;
      const row = document.createElement("div");
      row.className = "rank-row clickable-profile" + (position <= 3 ? ` top-${position}` : "");
      row.dataset.uid = docSnap.id;

      const { rank } = getRankInfo(xp);
      const pet = petById(d.equippedPet);
      const aura = auraById(d.equippedAura);
      const equipHTML = (pet || aura)
        ? `<div class="rank-equip">${pet ? `<span title="${escapeAttr(pet.name)}">${pet.emoji}</span>` : ""}${aura ? `<span title="${escapeAttr(aura.name)}">${aura.emoji}</span>` : ""}</div>`
        : "";

      row.innerHTML = `
        <span class="rank-pos">#${position}</span>
        <span class="avatar-fx ${auraFxClass(d.equippedAura)}">
          <img class="avatar ${auraClass(xp)}" src="${avatarUrlFromId(d.avatar)}" alt="avatar" />
        </span>
        <div class="rank-info">
          <div class="rank-name"><span class="${d.vip ? "user-name vip-name" : ""}">${escapeHTML(d.apelido || "Anônimo")}</span>${d.vip ? '<span class="vip-badge" title="VIP">👑 VIP</span>' : ""}</div>
          <div class="rank-xp">${xp} XP · Nível ${levelFromXp(xp)}</div>
          ${equipHTML}
        </div>
        <span class="rank-badge rank-${rank}">${rank}</span>
      `;
      listEl.appendChild(row);
    });
  }, (err) => {
    console.error("Erro ao ouvir ranking:", err);
    feedback.textContent = "❌ Erro ao carregar ranking: " + err.message;
    feedback.classList.add("err");
  });

  listEl.addEventListener("click", (e) => {
    const row = e.target.closest(".clickable-profile");
    if (row && row.dataset.uid) {
      openProfileModal(db, row.dataset.uid);
    }
  });
}

// ============================================================
// LOJA (pets compráveis com XP + auras visuais gratuitas)
// ============================================================
function setupShop(db, uid) {
  const userRef = doc(db, "users", uid);
  const petsGrid = document.getElementById("pets-grid");
  const aurasGrid = document.getElementById("auras-grid");
  const feedback = document.getElementById("loja-feedback");

  function renderPets(d) {
    const owned = d.ownedPets || [];
    const equipped = d.equippedPet || null;
    const xp = d.xp || 0;

    petsGrid.innerHTML = PETS.map((p) => {
      const isOwned = owned.includes(p.id);
      const isEquipped = equipped === p.id;
      let actionHTML;
      if (isEquipped) {
        actionHTML = `<span class="pet-tag equipped-tag">✓ Equipado</span>`;
      } else if (isOwned) {
        actionHTML = `<button type="button" class="btn-primary small pet-equip-btn" data-pet="${p.id}">Equipar</button>`;
      } else {
        const canAfford = xp >= p.cost;
        actionHTML = `<button type="button" class="btn-primary small pet-buy-btn" data-pet="${p.id}" ${canAfford ? "" : "disabled"}>Comprar · ${p.cost} XP</button>`;
      }
      return `
        <div class="pet-card ${isOwned ? "owned" : ""} ${isEquipped ? "equipped" : ""}">
          <div class="pet-emoji">${p.emoji}</div>
          <div class="pet-name">${escapeHTML(p.name)}</div>
          <div class="pet-bonus">+${Math.round(p.bonus * 100)}% XP</div>
          ${actionHTML}
        </div>
      `;
    }).join("");
  }

  function renderAuras(d) {
    const equippedAura = d.equippedAura || null;

    const noneCard = `
      <button type="button" class="aura-card ${!equippedAura ? "equipped" : ""}" data-aura="">
        <div class="aura-preview aura-preview-none"><span class="aura-preview-dot"></span></div>
        <div class="aura-name">Nenhuma</div>
      </button>
    `;

    const auraCards = AURAS.map((a) => `
      <button type="button" class="aura-card ${equippedAura === a.id ? "equipped" : ""}" data-aura="${a.id}">
        <div class="aura-preview ${a.cssClass}"><span class="aura-preview-dot"></span></div>
        <div class="aura-name">${a.emoji} ${escapeHTML(a.name)}</div>
      </button>
    `).join("");

    aurasGrid.innerHTML = noneCard + auraCards;
  }

  // Renderização acionada pelo listener único de users/{uid}
  // (ver setupUserRealtimeSync) — sem onSnapshot próprio aqui.
  function render(d) {
    renderPets(d);
    renderAuras(d);
  }

  petsGrid.addEventListener("click", async (e) => {
    const buyBtn = e.target.closest(".pet-buy-btn");
    const equipBtn = e.target.closest(".pet-equip-btn");

    if (buyBtn) {
      const petId = buyBtn.dataset.pet;
      const pet = petById(petId);
      if (!pet) return;
      buyBtn.disabled = true;
      feedback.textContent = "";
      feedback.className = "feedback";
      try {
        const snap = await getDoc(userRef);
        const d = snap.exists() ? snap.data() : {};
        const xp = d.xp || 0;
        if (xp < pet.cost) {
          feedback.textContent = "❌ XP insuficiente para comprar este pet.";
          feedback.classList.add("err");
          return;
        }
        await updateDoc(userRef, {
          xp: increment(-pet.cost),
          ownedPets: arrayUnion(petId)
        });
        feedback.textContent = `✅ ${pet.name} comprado! Vá em "Equipar" para usá-lo.`;
        feedback.classList.add("ok");
      } catch (err) {
        console.error("Erro ao comprar pet:", err);
        feedback.textContent = "❌ Erro ao comprar: " + err.message;
        feedback.classList.add("err");
      } finally {
        buyBtn.disabled = false;
      }
      return;
    }

    if (equipBtn) {
      const petId = equipBtn.dataset.pet;
      try {
        await updateDoc(userRef, { equippedPet: petId });
        feedback.textContent = "✅ Pet equipado!";
        feedback.className = "feedback ok";
      } catch (err) {
        console.error("Erro ao equipar pet:", err);
        feedback.textContent = "❌ Erro ao equipar: " + err.message;
        feedback.className = "feedback err";
      }
    }
  });

  aurasGrid.addEventListener("click", async (e) => {
    const card = e.target.closest(".aura-card");
    if (!card) return;
    const auraId = card.dataset.aura || null;
    try {
      await updateDoc(userRef, { equippedAura: auraId || null });
      feedback.textContent = "✅ Aura atualizada!";
      feedback.className = "feedback ok";
    } catch (err) {
      console.error("Erro ao equipar aura:", err);
      feedback.textContent = "❌ Erro ao equipar aura: " + err.message;
      feedback.className = "feedback err";
    }
  });

  return { render };
}

// ============================================================
// BLACK GARDEN — plantar/colher, com crescimento por timestamp
// (funciona offline: não existe job de servidor, o progresso é
// sempre recalculado a partir de Date.now() - plantadaEm).
// ============================================================
function setupGarden(db, uid) {
  const userRef = doc(db, "users", uid);
  const plotsEl = document.getElementById("garden-plots");
  const seedsGrid = document.getElementById("seeds-grid");
  const feedback = document.getElementById("garden-feedback");
  const levelValueEl = document.getElementById("garden-level-value");
  const slotsValueEl = document.getElementById("garden-slots-value");
  const discoveredValueEl = document.getElementById("garden-discovered-value");

  let currentGarden = [];
  let currentXp = 0;

  function renderSeeds() {
    seedsGrid.innerHTML = SEEDS.map((s) => {
      const canAfford = currentXp >= s.cost;
      const full = currentGarden.length >= GARDEN_MAX_SLOTS;
      const disabled = !canAfford || full;
      return `
        <div class="seed-card ${RARITY_CLASS[s.raridade]}">
          <div class="seed-emoji">${s.emoji}</div>
          <div class="seed-name">${escapeHTML(s.nome)}</div>
          <div class="seed-rarity">${s.raridade}</div>
          <div class="seed-meta">⏱ ${formatDuration(s.growthMs)} · +${s.xpReward} XP</div>
          <button type="button" class="btn-primary small seed-buy-btn" data-seed="${s.id}" ${disabled ? "disabled" : ""}>
            ${full ? "Jardim cheio" : `Plantar · ${s.cost} XP`}
          </button>
        </div>
      `;
    }).join("");
  }

  function renderPlots() {
    const usedSlots = currentGarden.length;
    slotsValueEl.textContent = `${usedSlots}/${GARDEN_MAX_SLOTS}`;

    if (usedSlots === 0) {
      plotsEl.innerHTML = `<p class="garden-empty">Seu jardim está vazio. Compre uma semente abaixo para começar.</p>`;
      return;
    }

    plotsEl.innerHTML = currentGarden.map((plant) => {
      const { pct, ready } = plantGrowth(plant);
      const seed = seedById(plant.seedId);
      const emoji = plantStageEmoji(seed ? seed.emoji : "🌱", pct);
      const remaining = Math.max(0, (plant.plantadaEm + plant.tempoCrescimento) - Date.now());
      return `
        <div class="plant-plot ${RARITY_CLASS[plant.raridade] || ""} ${ready ? "ready" : ""}" data-plant-id="${escapeAttr(plant.id)}">
          <div class="plant-emoji">${emoji}</div>
          <div class="plant-name">${escapeHTML(plant.nome)}</div>
          <div class="plant-rarity">${escapeHTML(plant.raridade)}</div>
          <div class="plant-progress-track"><div class="plant-progress-fill" style="width:${pct.toFixed(1)}%"></div></div>
          <div class="plant-status">${ready ? "🌟 Pronta para colher!" : plantStageLabel(pct) + " · " + formatDuration(remaining)}</div>
          ${ready ? `<button type="button" class="btn-primary small plant-harvest-btn" data-plant-id="${escapeAttr(plant.id)}">Colher</button>` : ""}
        </div>
      `;
    }).join("");
  }

  // Renderização acionada pelo listener único de users/{uid}
  // (ver setupUserRealtimeSync) — sem onSnapshot próprio aqui.
  function render(d) {
    currentGarden = d.garden || [];
    currentXp = d.xp || 0;
    levelValueEl.textContent = gardenLevelFromHarvests(d.totalHarvests || 0);
    discoveredValueEl.textContent = (d.plantsDiscovered || []).length;
    renderPlots();
    renderSeeds();
  }

  // Ticker local: atualiza barras/contadores a cada segundo sem
  // precisar de nenhum snapshot novo — é só matemática local.
  setInterval(() => {
    if (currentGarden.length > 0) renderPlots();
  }, 1000);

  seedsGrid.addEventListener("click", async (e) => {
    const btn = e.target.closest(".seed-buy-btn");
    if (!btn) return;
    const seed = seedById(btn.dataset.seed);
    if (!seed) return;

    btn.disabled = true;
    feedback.textContent = "";
    feedback.className = "feedback";
    try {
      const snap = await getDoc(userRef);
      const d = snap.exists() ? snap.data() : {};
      const xp = d.xp || 0;
      const garden = d.garden || [];

      if (xp < seed.cost) {
        feedback.textContent = "❌ XP insuficiente para comprar esta semente.";
        feedback.classList.add("err");
        return;
      }
      if (garden.length >= GARDEN_MAX_SLOTS) {
        feedback.textContent = "❌ Seu jardim está cheio. Colha uma planta para abrir espaço.";
        feedback.classList.add("err");
        return;
      }

      const newPlant = {
        id: makePlantId(),
        seedId: seed.id,
        nome: seed.nome,
        raridade: seed.raridade,
        nivel: 1,
        xp: 0,
        tempoCrescimento: seed.growthMs,
        plantadaEm: Date.now()
      };

      await updateDoc(userRef, {
        xp: increment(-seed.cost),
        garden: arrayUnion(newPlant)
      });
      feedback.textContent = `✅ ${seed.nome} plantada! Volte mais tarde para colher.`;
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao plantar semente:", err);
      feedback.textContent = "❌ Erro ao plantar: " + err.message;
      feedback.classList.add("err");
    } finally {
      btn.disabled = false;
    }
  });

  plotsEl.addEventListener("click", async (e) => {
    const btn = e.target.closest(".plant-harvest-btn");
    if (!btn) return;
    const plantId = btn.dataset.plantId;

    btn.disabled = true;
    feedback.textContent = "";
    feedback.className = "feedback";
    try {
      // Busca o doc fresco para pegar o objeto EXATO salvo no
      // Firestore — necessário para arrayRemove funcionar por
      // igualdade exata dos campos do objeto.
      const snap = await getDoc(userRef);
      const d = snap.exists() ? snap.data() : {};
      const garden = d.garden || [];
      const plant = garden.find((p) => p.id === plantId);

      if (!plant) {
        feedback.textContent = "❌ Esta planta não existe mais.";
        feedback.classList.add("err");
        return;
      }
      const { ready } = plantGrowth(plant);
      if (!ready) {
        feedback.textContent = "⏳ Esta planta ainda não está pronta para colher.";
        feedback.className = "feedback info";
        return;
      }

      const seed = seedById(plant.seedId);
      const baseReward = seed ? seed.xpReward : 10;
      const gained = applyPetBonus(baseReward, d.equippedPet);

      await updateDoc(userRef, {
        xp: increment(gained),
        garden: arrayRemove(plant),
        totalHarvests: increment(1),
        plantsDiscovered: arrayUnion(plant.seedId)
      });

      feedback.textContent = `✅ Colhido! +${gained} XP`;
      feedback.classList.add("ok");
    } catch (err) {
      console.error("Erro ao colher planta:", err);
      feedback.textContent = "❌ Erro ao colher: " + err.message;
      feedback.classList.add("err");
    } finally {
      btn.disabled = false;
    }
  });

  return { render };
}

// ============================================================
// SYNC ÚNICO DO DOCUMENTO DO USUÁRIO
// Um único onSnapshot em users/{uid} alimenta Perfil e Loja,
// em vez de cada aba abrir seu próprio listener no mesmo doc.
// ============================================================
function setupUserRealtimeSync(db, uid, controllers) {
  const userRef = doc(db, "users", uid);
  onSnapshot(userRef, (snap) => {
    if (!snap.exists()) return;
    const d = snap.data();
    controllers.forEach((ctrl) => ctrl && ctrl.render && ctrl.render(d));
  }, (err) => {
    console.error("Erro ao ouvir dados do usuário:", err);
  });
}

// ============================================================
// MODAL DE PERFIL (Discord-like) — abre ao clicar em avatar/nome
// de qualquer membro, no chat ou no ranking. Usa getDoc único
// (sem listener) para não acumular onSnapshot abertos.
// ============================================================
function setupProfileModal() {
  const modal = document.getElementById("profile-modal");
  const closeBtn = document.getElementById("modal-close");

  function close() {
    modal.classList.add("hidden");
    document.body.style.overflow = "";
  }

  closeBtn.addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close(); // clique fora da caixa fecha o modal
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.classList.contains("hidden")) close();
  });
}

async function openProfileModal(db, uid) {
  const modal = document.getElementById("profile-modal");
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";

  const modalBannerImg = document.getElementById("modal-banner-gif");
  const modalBannerWrap = document.getElementById("modal-banner");
  bindBannerFallback(modalBannerImg, modalBannerWrap);

  setText("modal-nome", "Carregando...");
  setText("modal-bio", "");
  setText("modal-xp", "—");
  setText("modal-level", "—");
  setText("modal-messages", "—");
  setText("modal-joined", "—");
  document.getElementById("modal-equip-row").innerHTML = "";
  document.getElementById("modal-achievements").innerHTML = "";
  document.getElementById("modal-avatar").src = "";
  renderProfileBanner(modalBannerImg, modalBannerWrap, "");
  renderMusicBlock(document.getElementById("modal-music-text"), document.getElementById("modal-music-link"), "");

  try {
    const snap = await getDoc(doc(db, "users", uid));
    if (!snap.exists()) {
      setText("modal-nome", "Membro não encontrado");
      setText("modal-bio", "Este perfil não existe mais.");
      return;
    }
    const d = snap.data();
    const xp = d.xp || 0;
    const avatarId = d.avatar || DEFAULT_AVATAR_ID;

    document.getElementById("modal-avatar").src = avatarUrlFromId(avatarId);
    document.getElementById("modal-avatar-wrap").className =
      "modal-avatar-wrap " + auraClass(xp) + " " + auraFxClass(d.equippedAura);

    const { rank } = getRankInfo(xp);
    const rankBadge = document.getElementById("modal-rank-badge");
    rankBadge.textContent = rank;
    rankBadge.className = "rank-badge rank-" + rank;

    setText("modal-nome", d.apelido || "Anônimo");
    setText("modal-level-tag", "Nível " + levelFromXp(xp));
    applyVipUI(document.getElementById("modal-nome"), document.getElementById("modal-vip-badge"), document.getElementById("modal-avatar-wrap"), d.vip);
    setText("modal-bio", d.bio || "Nenhuma bio ainda.");
    setText("modal-xp", xp);
    setText("modal-level", levelFromXp(xp));
    setText("modal-messages", d.totalMessages || 0);
    setText("modal-joined", formatJoinDate(d.createdAt));

    renderProfileBanner(
      modalBannerImg,
      modalBannerWrap,
      d.vip ? d.profileGif : "",
      d.profileGifPosX != null ? d.profileGifPosX : 50,
      d.profileGifPosY != null ? d.profileGifPosY : 50
    );
    renderMusicBlock(document.getElementById("modal-music-text"), document.getElementById("modal-music-link"), d.favoriteMusic);

    document.getElementById("modal-equip-row").innerHTML =
      petChipHTML(d.equippedPet) + auraChipHTML(d.equippedAura);

    renderAchievements(document.getElementById("modal-achievements"), d);
  } catch (err) {
    console.error("Erro ao carregar perfil:", err);
    setText("modal-nome", "Erro ao carregar perfil");
    setText("modal-bio", err.message || "Tente novamente.");
  }
}

// ============================================================
// RANK / XP / NÍVEL / AURA HELPERS
// ============================================================
function getRankInfo(xp) {
  let current = RANKS[0];
  let next = RANKS[1] || null;

  for (let i = 0; i < RANKS.length; i++) {
    if (xp >= RANKS[i].min) {
      current = RANKS[i];
      next = RANKS[i + 1] || null;
    }
  }

  return { rank: current.rank, currentMin: current.min, nextMin: next ? next.min : null };
}

function levelFromXp(xp) {
  return Math.floor((xp || 0) / XP_PER_LEVEL) + 1;
}

function gardenLevelFromHarvests(totalHarvests) {
  return Math.floor((totalHarvests || 0) / GARDEN_XP_PER_LEVEL) + 1;
}

function auraClass(xp) {
  return "aura-" + getRankInfo(xp || 0).rank;
}

function updateRankUI(xp) {
  const { rank, currentMin, nextMin } = getRankInfo(xp);
  const badge = document.getElementById("p-rank-badge");
  badge.textContent = rank;
  badge.className = "rank-badge rank-" + rank;

  const bar = document.getElementById("p-xp-bar");
  const nextLabel = document.getElementById("p-xp-next");

  if (nextMin === null) {
    bar.style.width = "100%";
    nextLabel.textContent = "rank máximo atingido!";
  } else {
    const progress = ((xp - currentMin) / (nextMin - currentMin)) * 100;
    bar.style.width = Math.max(4, Math.min(100, progress)) + "%";
    nextLabel.textContent = `faltam ${nextMin - xp} XP para o próximo rank`;
  }
}

// ============================================================
// HELPERS GERAIS
// ============================================================
function val(id) {
  return document.getElementById(id).value.trim();
}
function setText(id, text) {
  document.getElementById(id).textContent = text;
}
function setBtnLoading(btn, loading) {
  const label = btn.querySelector(".btn-label");
  const spinner = btn.querySelector(".btn-spinner");
  btn.disabled = loading;
  if (spinner) spinner.classList.toggle("hidden", !loading);
  if (label) label.style.opacity = loading ? "0.6" : "1";
}
function escapeHTML(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
function escapeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function todayString() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}


// ============================================================
// VIP — badge dourado + nome premium + aba VIP
// vip é um booleano em users/{uid}. Ativado manualmente pelo
// administrador no Firestore. Sem integração de pagamento.
// ============================================================
function applyVipUI(nameEl, badgeEl, avatarWrapEl, isVip) {
  const vip = !!isVip;
  if (nameEl) nameEl.classList.toggle("vip-name", vip);
  if (nameEl && !nameEl.classList.contains("user-name")) nameEl.classList.add("user-name");
  if (badgeEl) badgeEl.classList.toggle("hidden", !vip);
  if (avatarWrapEl) avatarWrapEl.classList.toggle("vip-glow", vip);
}

function setupVipTab() {
  const btn = document.getElementById("vip-buy-btn");
  const fb = document.getElementById("vip-feedback");
  if (btn) {
    btn.addEventListener("click", () => {
      if (fb) {
        fb.textContent = "💬 Entre em contato com a administração para adquirir o VIP.";
        fb.className = "feedback info";
      } else {
        alert("Entre em contato com a administração para adquirir o VIP.");
      }
    });
  }
  startVipCountdown();
}

// Contador regressivo de 24h — reinicia automaticamente ao zerar.
function startVipCountdown() {
  const h = document.getElementById("vip-cd-h");
  const m = document.getElementById("vip-cd-m");
  const s = document.getElementById("vip-cd-s");
  if (!h || !m || !s) return;

  const DURATION = 24 * 60 * 60 * 1000; // 24h
  const KEY = "hbc_vip_offer_end";
  let endAt = parseInt(localStorage.getItem(KEY) || "0", 10);
  const now = Date.now();
  if (!endAt || isNaN(endAt) || endAt <= now) {
    endAt = now + DURATION;
    localStorage.setItem(KEY, String(endAt));
  }

  const pad = (n) => String(n).padStart(2, "0");
  function tick() {
    let diff = endAt - Date.now();
    if (diff <= 0) {
      endAt = Date.now() + DURATION;
      localStorage.setItem(KEY, String(endAt));
      diff = DURATION;
    }
    const total = Math.floor(diff / 1000);
    h.textContent = pad(Math.floor(total / 3600));
    m.textContent = pad(Math.floor((total % 3600) / 60));
    s.textContent = pad(total % 60);
  }
  tick();
  if (window.__vipCdTimer) clearInterval(window.__vipCdTimer);
  window.__vipCdTimer = setInterval(tick, 1000);
}

