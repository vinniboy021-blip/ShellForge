// Aplica o tema salvo antes do primeiro paint, pra nao "piscar" o tema
// errado. Precisa ser um arquivo externo (nao inline) para respeitar a
// Content-Security-Policy "script-src 'self'" do servidor.
(function () {
  'use strict';
  try {
    const t = localStorage.getItem('shellforge.theme');
    if (t && t !== 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (_) {
    // ignora - localStorage pode estar indisponivel (modo privado)
  }
})();
