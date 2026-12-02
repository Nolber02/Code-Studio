(() => {
  'use strict';

  const CODEMIRROR_VERSION = '6.0.1';
  let cmState = null;
  const openTabs = new Map(); // path -> { content, language, dirty }
  let activePath = null;
  let currentMode = 'chat';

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
      cm.EditorView.updateListener.of(update => {
        if (!update.docChanged || !activePath) return;
        const tab = openTabs.get(activePath);
        if (!tab) return;
        tab.content = update.state.doc.toString();
        tab.dirty = true;
        renderTabs();
      }),
    ];
    const state = cm.EditorState.create({
      doc: '',
      extensions,
    });
    const view = new cm.EditorView({ state, parent: $('editor-host') });
    // ocultar empty-editor cuando haya contenido
    const empty = $('empty-editor');
    if (empty) empty.style.display = 'none';
    cmState = { cm, view };
    return cmState;
  }

  async function openFile(path) {
    try {
      const { cm, view } = await ensureEditor();
      if (openTabs.has(path)) {
        activePath = path;
        renderTabs();
        view.setState(createStateFor(path));
        return;
      }
      const res = await api(`/api/fs/read?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      openTabs.set(path, { content: data.content, language: data.language, dirty: false });
      activePath = path;
      renderTabs();
      const state = await createStateFor(path);
      view.setState(state);
      updateStatus();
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

  // ---------------------------------------------------------------- Tree
  let treeEntries = [];
  async function loadTree() {
    try {
      const res = await api('/api/fs/tree');
      const data = await res.json();
      treeEntries = data.entries || [];
      $('tree-root').textContent = data.root ? '' : '';
      renderTree();
    } catch (e) {
      toast(`No se pudo cargar el árbol: ${e.message}`);
    }
  }

  function renderTree() {
    const tree = $('tree');
    tree.replaceChildren();
    const groups = new Map();
    for (const entry of treeEntries) {
      const dir = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
      if (!groups.has(dir)) groups.set(dir, []);
      groups.get(dir).push(entry);
    }
    const sortedDirs = [...groups.keys()].sort();
    for (const dir of sortedDirs) {
      if (dir) {
        const header = document.createElement('div');
        header.className = 'tree-item';
        header.style.color = '#858585';
        header.textContent = '📁 ' + dir;
        tree.append(header);
      }
      for (const entry of groups.get(dir)) {
        const el = document.createElement('div');
        el.className = 'tree-item';
        el.dataset.path = entry.path;
        const name = entry.path.split('/').pop();
        const icon = entry.is_text ? '📄' : '📦';
        el.innerHTML = `<span>${icon}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis">${name}</span>`;
        el.title = entry.path;
        el.addEventListener('click', () => openFile(entry.path));
        tree.append(el);
      }
    }
    highlightTreeSelection();
  }

  function highlightTreeSelection() {
    document.querySelectorAll('.tree-item').forEach(el => {
      el.classList.toggle('active', el.dataset.path === activePath);
    });
  }

  // ---------------------------------------------------------------- Exports
  window.EditorApp = {
    openFile,
    saveCurrent,
    loadTree,
    getActivePath: () => activePath,
    getMode: () => currentMode,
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
        // cargar el archivo actualizado desde el servidor
        await openFile(path);
      }
    },
  };

  document.addEventListener('DOMContentLoaded', () => {
    loadTree();
    $('refresh-tree').addEventListener('click', loadTree);
    $('save-file').addEventListener('click', saveCurrent);
    $('toggle-side').addEventListener('click', () => {
      const app = $('app');
      const side = $('sidebar');
      const isHidden = side.style.display === 'none';
      side.style.display = isHidden ? '' : 'none';
    });
    $('toggle-chat').addEventListener('click', () => {
      $('app').classList.toggle('chat-collapsed');
    });
    $('mode-chat').addEventListener('click', () => window.EditorApp.setMode('chat'));
    $('mode-edit').addEventListener('click', () => window.EditorApp.setMode('edit'));
  });
})();
