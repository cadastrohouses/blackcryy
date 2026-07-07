// ============================================================
// config.js — HOUSE BLACK CRY
// ============================================================
// Cole aqui as chaves do SEU projeto Firebase.
// Onde pegar: console.firebase.google.com > Configurações do
// projeto > Geral > "Seus apps" > SDK setup and configuration.
//
// IMPORTANTE: sem essas chaves corretas o app NÃO vai travar —
// ele vai mostrar uma tela de erro explicando o problema
// (ver firebase.js / app.js). Mas para o app funcionar de
// verdade, preencha os valores abaixo.
//
// Este projeto NÃO usa Firebase Storage (não há upload de
// imagens em nenhuma parte do app), então não é necessário
// nenhum bucket de storage configurado.
// ============================================================

export const firebaseConfig = {
  apiKey: "AIzaSyBt_Dw5rHk8NT7uTb4CVUay_tEnOLFdMic",
  authDomain: "house-f7f2b.firebaseapp.com",
  projectId: "house-f7f2b",
  messagingSenderId: "1031131447913",
  appId: "1:1031131447913:web:5e0070d320f6ca80bbd8f8"
};

// Tempo máximo (ms) que o app espera o Firebase inicializar
// antes de desistir e mostrar a tela de erro. Isso é o que
// GARANTE que nunca fica em loading infinito.
export const INIT_TIMEOUT_MS = 8000;
