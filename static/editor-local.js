// static/editor-local.js
import { EditorState } from 'https://esm.sh/@codemirror/state@6.0.1';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from 'https://esm.sh/@codemirror/view@6.0.1';
import { defaultKeymap, history } from 'https://esm.sh/@codemirror/commands@6.0.1';
import { javascript } from 'https://esm.sh/@codemirror/lang-javascript@6.2.1';
import { python } from 'https://esm.sh/@codemirror/lang-python@6.1.6';

const $ = id => document.getElementById(id);
let dirHandle = null;
let openTabs = new Map();
let activePath = null;
let view = null;
let cmState = null;

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3000);
}
window.notify = toast;

// Inicializar editor
async function initEditor() {
  if (view) return;
  const state = EditorState.create({
    doc: '',
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      keymap.of([...defaultKeymap, { key: 'Mod-s', run: () => { saveCurrent(); return true; } }]),
      EditorView.updateListener.of(update => {
        if (update.docChanged && activePath) {
          const tab = openTabs.get(activePath);
          if (tab) {
            tab.content = update.state.doc.toString();
            tab.dirty = true;
            renderTabs();
          }
        }
      })
    ]
  });
  view = new EditorView({ state, parent: $('editor-host') });
}

// Abrir carpeta local
async function openLocalWorkspace() {
  try {
    dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    $('workspace-name').textContent = dirHandle.name;
    $('workspace-name').classList.add('has-ws');
    $('empty-msg').textContent = 'Abre un archivo del explorador';
    $('empty-open-ws').style.display = 'none';
    await buildTree(dirHandle, $('tree'), '');
    toast(`Carpeta abierta: ${dirHandle.name}`);
  } catch (e) {
    if (e.name !== 'AbortError') toast('Error al abrir carpeta: ' + e.message);
  }
}

// Construir árbol
async function buildTree(handle, container, path) {
  container.innerHTML = '';
  for await (const entry of handle.values()) {
    if (entry.name.startsWith('.')) continue;
    
    const el = document.createElement('div');
    el.className = 'tree-item';
    const fullPath = path ? `${path}/${entry.name}` : entry.name;
    el.dataset.path = fullPath;
    el.style.paddingLeft = '10px';
    
    if (entry.kind === 'directory') {
      el.innerHTML = `<span class="twisty">▸</span><span class="icon">📁</span><span class="label">${entry.name}</span>`;
      el.addEventListener('click', async (e) => {
        e.stopPropagation();
        const twisty = el.querySelector('.twisty');
        let childContainer = el.nextElementSibling;
        if (twisty.textContent === '▸') {
          twisty.textContent = '▾';
          el.querySelector('.icon').textContent = '📂';
          if (!childContainer) {
            childContainer = document.createElement('div');
            el.after(childContainer);
            await buildTree(entry, childContainer, fullPath);
          }
          childContainer.style.display = 'block';
        } else {
          twisty.textContent = '▸';
          el.querySelector('.icon').textContent = '📁';
          if (childContainer) childContainer.style.display = 'none';
        }
      });
    } else {
      el.innerHTML = `<span class="twisty"></span><span class="icon">📄</span><span class="label">${entry.name}</span>`;
      el.addEventListener('click', () => openLocalFile(entry, fullPath));
    }
    container.append(el);
  }
}

// Abrir archivo local
async function openLocalFile(handle, path) {
  try {
    await initEditor();
    if (openTabs.has(path)) {
      activePath = path;
      renderTabs();
      view.setState(createStateFor(path));
      return;
    }
    const file = await handle.getFile();
    const content = await file.text();
    openTabs.set(path, { handle, content, dirty: false });
    activePath = path;
    renderTabs();
    view.setState(createStateFor(path));
    updateStatus();
  } catch (e) {
    toast('Error al abrir archivo: ' + e.message);
  }
}

function createStateFor(path) {
  const tab = openTabs.get(path);
  let langExt = [];
  if (path.endsWith('.js')) langExt = [javascript()];
  if (path.endsWith('.py')) langExt = [python()];
  
  return EditorState.create({
    doc: tab.content,
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      ...langExt,
      keymap.of([...defaultKeymap, { key: 'Mod-s', run: () => { saveCurrent(); return true; } }]),
      EditorView.updateListener.of(update => {
        if (update.docChanged) {
          tab.content = update.state.doc.toString();
          tab.dirty = true;
          renderTabs();
        }
      })
    ]
  });
}

function renderTabs() {
  const tabs = $('tabs');
  tabs.innerHTML = '';
  for (const [path, tab] of openTabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (path === activePath ? ' active' : '');
    el.innerHTML = `<span>${path.split('/').pop()}${tab.dirty ? ' •' : ''}</span><button class="close">×</button>`;
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('close')) {
        openTabs.delete(path);
        if (activePath === path) {
          activePath = openTabs.keys().next().value || null;
          if (activePath) {
            view.setState(createStateFor(activePath));
          } else {
            view.setState(EditorState.create({ doc: '' }));
          }
        }
        renderTabs();
        updateStatus();
      } else {
        activePath = path;
        view.setState(createStateFor(path));
        renderTabs();
        updateStatus();
      }
    });
    tabs.append(el);
  }
}

async function saveCurrent() {
  if (!activePath) return;
  const tab = openTabs.get(activePath);
  try {
    const writable = await tab.handle.createWritable();
    await writable.write(tab.content);
    await writable.close();
    tab.dirty = false;
    renderTabs();
    toast(`Guardado: ${activePath}`);
  } catch (e) {
    toast('Error al guardar: ' + e.message);
  }
}

function updateStatus() {
  if (!activePath) {
    $('status-file').textContent = 'Sin archivo';
    return;
  }
  $('status-file').textContent = activePath;
}

// Exponer al resto de la app
window.EditorApp = {
  openWorkspace: openLocalWorkspace,
  getActivePath: () => activePath,
  getMode: () => 'chat', // Fijamos a chat o edit según tu lógica
  getWorkspaceRoot: () => dirHandle ? dirHandle.name : null,
  applyPatchToEditor: async (path, newContent) => {
    if (openTabs.has(path)) {
      const tab = openTabs.get(path);
      tab.content = newContent;
      tab.dirty = true;
      const writable = await tab.handle.createWritable();
      await writable.write(newContent);
      await writable.close();
      tab.dirty = false;
      
      if (activePath === path) {
        view.setState(createStateFor(path));
      }
      renderTabs();
      toast(`Archivo ${path} actualizado`);
    } else {
      toast(`El archivo ${path} no está abierto (ábrelo para ver los cambios)`);
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  $('open-workspace').addEventListener('click', openLocalWorkspace);
  $('empty-open-ws').addEventListener('click', openLocalWorkspace);
  $('save-file').addEventListener('click', saveCurrent);
});
