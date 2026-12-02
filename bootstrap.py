#!/usr/bin/env python3
"""
Aprovisiona y arranca la app completa (Ollama + Flask + ngrok) de forma
multiplataforma. Pensado para ejecutarse como `python bootstrap.py` en
GitHub Actions, pero funciona igual en local.

Responsabilidades:
  1. Detectar el SO y la arquitectura.
  2. Instalar dependencias Python (opcional, --skip-pip).
  3. Instalar Ollama si no está disponible.
  4. Arrancar `ollama serve` en segundo plano y esperar readiness.
  5. Descargar los modelos configurados.
  6. Arrancar Flask en segundo plano y verificar /api/conversations.
  7. Instalar y arrancar ngrok (opcional si falta NGROK_AUTH_TOKEN).
  8. Esperar señales / mantener el proceso padre vivo.

Variables de entorno soportadas (todas opcionales salvo donde se indica):
  OLLAMA_MODEL, OLLAMA_VISION_MODEL
  OLLAMA_HOST             (default 127.0.0.1:11434)
  OLLAMA_KEEP_ALIVE, OLLAMA_MAX_LOADED_MODELS, OLLAMA_NUM_PARALLEL
  PORT                    (default 5000)
  PROJECT_ROOT            (default cwd)
  OLLAMA_API_KEY, TAVILY_API_KEY
  NGROK_AUTH_TOKEN        (necesario si se quiere túnel público)
  NGROK_STATIC_URL        (opcional, p.ej. https://foo.ngrok-free.app)
  SKIP_PIP                (1 para saltar pip install)
  SKIP_NGROK              (1 para no arrancar ngrok)
  LOG_DIR                 (default <tmp>/ai-web-logs)
"""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

# ---------------------------------------------------------------------------
# Configuración
# ---------------------------------------------------------------------------

OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5-coder:14b")
VISION_MODEL = os.environ.get("OLLAMA_VISION_MODEL", "qwen2.5vl:3b")

OLLAMA_HOST = os.environ.get("OLLAMA_HOST", "127.0.0.1:11434")
PORT = int(os.environ.get("PORT", "5000"))
PROJECT_ROOT = Path(os.environ.get("PROJECT_ROOT", os.getcwd())).resolve()

NGROK_AUTH_TOKEN = os.environ.get("NGROK_AUTH_TOKEN", "").strip()
NGROK_STATIC_URL = os.environ.get("NGROK_STATIC_URL", "").strip()

SKIP_PIP = os.environ.get("SKIP_PIP", "0") == "1"
SKIP_NGROK = os.environ.get("SKIP_NGROK", "0") == "1"

LOG_DIR = Path(os.environ.get("LOG_DIR", Path(tempfile.gettempdir()) / "ai-web-logs"))
LOG_DIR.mkdir(parents=True, exist_ok=True)

OLLAMA_LOG = LOG_DIR / "ollama.log"
FLASK_LOG = LOG_DIR / "flask.log"
NGROK_LOG = LOG_DIR / "ngrok.log"

IS_WINDOWS = platform.system().lower().startswith("win")
IS_MACOS = platform.system().lower() == "darwin"
IS_LINUX = platform.system().lower() == "linux"

# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------


def log(msg: str) -> None:
    print(f"[bootstrap] {msg}", flush=True)


def run(cmd, check=True, env=None, cwd=None, capture=False):
    log("$ " + " ".join(str(c) for c in cmd))
    return subprocess.run(
        cmd,
        check=check,
        env=env,
        cwd=cwd,
        text=True,
        capture_output=capture,
    )


def popen(cmd, log_path: Path, env=None, cwd=None):
    log_path.parent.mkdir(parents=True, exist_ok=True)
    fh = open(log_path, "ab")
    log(f"-> {log_path}  ({' '.join(str(c) for c in cmd)})")
    return subprocess.Popen(
        cmd,
        stdout=fh,
        stderr=subprocess.STDOUT,
        env=env,
        cwd=cwd,
    )


def http_ok(url: str, timeout: float = 3.0) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return 200 <= r.status < 500
    except Exception:
        return False


def wait_until(url: str, *, attempts: int = 60, delay: float = 2.0, label: str = "") -> None:
    for i in range(1, attempts + 1):
        if http_ok(url):
            log(f"{label or url} listo (intento {i})")
            return
        time.sleep(delay)
    raise SystemExit(f"Timeout esperando {label or url}")


def find_executable(name: str) -> str | None:
    return shutil.which(name)


def ensure_ollama_bin() -> str:
    """Devuelve la ruta al binario de ollama, instalándolo si hace falta."""
    existing = find_executable("ollama")
    if existing:
        log(f"Ollama ya instalado: {existing}")
        return existing

    log(f"Instalando Ollama en {platform.system()} {platform.machine()}")
    if IS_LINUX:
        run(["bash", "-c", "curl -fsSL https://ollama.com/install.sh | sh"])
    elif IS_MACOS:
        # Homebrew es la vía más simple en runners macOS
        if not find_executable("brew"):
            raise SystemExit(
                "macOS sin Homebrew. Instala Ollama manualmente o añade brew."
            )
        run(["brew", "install", "ollama"])
    elif IS_WINDOWS:
        url = "https://ollama.com/download/OllamaSetup.exe"
        with tempfile.TemporaryDirectory() as td:
            installer = Path(td) / "OllamaSetup.exe"
            log(f"Descargando {url}")
            urllib.request.urlretrieve(url, installer)
            # Instalación silenciosa
            run([str(installer), "/SILENT"])
    else:
        raise SystemExit(f"SO no soportado: {platform.system()}")

    bin_path = find_executable("ollama")
    if not bin_path:
        raise SystemExit("Ollama se instaló pero no está en PATH.")
    return bin_path


def ensure_pip_deps() -> None:
    if SKIP_PIP:
        log("SKIP_PIP=1, no se instalan dependencias Python")
        return
    req = PROJECT_ROOT / "requirements.txt"
    if not req.exists():
        log("No hay requirements.txt, se omite pip install")
        return
    run([sys.executable, "-m", "pip", "install", "--upgrade", "pip"])
    run([sys.executable, "-m", "pip", "install", "-r", str(req)])


def ollama_env(base_env: dict) -> dict:
    env = dict(base_env)
    env.setdefault("OLLAMA_HOST", OLLAMA_HOST)
    env.setdefault("OLLAMA_KEEP_ALIVE", os.environ.get("OLLAMA_KEEP_ALIVE", "0"))
    env.setdefault("OLLAMA_MAX_LOADED_MODELS", os.environ.get("OLLAMA_MAX_LOADED_MODELS", "1"))
    env.setdefault("OLLAMA_NUM_PARALLEL", os.environ.get("OLLAMA_NUM_PARALLEL", "1"))
    return env


def start_ollama(ollama_bin: str) -> subprocess.Popen:
    env = ollama_env(os.environ)
    proc = popen([ollama_bin, "serve"], OLLAMA_LOG, env=env, cwd=str(PROJECT_ROOT))
    wait_until(f"http://{OLLAMA_HOST}/api/tags", attempts=60, delay=2.0, label="Ollama")
    return proc


def pull_models(ollama_bin: str, env: dict) -> None:
    for model in (OLLAMA_MODEL, VISION_MODEL):
        log(f"ollama pull {model}")
        result = run([ollama_bin, "pull", model], check=False, env=env)
        if result.returncode != 0:
            raise SystemExit(f"Fallo bajando modelo obligatorio {model}")


def start_flask() -> subprocess.Popen:
    env = dict(os.environ)
    env.setdefault("PORT", str(PORT))
    env.setdefault("PROJECT_ROOT", str(PROJECT_ROOT))
    proc = popen(
        [sys.executable, "app.py"],
        FLASK_LOG,
        env=env,
        cwd=str(PROJECT_ROOT),
    )
    wait_until(
        f"http://127.0.0.1:{PORT}/api/conversations",
        attempts=60,
        delay=2.0,
        label="Flask",
    )
    return proc


def ensure_ngrok_bin() -> str | None:
    existing = find_executable("ngrok")
    if existing:
        return existing

    log("Descargando ngrok")
    bin_dir = LOG_DIR / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    target = bin_dir / ("ngrok.exe" if IS_WINDOWS else "ngrok")

    if IS_WINDOWS:
        url = "https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-windows-amd64.zip"
        with tempfile.TemporaryDirectory() as td:
            zpath = Path(td) / "ngrok.zip"
            urllib.request.urlretrieve(url, zpath)
            with zipfile.ZipFile(zpath) as z:
                z.extractall(bin_dir)
    elif IS_MACOS:
        url = "https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-darwin-amd64.zip"
        with tempfile.TemporaryDirectory() as td:
            zpath = Path(td) / "ngrok.zip"
            urllib.request.urlretrieve(url, zpath)
            with zipfile.ZipFile(zpath) as z:
                z.extractall(bin_dir)
    elif IS_LINUX:
        url = "https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-linux-amd64.tgz"
        with tempfile.TemporaryDirectory() as td:
            tpath = Path(td) / "ngrok.tgz"
            urllib.request.urlretrieve(url, tpath)
            with tarfile.open(tpath) as t:
                t.extractall(bin_dir)
    else:
        return None

    if IS_WINDOWS:
        return str(target) if target.exists() else None
    if target.exists():
        target.chmod(0o755)
        return str(target)
    return None


def start_ngrok(ngrok_bin: str) -> subprocess.Popen:
    run([ngrok_bin, "config", "add-authtoken", NGROK_AUTH_TOKEN])
    cmd = [ngrok_bin, "http", str(PORT)]
    if NGROK_STATIC_URL:
        cmd.append(f"--url={NGROK_STATIC_URL}")
    cmd += ["--log=stdout"]
    proc = popen(cmd, NGROK_LOG)
    time.sleep(5)
    return proc


# ---------------------------------------------------------------------------
# Orquestación
# ---------------------------------------------------------------------------


def main() -> int:
    log(f"Sistema: {platform.system()} {platform.machine()} / Python {sys.version.split()[0]}")
    log(f"PROJECT_ROOT={PROJECT_ROOT}")
    log(f"LOG_DIR={LOG_DIR}")

    ensure_pip_deps()

    # Sanity check del código Python
    run([sys.executable, "-m", "compileall", "-q", "app.py"], cwd=str(PROJECT_ROOT))

    ollama_bin = ensure_ollama_bin()
    ollama_env_vars = ollama_env(os.environ)

    log("Arrancando Ollama")
    ollama_proc = start_ollama(ollama_bin)

    log("Descargando modelos")
    pull_models(ollama_bin, ollama_env_vars)

    log("Arrancando Flask")
    flask_proc = start_flask()

    ngrok_proc = None
    if not SKIP_NGROK and NGROK_AUTH_TOKEN:
        ngrok_bin = ensure_ngrok_bin()
        if ngrok_bin:
            log("Arrancando ngrok")
            ngrok_proc = start_ngrok(ngrok_bin)
        else:
            log("No se pudo preparar ngrok, seguimos sin túnel")
    else:
        log("ngrok omitido (SKIP_NGROK=1 o falta NGROK_AUTH_TOKEN)")

    log("Aprovisionamiento completo. Procesos en marcha:")
    log(f"  ollama  pid={ollama_proc.pid}  log={OLLAMA_LOG}")
    log(f"  flask   pid={flask_proc.pid}   log={FLASK_LOG}")
    if ngrok_proc:
        log(f"  ngrok   pid={ngrok_proc.pid}   log={NGROK_LOG}")

    # El script permanece vivo mientras los procesos clave sigan en pie.
    # Si alguno muere, se propaga el código de salida para que el CI falle.
    try:
        while True:
            for name, proc, log_path in (
                ("ollama", ollama_proc, OLLAMA_LOG),
                ("flask", flask_proc, FLASK_LOG),
                ("ngrok", ngrok_proc, NGROK_LOG),
            ):
                if proc is None:
                    continue
                code = proc.poll()
                if code is not None:
                    log(f"{name} terminó con código {code}. Últimas líneas:")
                    try:
                        for line in log_path.read_text(errors="ignore").splitlines()[-30:]:
                            print(f"  [{name}] {line}", flush=True)
                    except FileNotFoundError:
                        pass
                    return code if code != 0 else 1
            time.sleep(5)
    except KeyboardInterrupt:
        log("Interrumpido por el usuario")
        return 0


if __name__ == "__main__":
    sys.exit(main())