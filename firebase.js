// ============================================================
// firebase.js — HOUSE BLACK CRY
// ============================================================
// Toda a lógica de conexão com o Firebase fica isolada aqui.
// initFirebase() inicializa os serviços E já loga o visitante
// anonimamente — não existe tela de login. O app.js só decide
// se mostra a tela de "criar personagem" (primeira vez) ou vai
// direto pro app (já tem apelido salvo). Timeout de segurança
// garante que nunca fica esperando para sempre.
//
// IMPORTANTE: este arquivo NÃO usa Firebase Storage. Não há
// upload de imagens em nenhum lugar do app — avatares são
// sempre escolhidos de uma lista fixa (ver AVATARS em app.js)
// e salvos no Firestore apenas como uma string de id.
// ============================================================

import { firebaseConfig, INIT_TIMEOUT_MS } from "./config.js";

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import {
  getFirestore,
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
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";

// Reexporta o que o app.js precisa, para não importar da CDN direto.
export {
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
};

let app = null;
let db = null;
let auth = null;

/**
 * Inicializa o Firebase e já loga o visitante anonimamente,
 * sem nenhuma tela de login. Resolve com { app, db, auth, user }.
 * Rejeita (nunca trava) se:
 *  - as chaves do config.js não foram preenchidas
 *  - o Firebase não responder dentro do INIT_TIMEOUT_MS
 *  - qualquer erro de inicialização/autenticação ocorrer
 */
export function initFirebase() {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    const timer = setTimeout(() => {
      finish(reject, new Error(
        "Tempo esgotado ao conectar com o Firebase. Verifique sua internet ou as chaves em config.js."
      ));
    }, INIT_TIMEOUT_MS);

    try {
      if (!firebaseConfig.apiKey || firebaseConfig.apiKey.includes("COLE_SUA_API_KEY")) {
        clearTimeout(timer);
        finish(reject, new Error(
          "Firebase não configurado. Preencha as chaves reais em config.js."
        ));
        return;
      }

      app = initializeApp(firebaseConfig);
      db = getFirestore(app);
      auth = getAuth(app);

      onAuthStateChanged(auth, (user) => {
        if (user) {
          clearTimeout(timer);
          finish(resolve, { app, db, auth, user });
        }
      }, (error) => {
        clearTimeout(timer);
        finish(reject, error);
      });

      // Login anônimo automático: dá um userId estável pro navegador
      // do visitante, sem precisar de nenhuma tela de login.
      signInAnonymously(auth).catch((error) => {
        clearTimeout(timer);
        finish(reject, error);
      });

    } catch (error) {
      clearTimeout(timer);
      finish(reject, error);
    }
  });
}

export function getInstances() {
  return { app, db, auth };
}
