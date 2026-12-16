// src/loader.js
(async () => {
  try {
    await import(chrome.runtime.getURL('src/content.js'));
  } catch (err) {
    console.error('[HushPrompt — Local AI Privacy Firewall] Failed to load module:', err);
  }
})();
