(() => {
  'use strict';
  // Ahora el chat vive en chat.js. Este script solo mantiene compatibilidad
  // con pegado de texto largo como archivo adjunto.
  document.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('message-input');
    if (!input) return;
    input.addEventListener('paste', event => {
      const pasted = event.clipboardData?.getData('text/plain') || '';
      if (pasted.length < 2400) return;
      event.preventDefault();
      const file = new File(
        [pasted],
        `texto-pegado-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`,
        { type: 'text/plain' }
      );
      if (window.ChatApp?.handleFiles) {
        window.ChatApp.handleFiles([file]).catch(() => {
          input.value += pasted;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
      }
    });
  });
})();
