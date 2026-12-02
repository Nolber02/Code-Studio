(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  let currentConvId = null;
  let conversations = [];
  let abortController = null;
  let isBusy = false;
  let attachedFiles = [];   // {filename, content, truncated}
  let attachedImages = [];  // {file, url}

  async function api(url, opts = {}) {
    const res = await fetch(url, opts);
    if (!res.ok) {
      let msg = `Error ${res.status}`;
      try { msg = (await res.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    return res;
  }

  function setBusy(value) {
    isBusy = value;
    const btn = $('send-btn');
    btn.classList.toggle('busy', value);
    btn.textContent = value ? 'Detener' : 'Enviar';
    $('attach-text').disabled = value;
    $('attach-image').disabled = value;
    updateSendButton();
  }

  function updateSendButton() {
    if (isBusy) { $('send-btn').disabled = false; return; }
    const hasText = $('message-input').value.trim().length > 0;
    $('send-btn').disabled = !hasText && !attachedFiles.length && !attachedImages.length;
  }

  function scrollBottom() {
    const m = $('messages');
    m.scrollTop = m.scrollHeight;
  }

  // ---------------------------------------------------------------- Markdown
  function escapeHtml(text) {
    const n = document.createElement('span');
    n.textContent = text;
    return n.innerHTML;
  }
  function renderMarkdown(bubble, text) {
    if (!window.marked) {
      bubble.innerHTML = `<p>${escapeHtml(text)}</p>`;
      return;
    }
    const raw = marked.parse(text, { breaks: true });
    bubble.innerHTML = window.DOMPurify ? DOMPurify.sanitize(raw) : escapeHtml(text);
    bubble.querySelectorAll('pre code').forEach(code => {
      if (window.hljs) {
        try { hljs.highlightElement(code); } catch {}
      }
    });
  }

  // ---------------------------------------------------------------- Conversations
  async function loadConversations(preferredId = null) {
    try {
      const res = await api('/api/conversations');
      conversations = await res.json();
      renderConvList();
      if (conversations.length) {
        const target = preferredId && conversations.some(c => c.id === preferredId)
          ? preferredId
          : (currentConvId && conversations.some(c => c.id === currentConvId) ? currentConvId : conversations[0].id);
        await selectConversation(target);
      } else {
        await createConversation();
      }
    } catch (e) {
      window.notify?.(e.message);
    }
  }

  function renderConvList() {
    const list = $('conv-list');
    list.replaceChildren();
    for (const conv of conversations) {
      const el = document.createElement('div');
      el.className = 'conv-item' + (conv.id === currentConvId ? ' active' : '');
      const title = document.createElement('span');
      title.textContent = conv.title || 'Nuevo chat';
      title.style.flex = '1';
      title.style.overflow = 'hidden';
      title.style.textOverflow = 'ellipsis';
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '×';
      del.addEventListener('click', e => { e.stopPropagation(); deleteConversation(conv.id); });
      el.append(title, del);
      el.addEventListener('click', () => selectConversation(conv.id));
      list.append(el);
    }
  }

  async function createConversation() {
    try {
      const res = await api('/api/conversations', { method: 'POST' });
      const conv = await res.json();
      conversations.unshift(conv);
      renderConvList();
      await selectConversation(conv.id);
    } catch (e) {
      window.notify?.(e.message);
    }
  }

  async function deleteConversation(id) {
    if (!confirm('¿Eliminar esta conversación?')) return;
    try {
      await api(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      conversations = conversations.filter(c => c.id !== id);
      if (currentConvId === id) currentConvId = null;
      renderConvList();
      if (conversations.length) await selectConversation(conversations[0].id);
      else await createConversation();
    } catch (e) {
      window.notify?.(e.message);
    }
  }

  async function selectConversation(id) {
    currentConvId = id;
    renderConvList();
    $('messages').replaceChildren();
    try {
      const res = await api(`/api/conversations/${encodeURIComponent(id)}/messages`);
      const messages = await res.json();
      if (id !== currentConvId) return;
      for (const m of messages) appendMessage(m.role, m.content);
      scrollBottom();
    } catch (e) {
      window.notify?.(e.message);
    }
  }

  function appendMessage(role, content) {
    const el = document.createElement('div');
    el.className = 'msg ' + role;
    if (role === 'assistant') renderMarkdown(el, content);
    else el.textContent = content;
    $('messages').append(el);
    scrollBottom();
    return el;
  }

  // ---------------------------------------------------------------- Attachments
  function renderAttachments() {
    const chips = $('attach-chips');
    chips.replaceChildren();
    attachedFiles.forEach((f, i) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = `📎 ${f.filename}`;
      const rm = document.createElement('button');
      rm.textContent = '×';
      rm.addEventListener('click', () => { attachedFiles.splice(i, 1); renderAttachments(); updateSendButton(); });
      chip.append(rm);
      chips.append(chip);
    });
    const imgList = $('image-preview-list');
    imgList.replaceChildren();
    attachedImages.forEach((img, i) => {
      const card = document.createElement('div');
      card.className = 'image-preview-item';
      const im = document.createElement('img');
      im.src = img.url;
      im.alt = img.file.name;
      const rm = document.createElement('button');
      rm.textContent = '×';
      rm.addEventListener('click', () => {
        URL.revokeObjectURL(img.url);
        attachedImages.splice(i, 1);
        renderAttachments();
        updateSendButton();
      });
      card.append(im, rm);
      imgList.append(card);
    });
  }

  async function handleFiles(files) {
    for (const file of files) {
      const form = new FormData();
      form.append('file', file);
      try {
        const res = await api('/api/upload', { method: 'POST', body: form });
        const data = await res.json();
        attachedFiles.push(data);
        renderAttachments();
      } catch (e) {
        window.notify?.(`${file.name}: ${e.message}`);
      }
    }
    updateSendButton();
  }

  async function addImageFiles(files) {
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    for (const file of files) {
      if (!allowed.has(file.type)) { window.notify?.('Formato no admitido'); continue; }
      if (file.size > 5 * 1024 * 1024) { window.notify?.('Máximo 5 MB por imagen'); continue; }
      if (attachedImages.length >= 3) { window.notify?.('Máximo 3 imágenes'); break; }
      attachedImages.push({ file, url: URL.createObjectURL(file) });
    }
    renderAttachments();
    updateSendButton();
  }

  function bytesToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',', 2)[1] || '');
      reader.onerror = () => reject(new Error(`No se pudo leer ${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  // ---------------------------------------------------------------- Patch rendering
  function parseUnifiedDiff(oldText, newText) {
    // diff simple línea a línea (no LCS completo, suficiente para preview)
    const oldLines = oldText.split('\n');
    const newLines = newText.split('\n');
    const out = [];
    let i = 0, j = 0;
    while (i < oldLines.length || j < newLines.length) {
      if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
        out.push({ type: 'ctx', text: oldLines[i] });
        i++; j++;
      } else if (j < newLines.length && (i >= oldLines.length || !oldLines.slice(i).includes(newLines[j]))) {
        out.push({ type: 'add', text: newLines[j] });
        j++;
      } else if (i < oldLines.length) {
        out.push({ type: 'del', text: oldLines[i] });
        i++;
      }
    }
    return out;
  }

  function renderPatchCard(patch) {
    const card = document.createElement('div');
    card.className = 'patch-card';
    card.dataset.patchId = patch.id;

    const head = document.createElement('div');
    head.className = 'patch-head';
    const pathEl = document.createElement('span');
    pathEl.className = 'path';
    pathEl.textContent = (patch.kind === 'delete' ? '🗑 ' : '📝 ') + patch.file;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const applyBtn = document.createElement('button');
    applyBtn.className = 'apply';
    applyBtn.textContent = 'Aplicar';
    const rejectBtn = document.createElement('button');
    rejectBtn.className = 'reject';
    rejectBtn.textContent = 'Rechazar';
    actions.append(applyBtn, rejectBtn);
    head.append(pathEl, actions);

    const diff = document.createElement('div');
    diff.className = 'patch-diff';

    if (patch.kind === 'delete') {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'Este patch elimina el archivo.';
      diff.append(empty);
    } else {
      const lines = parseUnifiedDiff(patch.old || '', patch.new || '');
      lines.slice(0, 400).forEach(line => {
        const row = document.createElement('div');
        row.className = 'line ' + line.type;
        const ln = document.createElement('span');
        ln.className = 'ln';
        ln.textContent = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
        const txt = document.createElement('span');
        txt.textContent = line.text;
        row.append(ln, txt);
        diff.append(row);
      });
      if (lines.length > 400) {
        const more = document.createElement('div');
        more.className = 'empty';
        more.textContent = `… ${lines.length - 400} líneas más`;
        diff.append(more);
      }
      if (!lines.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = 'Sin cambios visibles.';
        diff.append(empty);
      }
    }

    card.append(head, diff);

    applyBtn.addEventListener('click', async () => {
      try {
        if (patch.kind === 'delete') {
          await api('/api/fs/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: patch.file, patch_id: patch.id }),
          });
          window.EditorApp?.openFile?.(patch.file).catch(() => {});
        } else {
          await api('/api/fs/write', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: patch.file, content: patch.new, patch_id: patch.id }),
          });
          await window.EditorApp?.applyPatchToEditor?.(patch.file, patch.new);
        }
        actions.replaceChildren();
        const done = document.createElement('span');
        done.style.color = '#4ec9b0';
        done.style.fontSize = '11px';
        done.textContent = '✓ Aplicado';
        actions.append(done);
        window.EditorApp?.loadTree?.();
      } catch (e) {
        window.notify?.(`No se pudo aplicar: ${e.message}`);
      }
    });

    rejectBtn.addEventListener('click', async () => {
      actions.replaceChildren();
      const done = document.createElement('span');
      done.style.color = '#858585';
      done.style.fontSize = '11px';
      done.textContent = 'Rechazado';
      actions.append(done);
    });

    return card;
  }

  // ---------------------------------------------------------------- Send
  async function sendMessage() {
    if (isBusy) { abortController?.abort(); return; }
    const input = $('message-input');
    let text = input.value.trim();
    if (!text && !attachedFiles.length && !attachedImages.length) return;
    if (!currentConvId) return;

    // Adjuntar archivos como bloques de contexto
    if (attachedFiles.length) {
      const fileText = attachedFiles.map(f =>
        `--- Archivo: ${f.filename} ---\n${f.content}\n--- Fin del archivo ---`
      ).join('\n\n');
      text = `${text ? text + '\n\n' : ''}Analiza estos archivos:\n\n${fileText}`;
    }

    // Referencias @ruta
    const refs = [...text.matchAll(/@([\w./-]+)/g)].map(m => m[1]);

    const payload = {
      conv_id: currentConvId,
      message: text,
      edit_mode: window.EditorApp?.getMode?.() === 'edit',
      open_path: window.EditorApp?.getActivePath?.() || null,
      referenced_paths: refs,
      system_prompt: window.APP_CONFIG?.defaultSystemPrompt,
      temperature: window.EditorApp?.getMode?.() === 'edit' ? 0.2 : 0.7,
    };

    if (attachedImages.length) {
      try {
        payload.images = await Promise.all(attachedImages.map(async img => ({
          mime_type: img.file.type,
          data: await bytesToBase64(img.file),
        })));
      } catch (e) {
        window.notify?.(e.message);
        return;
      }
    }

    const filesBackup = [...attachedFiles];
    const imagesBackup = [...attachedImages];

    input.value = '';
    attachedFiles = [];
    attachedImages = [];
    renderAttachments();
    updateSendButton();

    // Mostrar en el chat el mensaje del usuario (sin el contenido completo de archivos)
    const displayText = text.replace(/--- Archivo:[\s\S]*?--- Fin del archivo ---/g, '').trim()
      || `[${filesBackup.length} archivo(s)] ${filesBackup.map(f => f.filename).join(', ')}`;
    const userEl = appendMessage('user', displayText);
    filesBackup.forEach(f => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.style.marginTop = '4px';
      chip.style.marginRight = '4px';
      chip.textContent = `📎 ${f.filename}`;
      userEl.append(chip);
    });
    imagesBackup.forEach(img => {
      const thumb = document.createElement('img');
      thumb.src = img.url;
      thumb.style.cssText = 'max-width:120px;border-radius:4px;margin-top:4px;margin-right:4px';
      userEl.append(thumb);
    });

    const assistantEl = appendMessage('assistant', '');
    const statusEl = document.createElement('div');
    statusEl.className = 'status-line';
    statusEl.innerHTML = '<span class="spinner"></span><span>Preparando…</span>';
    assistantEl.append(statusEl);

    abortController = new AbortController();
    setBusy(true);
    updateSendButton();

    let fullText = '';
    let lineDirty = false;
    let patchBuffer = '';

    try {
      const res = await api('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: abortController.signal,
      });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const eventText of events) {
          const lines = eventText.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            let data;
            try { data = JSON.parse(line.slice(6)); } catch { continue; }
            if (data.type === 'status') {
              statusEl.querySelector('span:last-child').textContent = data.message;
            } else if (data.type === 'vision') {
              const vision = document.createElement('div');
              vision.className = 'vision-block';
              vision.innerHTML = '<strong>Análisis visual</strong>';
              vision.append(document.createTextNode(data.text));
              assistantEl.append(vision);
            } else if (data.type === 'token') {
              patchBuffer += data.content;
              // filtrar bloques <<< ... >>>
              let cleaned = patchBuffer
                .replace(/<<<PATCH[\s\S]*?<<<END>>>/g, '')
                .replace(/<<<DELETE[^>]*>>>/g, '');
              if (cleaned.length > 0) {
                fullText += cleaned;
                lineDirty = true;
                patchBuffer = patchBuffer.slice(patchBuffer.length - (patchBuffer.length - cleaned.length));
                // re-render
                const bubble = document.createElement('div');
                renderMarkdown(bubble, fullText);
                // limpiar assistantEl excepto status/vision
                [...assistantEl.children].forEach(c => {
                  if (c !== statusEl && !c.classList.contains('vision-block') && !c.classList.contains('patch-card')) {
                    c.remove();
                  }
                });
                [...bubble.childNodes].forEach(n => assistantEl.append(n));
                scrollBottom();
              }
            } else if (data.type === 'patch') {
              const card = renderPatchCard(data);
              assistantEl.append(card);
              scrollBottom();
            } else if (data.type === 'error') {
              throw new Error(data.message);
            }
          }
        }
      }
      if (!fullText && !assistantEl.querySelector('.patch-card')) {
        assistantEl.textContent = 'La respuesta terminó sin contenido.';
      }
    } catch (e) {
      if (e.name === 'AbortError') {
        statusEl.textContent = 'Generación detenida.';
      } else {
        statusEl.textContent = 'Error: ' + e.message;
      }
    } finally {
      statusEl.remove();
      abortController = null;
      setBusy(false);
      updateSendButton();
      await loadConversations(currentConvId);
    }
  }

  // ---------------------------------------------------------------- Init
  document.addEventListener('DOMContentLoaded', () => {
    $('send-btn').addEventListener('click', sendMessage);
    $('message-input').addEventListener('input', updateSendButton);
    $('message-input').addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });
    $('attach-text').addEventListener('click', () => $('file-input-text').click());
    $('attach-image').addEventListener('click', () => $('file-input-image').click());
    $('file-input-text').addEventListener('change', e => {
      handleFiles([...e.target.files]);
      e.target.value = '';
    });
    $('file-input-image').addEventListener('change', e => {
      addImageFiles([...e.target.files]);
      e.target.value = '';
    });
    $('new-chat').addEventListener('click', createConversation);

    window.APP_CONFIG = window.APP_CONFIG || {};
    window.ChatApp = { handleFiles, addImageFiles, loadConversations };
    loadConversations();
  });
})();
