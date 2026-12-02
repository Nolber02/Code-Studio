(() => {
  'use strict';
  // La lógica de imágenes vive en chat.js. Este script solo expone utilidades
  // por compatibilidad y limpia previews al cerrar.
  document.addEventListener('DOMContentLoaded', () => {
    // Ya no hay override de fetch ni de appendMessage: chat.js controla todo.
    // El selector de modelo se eliminó: el backend decide coder vs visión.
  });
  window.addEventListener('beforeunload', () => {
    document.querySelectorAll('.image-preview-item img').forEach(img => {
      if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    });
  });
})();
