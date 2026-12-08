'use strict';
// Kino sur téléphone : remplace l'hôte Windows (WebView2) par un petit pont vers les applis Netflix, Prime Video et Disney+.
(function () {
  const ua = navigator.userAgent;
  const android = /Android/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const APPS = {
    netflix: { pkg: 'com.netflix.mediaclient', scheme: 'nflx', host: 'www.netflix.com' },
    prime: { pkg: 'com.amazon.avod.thirdpartyclient', scheme: 'aiv', host: 'www.primevideo.com' },
    disney: { pkg: 'com.disney.disneyplus', scheme: 'disneyplus', host: 'www.disneyplus.com' },
  };
  const svcOf = url => /netflix\.com/.test(url) ? 'netflix' : /primevideo\.com|amazon\./.test(url) ? 'prime' : /disneyplus\.com/.test(url) ? 'disney' : null;

  // Ouvre l'appli du service ; si elle n'est pas installée, le site s'ouvre à la place.
  function openApp(url) {
    const s = svcOf(url), app = APPS[s];
    if (!app || (!android && !ios)) { window.open(url, '_blank', 'noopener'); return; }
    const u = new URL(url);
    if (android) {
      location.href = `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=${app.pkg};S.browser_fallback_url=${encodeURIComponent(url)};end`;
      return;
    }
    // iOS : schéma de l'appli, puis le site si rien ne s'est ouvert.
    let left = false;
    const hide = () => { left = true; };
    document.addEventListener('visibilitychange', hide, { once: true });
    window.addEventListener('pagehide', hide, { once: true });
    location.href = `${app.scheme}://${app.host}${u.pathname}${u.search}`;
    setTimeout(() => { if (!left && !document.hidden) location.href = url; }, 1600);
  }

  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(() => { });
  }

  // Faux hôte : app.js parle à window.chrome.webview comme sur PC.
  const listeners = [];
  const reply = data => setTimeout(() => listeners.forEach(f => f({ data })), 0);
  const host = {
    addEventListener(type, f) { if (type === 'message') listeners.push(f); },
    postMessage(msg) {
      const [kind, a, b] = String(msg).split('\t');
      if (kind === 'play') {
        const title = (b || '').split('||')[0];
        if (title) copy(title);
        openApp(a);
      } else if (kind === 'open') openApp(a);
      else if (kind === 'accounts') reply('accounts\t' + JSON.stringify({ netflix: true, prime: true, disney: true }));
    },
  };
  // Sur téléphone, les comptes sont ceux des applis : on les tient pour connectés (pas de bandeau « connecte-toi »).
  const getItem = Storage.prototype.getItem;
  Storage.prototype.getItem = function (k) {
    if (/^kino\.p\..+\.accounts$/.test(k)) return '{"netflix":true,"prime":true,"disney":true}';
    return getItem.call(this, k);
  };
  window.chrome = window.chrome || {};
  window.chrome.webview = host;

  // Barre d'onglets du bas : une icône par onglet.
  const TAB_ICONS = {
    home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
    movie: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17M8 5v4.5M16 5v4.5"/>',
    tv: '<rect x="3" y="5.5" width="18" height="12" rx="2.5"/><path d="M8.5 21h7M12 17.5V21"/>',
    mylist: '<path d="M6.5 4h11a1 1 0 0 1 1 1v15.5l-6.5-4.2-6.5 4.2V5a1 1 0 0 1 1-1z"/>',
  };
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('#tabs [data-go]').forEach(b => {
      const d = TAB_ICONS[b.dataset.go];
      if (d) b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg><span>${b.textContent}</span>`;
    });
    const q = document.getElementById('q');
    if (q) q.setAttribute('enterkeyhint', 'search');
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));
  }
})();
