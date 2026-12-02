# Code Studio — Chat IA local con Ollama

[![Python](https://img.shields.io/badge/Python-3.11%2B-blue?logo=python&logoColor=white)](https://www.python.org/)
[![Flask](https://img.shields.io/badge/Flask-3.x-black?logo=flask&logoColor=white)](https://flask.palletsprojects.com/)
[![Ollama](https://img.shields.io/badge/Ollama-local-orange?logo=ollama&logoColor=white)](https://ollama.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Aplicación web de chat y edición de código en español construida con **Flask** y **Ollama**. Permite mantener conversaciones locales, adjuntar archivos de texto o código, analizar imágenes con un modelo de visión y **aplicar cambios directamente sobre los archivos del proyecto** mediante un protocolo de patches. El historial se guarda en SQLite.

> **100% local por defecto.** Ningún mensaje sale de tu equipo salvo que actives la búsqueda web opcional.

## Tabla de contenidos

- [Características](#características)
- [Arquitectura](#arquitectura)
- [Requisitos](#requisitos)
- [Instalación local](#instalación-local)
- [Uso](#uso)
- [Configuración](#configuración)
- [Protocolo de edición de archivos](#protocolo-de-edición-de-archivos)
- [Búsqueda web](#búsqueda-web)
- [Despliegue con GitHub Actions y ngrok](#despliegue-con-github-actions-y-ngrok)
- [Límites](#límites)
- [Privacidad](#privacidad)
- [Solución de problemas](#solución-de-problemas)
- [Tecnologías](#tecnologías)
- [Contribuir](#contribuir)
- [Licencia](#licencia)

---

## Características

- **Chat persistente:** crea, selecciona y elimina conversaciones; el historial se guarda en SQLite.
- **Editor de código integrado:** CodeMirror 6 con resaltado, pestañas, guardado con `Ctrl+S` y árbol de archivos del proyecto.
- **Modo Editar:** el modelo propone patches completos de archivo con vista diff y botones para aplicar o rechazar.
- **Control de concurrencia:** el backend verifica que el archivo no haya cambiado después de crear la propuesta.
- **Multimodal:** adjunta hasta tres imágenes JPEG, PNG o WebP por mensaje.
- **Adjuntos de texto y código:** hasta 1 MB por archivo.
- **Búsqueda web opcional:** Ollama Web Search, Tavily o DuckDuckGo como fallback.
- **Referencias `@ruta`:** escribe `@app.py` en el chat para incluir ese archivo como contexto.
- **Interfaz adaptable:** compatible con escritorio y dispositivos móviles.
- **Streaming SSE:** la respuesta se muestra token a token con estados de visión, generación y fallback.
- **Renderizado seguro:** Markdown con DOMPurify y resaltado de código con Highlight.js.

---

## Arquitectura

```text
┌─────────────┐ SSE ┌──────────────┐ HTTP ┌──────────┐
│ Navegador   │────►│ Flask        │────►│ Ollama   │
│ CodeMirror  │◄────│ app.py       │◄────│ Server   │
└─────────────┘     └──────┬───────┘     └──────────┘
                           │
                    ┌──────▼───────┐
                    │ SQLite       │
                    │ chat_history │
                    └──────────────┘
```

- **`app.py`**: API de conversaciones, sistema de archivos, chat, imágenes y cargas.
- **`templates/index.html`**: interfaz de tres paneles: árbol, editor y chat.
- **`static/editor.js`**: CodeMirror 6, pestañas, guardado y explorador de archivos.
- **`static/chat.js`**: conversaciones, streaming SSE, adjuntos, parches y Markdown.
- **`static/chat-enhancements.js`**: conversión de texto largo pegado en adjuntos.
- **`static/multimodal.js`**: utilidades de imágenes.
- **`bootstrap.py`**: instalación de Ollama, descarga de modelos y arranque de servicios.
- **`.github/workflows/deploy-ai-web.yml`**: despliegue efímero con túnel ngrok.

Los patches propuestos se guardan en la tabla `pending_patches` junto con el contenido original. Antes de aplicarlos, el backend comprueba que el archivo siga siendo el mismo.

---

## Requisitos

- Python 3.11 o superior.
- [Ollama](https://ollama.com/download) instalado y accesible desde Flask.
- Espacio en disco y RAM suficientes para los modelos seleccionados.
- Navegador moderno con soporte para módulos ES.

### Modelos recomendados

| Rol | Modelo por defecto | Tamaño aproximado | Alternativa |
|---|---|---:|---|
| Chat y código | `qwen2.5-coder:14b` | ~9 GB | `qwen2.5-coder:7b` |
| Visión | `qwen2.5vl:3b` | ~3 GB | — |

---

## Instalación local

### 1. Clona el repositorio

```bash
git clone https://github.com/Nolber02/test-IA.git
cd test-IA
```

### 2. Crea y activa un entorno virtual

```bash
python -m venv .venv
```

Linux o macOS:

```bash
source .venv/bin/activate
```

Windows PowerShell:

```powershell
.venv\Scripts\Activate.ps1
```

### 3. Instala las dependencias

```bash
python -m pip install -r requirements.txt
```

### 4. Descarga los modelos

```bash
ollama pull qwen2.5-coder:14b
ollama pull qwen2.5vl:3b
```

### 5. Arranca la aplicación

```bash
python app.py
```

Después abre:

```text
http://localhost:5000
```

También puedes usar el aprovisionador automático:

```bash
python bootstrap.py
```

Detecta el sistema operativo, inicia Ollama, descarga los modelos y levanta Flask. Puede iniciar ngrok si está configurado.

---

## Uso

### Modo Chat

Escribe tu pregunta y pulsa `Enter`. Usa `Shift+Enter` para insertar un salto de línea.

Desde el chat puedes:

- Adjuntar archivos de texto o código con el botón `📎`.
- Adjuntar imágenes con el botón `🖼`.
- Referenciar un archivo escribiendo `@ruta/relativa`.
- Crear, seleccionar y eliminar conversaciones.
- Guardar cambios del editor con `Ctrl+S`.

### Modo Editar

Pulsa **Editar** en la barra superior. El modelo responderá usando los bloques de patch reconocidos por la aplicación.

Cada propuesta puede:

- **Aplicar:** escribe el contenido propuesto en el archivo y actualiza el editor.
- **Rechazar:** descarta la propuesta.

Si el archivo cambió después de generar el patch, el backend rechazará la aplicación con un error `409`.

---

## Configuración

| Variable | Valor predeterminado | Uso |
|---|---|---|
| `OLLAMA_MODEL` | `qwen2.5-coder:14b` | Modelo principal para chat y código. |
| `OLLAMA_VISION_MODEL` | `qwen2.5vl:3b` | Modelo para analizar imágenes. |
| `OLLAMA_HOST` | Cliente Ollama predeterminado | Dirección del servidor Ollama. |
| `PORT` | `5000` | Puerto HTTP de Flask. |
| `CHAT_DB_PATH` | `chat_history.db` junto a `app.py` | Ruta de la base SQLite. |
| `PROJECT_ROOT` | `workspace/` junto a `app.py` | Raíz editable del proyecto. |
| `OLLAMA_API_KEY` | Sin configurar | Habilita Ollama Web Search. |
| `TAVILY_API_KEY` | Sin configurar | Habilita Tavily. |

### Cambiar el modelo de visión

Linux o macOS:

```bash
export OLLAMA_VISION_MODEL=qwen2.5vl:3b
python app.py
```

Windows PowerShell:

```powershell
$env:OLLAMA_VISION_MODEL="qwen2.5vl:3b"
python app.py
```

Reinicia Flask después de cambiar una variable. Comprueba los modelos instalados con:

```bash
ollama list
```

---

## Protocolo de edición de archivos

En modo Editar, el backend añade al prompt del sistema un protocolo estricto.

### Modificar o crear un archivo

```text
<<<PATCH path="ruta/relativa.py">>>
<contenido COMPLETO nuevo del archivo>
<<<END>>>
```

### Eliminar un archivo

```text
<<<DELETE path="ruta/relativa.py">>>
```

### Reglas

- Solo se permiten rutas dentro de `PROJECT_ROOT`.
- Se debe enviar el contenido completo del archivo, nunca fragmentos parciales ni marcadores como `...`.
- El backend valida la ruta, el tamaño y el estado de concurrencia.
- El tamaño máximo de un archivo editable es 2 MB.
- Los patches quedan guardados en `pending_patches`.
- Aplicar un patch marca la fila como aplicada y impide reutilizarla.
- Si el archivo cambia entre la propuesta y la aplicación, devuelve `409`.

---

## Búsqueda web

La búsqueda requiere Internet y al menos una clave configurada:

- **Ollama Web Search:** `OLLAMA_API_KEY`.
- **Tavily:** `TAVILY_API_KEY`.
- **DuckDuckGo:** fallback sin clave.

La búsqueda solo se activa como rescate cuando el modelo principal falla. Los resultados se presentan como contenido no confiable para reducir ataques de inyección de instrucciones.

La búsqueda web se omite para mensajes que contienen imágenes.

---

## Despliegue con GitHub Actions y ngrok

El flujo se encuentra en:

```text
.github/workflows/deploy-ai-web.yml
```

Puedes iniciarlo manualmente desde:

```text
Actions → Deploy AI Web App → Run workflow
```

La ejecución es efímera: al finalizar o cancelarse se eliminan los procesos, modelos, base de datos y túnel.

### Secretos necesarios

| Secreto | Obligatorio | Uso |
|---|---:|---|
| `NGROK_AUTH_TOKEN` | Sí | Abre el túnel público. |
| `OLLAMA_API_KEY` | No | Búsqueda con Ollama. |
| `TAVILY_API_KEY` | No | Búsqueda con Tavily. |

### Qué hace el workflow

1. Descarga el repositorio.
2. Libera espacio en disco.
3. Configura Python 3.11 con caché de pip.
4. Guarda y restaura los modelos de Ollama.
5. Ejecuta `bootstrap.py`.
6. Inicia Ollama, descarga los modelos y levanta Flask.
7. Abre el túnel ngrok y mantiene activos los procesos.

### Configurar el dominio de ngrok

El workflow puede usar `NGROK_STATIC_URL`. Cambia su valor por tu dominio reservado:

```text
https://tu-dominio.ngrok-free.app
```

Si no defines un dominio fijo, ngrok genera una URL aleatoria en cada ejecución.

> El runner estándar tiene aproximadamente 14 GB utilizables. Con `qwen2.5-coder:14b` y `qwen2.5vl:3b` el margen puede ser insuficiente. En ese caso, cambia a `qwen2.5-coder:7b` en el bloque `env` del workflow.

---

## Límites

| Recurso | Límite |
|---|---:|
| Archivo de texto o código | 1 MB por archivo |
| Texto devuelto por `/api/upload` | 50 000 caracteres |
| Imágenes | 3 por mensaje |
| Tamaño por imagen | 5 MB |
| Tamaño total de imágenes | 10 MB |
| Formatos de imagen | JPEG, PNG y WebP |
| Archivo editable | 2 MB |
| Petición HTTP completa | 15 MB |
| Entradas del árbol de archivos | 800 |
| Resultados de búsqueda | 5 |

No se admiten archivos binarios ni PDF en la ruta actual de carga.

---

## Privacidad

- El historial se guarda en `chat_history.db` o en la ruta indicada por `CHAT_DB_PATH`.
- Los mensajes y archivos se procesan en el servidor Ollama configurado.
- Si Ollama está instalado localmente, los datos no salen del equipo.
- Si activas búsqueda web, las consultas se envían al proveedor correspondiente.
- No expongas el servidor Ollama directamente a Internet.
- Usa ngrok únicamente para el puerto de Flask y protege el acceso.

---

## Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| `model not found` | El modelo no está instalado | Ejecuta `ollama list` y `ollama pull <modelo>`. |
| No conecta con Ollama | El servicio está detenido o `OLLAMA_HOST` es incorrecto | Ejecuta `ollama serve` y verifica la variable. |
| No analiza imágenes | Falta el modelo de visión | Ejecuta `ollama pull qwen2.5vl:3b` y reinicia Flask. |
| Patch rechazado con `409` | El archivo cambió después de generar el patch | Recarga el archivo y vuelve a solicitar el cambio. |
| ngrok no abre el túnel | Token inválido o dominio ocupado | Revisa `NGROK_AUTH_TOKEN` y `NGROK_STATIC_URL`. |
| `No space left on device` | El runner se quedó sin disco | Usa `qwen2.5-coder:7b` o un runner con más espacio. |
| El editor no carga | CodeMirror no puede cargarse desde la CDN | Permite `esm.sh` en la red o el proxy. |

---

## Tecnologías

- **Backend:** Python, Flask, SQLite, cliente Ollama, `ddgs` y `requests`.
- **Frontend:** HTML, CSS, JavaScript, CodeMirror 6, Marked, DOMPurify y Highlight.js.
- **Aprovisionamiento:** `bootstrap.py` multiplataforma.
- **CI/CD:** GitHub Actions y ngrok.

---

## Contribuir

1. Haz un fork del repositorio.
2. Crea una rama:

```bash
git checkout -b feature/mi-mejora
```

3. Ejecuta la comprobación básica antes de confirmar:

```bash
python -m compileall -q app.py bootstrap.py
```

4. Abre un Pull Request describiendo el cambio y adjunta capturas si aplica.

Para vulnerabilidades de seguridad, como bypasses de `safe_path`, abre un issue privado en lugar de publicar un PR público.

---

## Licencia

Distribuido bajo la licencia MIT. Consulta el archivo [LICENSE](LICENSE) para más detalles.
