(() => {
  'use strict';

  const CODEMIRROR_VERSION = '6.0.1';
  let cmState = null;
  const openTabs = new Map();
  let activePath = null;
  let currentMode = 'chat';
  let workspaceRoot = null;

  let treeEntries = [];
  const collapsedDirs = new Set();
  let treeSelection = null;

  let browsePath = null;

  const $ = id => document.getElementById(id);

  function toast(msg, ms = 2500) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), ms);
  }
  window.notify = toast;

  async function api(url, opts = {}) {
    const res = await fetch(url, opts);
    if (!res.ok) {
      let msg = `Error ${res.status}`;
      try { msg = (await res.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    return res;
  }

  // ---------------------------------------------------------------- CodeMirror
  async function loadCodeMirror() {
    const [{ EditorState }, { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection }, { defaultKeymap, history, historyKeymap, indentWithTab }, { bracketMatching, foldGutter, indentOnInput, syntaxHighlighting, defaultHighlightStyle }, { autocompletion, completionKeymap }, { searchKeymap, highlightSelectionMatches }, { lintKeymap }] = await Promise.all([
      import(`https://esm.sh/@codemirror/state@${CODEMIRROR_VERSION}`),
      import(`https://esm.sh/@codemirror/view@${CODEMIRROR_VERSION}`),
      import(`https://esm.sh/@codemirror/commands@${CODEMIRROR_VERSION}`),
      import(`https://esm.sh/@codemirror/language@${CODEMIRROR_VERSION}`),
      import(`https://esm.sh/@codemirror/autocomplete@${CODEMIRROR_VERSION}`),
      import(`https://esm.sh/@codemirror/search@${CODEMIRROR_VERSION}`),
      import(`https://esm.sh/@codemirror/lint@${CODEMIRROR_VERSION}`),
    ]);
    return { EditorState, EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection, defaultKeymap, history, historyKeymap, indentWithTab, bracketMatching, foldGutter, indentOnInput, syntaxHighlighting, defaultHighlightStyle, autocompletion, completionKeymap, searchKeymap, highlightSelectionMatches, lintKeymap };
  }

  async function loadLanguage(language) {
    try {
      const map = {
        python: () => import('https://esm.sh/@codemirror/lang-python@6.1.6'),
        javascript: () => import('https://esm.sh/@codemirror/lang-javascript@6.2.1'),
        typescript: () => import('https://esm.sh/@codemirror/lang-javascript@6.2.1'),
        html: () => import('https://esm.sh/@codemirror/lang-html@6.4.7'),
        css: () => import('https://esm.sh/@codemirror/lang-css@6.2.1'),
        json: () => import('https://esm.sh/@codemirror/lang-json@6.0.1'),
        markdown: () => import('https://esm.sh/@codemirror/lang-markdown@6.2.3'),
        sql: () => import('https://esm.sh/@codemirror/lang-sql@6.6.0'),
        java: () => import('https://esm.sh/@codemirror/lang-java@6.0.1'),
        cpp: () => import('https://esm.sh/@codemirror/lang-cpp@6.0.2'),
        rust: () => import('https://esm.sh/@codemirror/lang-rust@6.0.1'),
        php: () => import('https://esm.sh/@codemirror/lang-php@6.0.1'),
        xml: () => import('https://esm.sh/@codemirror/lang-xml@6.0.2'),
      };
      const loader = map[language];
      if (!loader) return [];
      const mod = await loader();
      const fnName = Object.keys(mod).find(k => k.startsWith('lang') || k === 'javascript' || k === 'html' || k === 'css' || k === 'json' || k === 'markdown' || k === 'sql' || k === 'java' || k === 'cpp' || k === 'rust' || k === 'php' || k === 'xml');
      if (!fnName) return [];
      const fn = mod[fnName];
      if (language === 'javascript' || language === 'typescript') {
        return [fn(language === 'typescript' ? { typescript: true } : {})];
      }
      return [fn()];
    } catch (e) {
      console.warn('Lang load failed', language, e);
      return [];
    }
  }

  async function ensureEditor() {
    if (cmState) return cmState;
    const cm = await loadCodeMirror();
    const extensions = [
      cm.lineNumbers(),
      cm.highlightActiveLineGutter(),
      cm.highlightActiveLine(),
      cm.drawSelection(),
      cm.rectangularSelection(),
      cm.history(),
      cm.bracketMatching(),
      cm.foldGutter(),
      cm.indentOnInput(),
      cm.syntaxHighlighting(cm.defaultHighlightStyle, { fallback: true }),
      cm.autocompletion(),
      cm.highlightSelectionMatches(),
      cm.keymap.of([
        ...cm.defaultKeymap,
        ...cm.historyKeymap,
        ...cm.completionKeymap,
        ...cm.searchKeymap,
        ...cm.lintKeymap,
        cm.indentWithTab,
        { key: 'Mod-s', run: () => { saveCurrent(); return true; } },
      ]),
      cm.EditorView.theme({
        '&': { backgroundColor: '#1e1e1e', color: '#d4d4d4', height: '100%' },
        '.cm-content': { caretColor: '#aeafad', fontFamily: '"JetBrains Mono", Consolas, monospace' },
        '.cm-gutters': { backgroundColor: '#1e1e1e', color: '#858585', border: 'none' },
        '.cm-activeLineGutter': { backgroundColor: '#2a2a2a', color: '#c6c6c6' },
        '.cm-activeLine': { backgroundColor: '#262626' },
        '.cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#264f78 !important' },
        '.cm-cursor': { borderLeftColor: '#aeafad' },
      }),
    ];
    const state = cm.EditorState.create({ doc: '', extensions });
    const view = new cm.EditorView({ state, parent: $('editor-host') });
    cmState = { cm, view };
    return cmState;
  }

  async function openFile(path) {
    try {
      const { view } = await ensureEditor();
      if (openTabs.has(path)) {
        activePath = path;
        renderTabs();
        view.setState(createStateFor(path));
        updateStatus();
        highlightTreeSelection();
        return;
      }
      const res = await api(`/api/fs/read?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      openTabs.set(path, { content: data.content, language: data.language, dirty: false });
      activePath = path;
      renderTabs();
      const state = createStateFor(path);
      view.setState(state);
      updateStatus();
      highlightTreeSelection();
      $('empty-editor').style.display = 'none';
    } catch (e) {
      toast(`No se pudo abrir: ${e.message}`);
    }
  }

  function createStateFor(path) {
    const { cm } = cmState;
    const tab = openTabs.get(path);
    return cm.EditorState.create({
      doc: tab.content,
      extensions: [
        cm.lineNumbers(),
        cm.highlightActiveLineGutter(),
        cm.highlightActiveLine(),
        cm.drawSelection(),
        cm.history(),
        cm.bracketMatching(),
        cm.syntaxHighlighting(cm.defaultHighlightStyle, { fallback: true }),
        cm.keymap.of([
          ...cm.defaultKeymap,
          ...cm.historyKeymap,
          cm.indentWithTab,
          { key: 'Mod-s', run: () => { saveCurrent(); return true; } },
        ]),
        cm.EditorView.theme({
          '&': { backgroundColor: '#1e1e1e', color: '#d4d4d4', height: '100%' },
          '.cm-content': { caretColor: '#aeafad', fontFamily: '"JetBrains Mono", Consolas, monospace' },
          '.cm-gutters': { backgroundColor: '#1e1e1e', color: '#858585', border: 'none' },
          '.cm-activeLineGutter': { backgroundColor: '#2a2a2a', color: '#c6c6c6' },
          '.cm-activeLine': { backgroundColor: '#262626' },
          '.cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#264f78 !important' },
          '.cm-cursor': { borderLeftColor: '#aeafad' },
        }),
        cm.EditorView.updateListener.of(update => {
          if (!update.docChanged) return;
          const t = openTabs.get(path);
          if (!t) return;
          t.content = update.state.doc.toString();
          t.dirty = true;
          renderTabs();
        }),
      ],
    });
  }

  function renderTabs() {
    const tabs = $('tabs');
    tabs.replaceChildren();
    for (const [path, tab] of openTabs) {
      const el = document.createElement('div');
      el.className = 'tab' + (path === activePath ? ' active' : '');
      const label = document.createElement('span');
      label.textContent = path.split('/').pop() + (tab.dirty ? ' •' : '');
      label.title = path;
      const close = document.createElement('button');
      close.className = 'close';
      close.textContent = '×';
      close.title = 'Cerrar';
      close.addEventListener('click', e => {
        e.stopPropagation();
        closeTab(path);
      });
      el.append(label, close);
      el.addEventListener('click', () => switchTab(path));
      tabs.append(el);
    }
  }

  async function switchTab(path) {
    if (!openTabs.has(path)) return;
    activePath = path;
    renderTabs();
    const { view } = cmState;
    view.setState(createStateFor(path));
    updateStatus();
    highlightTreeSelection();
  }

  function closeTab(path) {
    const tab = openTabs.get(path);
    if (tab?.dirty && !confirm(`¿Cerrar ${path} sin guardar?`)) return;
    openTabs.delete(path);
    if (activePath === path) {
      const next = openTabs.keys().next().value;
      activePath = next || null;
      if (activePath) switchTab(activePath);
      else if (cmState) cmState.view.setState(createEmptyState());
    }
    renderTabs();
    updateStatus();
    highlightTreeSelection();
  }

  function createEmptyState() {
    const { cm } = cmState;
    return cm.EditorState.create({ doc: '', extensions: [cm.lineNumbers()] });
  }

  async function saveCurrent() {
    if (!activePath) { toast('No hay archivo abierto'); return; }
    const tab = openTabs.get(activePath);
    try {
      await api('/api/fs/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: activePath, content: tab.content }),
      });
      tab.dirty = false;
      renderTabs();
      toast(`Guardado: ${activePath}`);
    } catch (e) {
      toast(`No se pudo guardar: ${e.message}`);
    }
  }

  function updateStatus() {
    const fileEl = $('status-file');
    const langEl = $('status-lang');
    if (!activePath) {
      fileEl.textContent = 'Sin archivo';
      langEl.textContent = '';
      return;
    }
    fileEl.textContent = activePath;
    const tab = openTabs.get(activePath);
    langEl.textContent = tab ? tab.language : '';
  }

  // ---------------------------------------------------------------- Workspace
  async function refreshWorkspace() {
    try {
      const res = await api('/api/workspace');
      const data = await res.json();
      workspaceRoot = data.active || null;
      renderWorkspaceLabel();
      if (workspaceRoot) {
        $('empty-msg').textContent = 'Abre un archivo del explorador';
        $('empty-open-ws').style.display = 'none';
        await loadTree();
      } else {
        treeEntries = [];
        treeSelection = null;
        renderTree();
        $('empty-msg').textContent = 'Abre una carpeta para empezar';
        $('empty-open-ws').style.display = '';
      }
    } catch (e) {
      toast(`No se pudo leer el workspace: ${e.message}`);
    }
  }

  function renderWorkspaceLabel() {
    const el = $('workspace-name');
    if (!workspaceRoot) {
      el.textContent = 'Sin carpeta abierta';
      el.classList.remove('has-ws');
      el.title = '';
    } else {
      const parts = workspaceRoot.split(/[\\/]/).filter(Boolean);
      el.textContent = parts.slice(-2).join('/') || workspaceRoot;
      el.title = workspaceRoot;
      el.classList.add('has-ws');
    }
  }

  function openWorkspaceModal() {
    $('open-ws-modal').classList.add('show');
    browsePath = workspaceRoot || null;
    loadBrowse(browsePath);
    loadRecentIntoFooter();
  }

  function closeWorkspaceModal() {
    $('open-ws-modal').classList.remove('show');
  }

  async function loadRecentIntoFooter() {
    try {
      const res = await api('/api/workspace');
      const data = await res.json();
      const recent = data.recent || [];
      const el = $('recent-ws');
      if (!recent.length) { el.textContent = ''; return; }
      el.textContent = 'Recientes: ' + recent.slice(0, 3).map(r => r.path).join(' · ');
      el.title = recent.map(r => r.path).join('\n');
    } catch {}
  }

  async function loadBrowse(path) {
    const list = $('browse-list');
    list.replaceChildren();
    try {
      const qs = path ? `?path=${encodeURIComponent(path)}` : '';
      const res = await api(`/api/workspace/browse${qs}`);
      const data = await res.json();
      browsePath = data.path;
      $('browse-path').value = data.path;
      $('browse-up').disabled = !data.parent;

      for (const child of data.children) {
        const row = document.createElement('div');
        row.className = 'browse-item' + (child.kind === 'file' ? ' disabled' : '');
        row.innerHTML = `<span>${child.kind === 'dir' ? '📁' : '📄'}</span><span class="name"></span>`;
        row.querySelector('.name').textContent = child.name;
        if (child.kind === 'dir') {
          row.addEventListener('click', () => loadBrowse(child.path));
          row.addEventListener('dblclick', () => { browsePath = child.path; $('browse-path').value = child.path; });
        }
        list.append(row);
      }
      if (!data.children.length) {
        const empty = document.createElement('div');
        empty.className = 'browse-item disabled';
        empty.textContent = '(carpeta vacía)';
        list.append(empty);
      }
    } catch (e) {
      toast(`No se pudo navegar: ${e.message}`);
    }
  }

  async function confirmOpenWorkspace() {
    const target = browsePath || $('browse-path').value.trim();
    if (!target) { toast('Elige una carpeta'); return; }
    try {
      const res = await api('/api/workspace/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: target }),
      });
      const data = await res.json();
      workspaceRoot = data.active;
      closeWorkspaceModal();
      // limpiar estado del editor
      openTabs.clear();
      activePath = null;
      treeSelection = null;
      renderTabs();
      if (cmState) cmState.view.setState(createEmptyState());
      updateStatus();
      await refreshWorkspace();
      toast(`Carpeta abierta: ${workspaceRoot}`);
    } catch (e) {
      toast(`No se pudo abrir: ${e.message}`);
    }
  }

  // ---------------------------------------------------------------- Tree
  async function loadTree() {
    if (!workspaceRoot) { treeEntries = []; renderTree(); return; }
    try {
      const res = await api('/api/fs/tree');
      const data = await res.json();
      treeEntries = data.entries || [];
      renderTree();
    } catch (e) {
      toast(`No se pudo cargar el árbol: ${e.message}`);
    }
  }

  function buildTree(entries) {
    const root = { name: '', path: '', kind: 'dir', children: new Map() };
    for (const e of entries) {
      const parts = e.path.split('/');
      let node = root;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const isLast = i === parts.length - 1;
        if (!node.children.has(part)) {
          node.children.set(part, {
            name: part,
            path: parts.slice(0, i + 1).join('/'),
            kind: isLast ? e.kind : 'dir',
            isText: e.is_text,
            children: new Map(),
          });
        }
        node = node.children.get(part);
      }
    }
    return root;
  }

  function sortChildren(node) {
    const arr = [...node.children.values()];
    arr.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return arr;
  }

  function renderTree() {
    const tree = $('tree');
    tree.replaceChildren();
    if (!workspaceRoot) {
      const empty = document.createElement('div');
      empty.className = 'tree-item';
      empty.style.color = 'var(--text2)';
      empty.style.fontStyle = 'italic';
      empty.textContent = 'Sin carpeta abierta';
      tree.append(empty);
      return;
    }
    const root = buildTree(treeEntries);
    renderNode(root, tree, 0);
    highlightTreeSelection();
  }

  function renderNode(node, container, depth) {
    for (const child of sortChildren(node)) {
      const row = document.createElement('div');
      row.className = 'tree-item';
      row.dataset.path = child.path;
      row.dataset.kind = child.kind;
      row.style.paddingLeft = `${8 + depth * 12}px`;

      const twisty = document.createElement('span');
      twisty.className = 'twisty';
      if (child.kind === 'dir') {
        const isCollapsed = collapsedDirs.has(child.path);
        twisty.textContent = isCollapsed ? '▸' : '▾';
        twisty.addEventListener('click', e => {
          e.stopPropagation();
          if (collapsedDirs.has(child.path)) collapsedDirs.delete(child.path);
          else collapsedDirs.add(child.path);
          renderTree();
        });
      } else {
        twisty.textContent = '';
      }

      const icon = document.createElement('span');
      icon.className = 'icon';
      icon.textContent = child.kind === 'dir'
        ? (collapsedDirs.has(child.path) ? '📁' : '📂')
        : '📄';

      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = child.name;
      label.title = child.path;

      row.append(twisty, icon, label);

      if (child.kind === 'file') {
        row.addEventListener('click', () => {
          treeSelection = child.path;
          highlightTreeSelection();
          openFile(child.path);
        });
      } else {
        row.addEventListener('click', () => {
          treeSelection = child.path;
          highlightTreeSelection();
        });
      }

      row.addEventListener('contextmenu', e => {
        e.preventDefault();
        e.stopPropagation();
        treeSelection = child.path;
        highlightTreeSelection();
        openContextMenu(e.clientX, e.clientY, child);
      });

      container.append(row);

      if (child.kind === 'dir' && !collapsedDirs.has(child.path)) {
        renderNode(child, container, depth + 1);
      }
    }
  }

  function highlightTreeSelection() {
    document.querySelectorAll('.tree-item').forEach(el => {
      el.classList.toggle('active', el.dataset.path === treeSelection);
    });
  }

  // ---------------------------------------------------------------- Context menu
  function openContextMenu(x, y, node) {
    closeContextMenu();
    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.id = 'ctx-menu';
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;

    const items = [];
    if (node.kind === 'dir') {
      items.push(['Nuevo archivo…', () => promptCreateFile(node.path)]);
      items.push(['Nueva carpeta…', () => promptCreateDir(node.path)]);
    }
    items.push(['Renombrar…', () => promptRename(node.path)]);
    items.push(['Eliminar', () => confirmRemove(node.path, node.kind)]);

    for (const [label, fn] of items) {
      const item = document.createElement('div');
      item.className = 'ctx-item' + (label === 'Eliminar' ? ' danger' : '');
      item.textContent = label;
      item.addEventListener('click', () => {
        closeContextMenu();
        fn();
      });
      menu.append(item);
    }

    document.body.append(menu);
    setTimeout(() => {
      document.addEventListener('mousedown', onDocClickCtx);
    }, 0);
  }

  function onDocClickCtx(e) {
    const menu = $('ctx-menu');
    if (menu && !menu.contains(e.target)) closeContextMenu();
  }

  function closeContextMenu() {
    $('ctx-menu')?.remove();
    document.removeEventListener('mousedown', onDocClickCtx);
  }

  // ---------------------------------------------------------------- File actions
  function parentDir(p) {
    const i = p.lastIndexOf('/');
    return i === -1 ? '' : p.slice(0, i);
  }

  async function promptCreateFile(baseDir) {
    const name = prompt('Nombre del archivo (ej: utils.js):');
    if (!name) return;
    const rel = baseDir ? `${baseDir}/${name}` : name;
    try {
      await api('/api/fs/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: rel, kind: 'file' }),
      });
      await loadTree();
      await openFile(rel);
    } catch (e) {
      toast(`No se pudo crear: ${e.message}`);
    }
  }

  async function promptCreateDir(baseDir) {
    const name = prompt('Nombre de la carpeta:');
    if (!name) return;
    const rel = baseDir ? `${baseDir}/${name}` : name;
    try {
      await api('/api/fs/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: rel, kind: 'dir' }),
      });
      await loadTree();
    } catch (e) {
      toast(`No se pudo crear: ${e.message}`);
    }
  }

  async function promptRename(oldPath) {
    const current = oldPath.split('/').pop();
    const name = prompt('Nuevo nombre:', current);
    if (!name || name === current) return;
    const dir = parentDir(oldPath);
    const rel = dir ? `${dir}/${name}` : name;
    try {
      await api('/api/fs/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: oldPath, to: rel }),
      });
      // remapear pestañas
      const isDir = treeEntries.find(x => x.path === oldPath)?.kind === 'dir';
      for (const p of [...openTabs.keys()]) {
        if (p === oldPath) {
          const tab = openTabs.get(p);
          openTabs.delete(p);
          openTabs.set(rel, tab);
          if (activePath === p) activePath = rel;
        } else if (isDir && p.startsWith(oldPath + '/')) {
          const tab = openTabs.get(p);
          openTabs.delete(p);
          const np = rel + p.slice(oldPath.length);
          openTabs.set(np, tab);
          if (activePath === p) activePath = np;
        }
      }
      if (treeSelection === oldPath || (isDir && treeSelection?.startsWith(oldPath + '/'))) {
        treeSelection = rel;
      }
      await loadTree();
      renderTabs();
      updateStatus();
    } catch (e) {
      toast(`No se pudo renombrar: ${e.message}`);
    }
  }

  async function confirmRemove(path, kind) {
    const msg = kind === 'dir'
      ? `¿Eliminar la carpeta "${path}" y todo su contenido?`
      : `¿Eliminar "${path}"?`;
    if (!confirm(msg)) return;
    try {
      await api('/api/fs/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, recursive: true }),
      });
      for (const p of [...openTabs.keys()]) {
        if (p === path || p.startsWith(path + '/')) {
          openTabs.delete(p);
          if (activePath === p) activePath = null;
        }
      }
      if (activePath === null) {
        const next = openTabs.keys().next().value;
        if (next) {
          activePath = next;
          cmState?.view.setState(createStateFor(next));
        } else if (cmState) {
          cmState.view.setState(createEmptyState());
        }
      }
      if (treeSelection === path || treeSelection?.startsWith(path + '/')) {
        treeSelection = null;
      }
      renderTabs();
      updateStatus();
      await loadTree();
    } catch (e) {
      toast(`No se pudo borrar: ${e.message}`);
    }
  }

  // Atajos de teclado sobre el árbol
  document.addEventListener('keydown', e => {
    if (!treeSelection) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'F2') {
      e.preventDefault();
      promptRename(treeSelection);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      const node = treeEntries.find(x => x.path === treeSelection);
      confirmRemove(treeSelection, node?.kind || 'file');
    }
  });

  // ---------------------------------------------------------------- Exports
  window.EditorApp = {
    openFile,
    saveCurrent,
    loadTree,
    getActivePath: () => activePath,
    getMode: () => currentMode,
    getWorkspaceRoot: () => workspaceRoot,
    setMode: m => {
      currentMode = m;
      $('status-mode').textContent = 'Modo: ' + (m === 'edit' ? 'Editar' : 'Chat');
      $('mode-chat').classList.toggle('active', m === 'chat');
      $('mode-edit').classList.toggle('active', m === 'edit');
    },
    applyPatchToEditor: async (path, newContent) => {
      if (openTabs.has(path)) {
        openTabs.get(path).content = newContent;
        openTabs.get(path).dirty = false;
        if (activePath === path) {
          const { view } = cmState;
          view.setState(createStateFor(path));
        }
        renderTabs();
      } else {
        await openFile(path);
      }
    },
    openWorkspace: openWorkspaceModal,
    createFileIn: promptCreateFile,
    createDirIn: promptCreateDir,
    renamePath: promptRename,
    removePath: confirmRemove,
  };

  document.addEventListener('DOMContentLoaded', () => {
    refreshWorkspace();

    $('refresh-tree').addEventListener('click', loadTree);
    $('refresh-tree2').addEventListener('click', loadTree);
    $('save-file').addEventListener('click', saveCurrent);
    $('toggle-side').addEventListener('click', () => {
      const app = $('app');
      app.classList.toggle('side-collapsed');
    });
    $('toggle-chat').addEventListener('click', () => {
      $('app').classList.toggle('chat-collapsed');
    });
    $('mode-chat').addEventListener('click', () => window.EditorApp.setMode('chat'));
    $('mode-edit').addEventListener('click', () => window.EditorApp.setMode('edit'));

    $('open-workspace').addEventListener('click', openWorkspaceModal);
    $('empty-open-ws').addEventListener('click', openWorkspaceModal);
    $('open-ws-close').addEventListener('click', closeWorkspaceModal);
    $('open-ws-cancel').addEventListener('click', closeWorkspaceModal);
    $('open-ws-confirm').addEventListener('click', confirmOpenWorkspace);
    $('browse-home').addEventListener('click', () => loadBrowse(null));
    $('browse-up').addEventListener('click', () => {
      const parent = $('browse-path').value.split('/').slice(0, -1).join('/') || '/';
      loadBrowse(parent);
    });
    $('browse-go').addEventListener('click', () => {
      const p = $('browse-path').value.trim();
      if (p) loadBrowse(p);
    });
    $('browse-path').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const p = $('browse-path').value.trim();
        if (p) loadBrowse(p);
      }
    });

    $('new-file-btn').addEventListener('click', () => {
      const base = treeSelection && treeEntries.find(x => x.path === treeSelection && x.kind === 'dir')
        ? treeSelection
        : '';
      promptCreateFile(base);
    });
    $('new-folder-btn').addEventListener('click', () => {
      const base = treeSelection && treeEntries.find(x => x.path === treeSelection && x.kind === 'dir')
        ? treeSelection
        : '';
      promptCreateDir(base);
    });
  });
})();
