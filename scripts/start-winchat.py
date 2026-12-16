import os
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
LOCAL_DIR = Path(
    os.environ.get("WINCHAT_LOCAL_DIR", Path(os.environ.get("TEMP", ".")) / "winchat-local")
)
LOG_DIR = LOCAL_DIR / "logs"
LOG_DIR.mkdir(parents=True, exist_ok=True)

DETACHED = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(
    subprocess, "CREATE_NEW_PROCESS_GROUP", 0
)
DEVNULL = subprocess.DEVNULL


def port_open(port):
    client = socket.socket()
    client.settimeout(0.5)
    try:
        client.connect(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        client.close()


def backend_ready():
    try:
        with urllib.request.urlopen(
            "http://127.0.0.1:8080/api/v1/health", timeout=3
        ) as response:
            return response.status == 200
    except Exception:
        return False


def wait_for(predicate, seconds, message):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.5)
    raise RuntimeError(message)


def start_background(args, cwd, name, env=None):
    out_path = LOG_DIR / f"{name}.out.log"
    err_path = LOG_DIR / f"{name}.err.log"
    out = open(out_path, "wb")
    err = open(err_path, "wb")
    try:
        process = subprocess.Popen(
            args,
            cwd=cwd,
            env=env,
            stdin=DEVNULL,
            stdout=out,
            stderr=err,
            creationflags=DETACHED,
            close_fds=True,
        )
    finally:
        out.close()
        err.close()
    (LOG_DIR / f"{name}.pid").write_text(str(process.pid), encoding="ascii")
    return process, out_path, err_path


def prepare_database():
    configured = os.environ.get("WINCHAT_DATABASE_URL")
    if configured:
        return configured

    if port_open(55432):
        return "postgres://postgres@127.0.0.1:55432/winchat"

    pg_ctl = LOCAL_DIR / "pg" / "pgsql" / "bin" / "pg_ctl.exe"
    pg_data = LOCAL_DIR / "pgdata"
    if pg_ctl.exists() and pg_data.exists():
        print("Menyalakan PostgreSQL...")
        pg_log = LOG_DIR / "postgres.log"
        pg_ctl_out = open(LOG_DIR / "pgctl.out.log", "ab")
        pg_ctl_err = open(LOG_DIR / "pgctl.err.log", "ab")
        try:
            subprocess.Popen(
                [
                    str(pg_ctl),
                    "-D",
                    str(pg_data),
                    "-l",
                    str(pg_log),
                    "-o",
                    "-p 55432",
                    "start",
                ],
                stdin=DEVNULL,
                stdout=pg_ctl_out,
                stderr=pg_ctl_err,
                creationflags=DETACHED,
                close_fds=True,
            )
        finally:
            pg_ctl_out.close()
            pg_ctl_err.close()
        wait_for(lambda: port_open(55432), 30, f"PostgreSQL tidak siap. Lihat {pg_log}")
        return "postgres://postgres@127.0.0.1:55432/winchat"

    if port_open(5432):
        return "postgres://winchat:winchat@127.0.0.1:5432/winchat"

    raise RuntimeError("PostgreSQL tidak ditemukan di port 55432 atau 5432.")


def backend_needs_build(exe):
    if not exe.exists():
        return True
    newest = 0.0
    for path in (BACKEND / "src", BACKEND / "migrations"):
        if path.exists():
            for file in path.rglob("*"):
                if file.is_file():
                    newest = max(newest, file.stat().st_mtime)
    for name in ("Cargo.toml", "Cargo.lock", "build.rs"):
        path = BACKEND / name
        if path.exists():
            newest = max(newest, path.stat().st_mtime)
    return newest > exe.stat().st_mtime


def main():
    no_browser = "--no-browser" in sys.argv
    database_url = prepare_database()

    print("Menyiapkan backend...")
    exe = BACKEND / "target" / "debug" / "winchat.exe"
    if backend_needs_build(exe):
        print("Membangun backend, tunggu sebentar...")
        result = subprocess.run(
            ["cargo", "build", "--locked"],
            cwd=BACKEND,
        )
        if result.returncode != 0:
            raise RuntimeError("Build backend gagal.")

    if backend_ready():
        print("Backend sudah berjalan.")
    elif port_open(8080):
        raise RuntimeError("Port 8080 sudah dipakai proses lain.")
    else:
        env = os.environ.copy()
        env.update(
            {
                "DATABASE_URL": database_url,
                "JWT_SECRET": "test-secret-for-local-validation",
                "CORS_ORIGIN": "http://localhost:5173",
                "PUBLIC_BASE_URL": "http://localhost:8080",
                "APP_URL": "http://localhost:5173",
                "EXPOSE_DEV_TOKENS": "true",
                "HOST": "127.0.0.1",
                "PORT": "8080",
            }
        )
        _, out_path, err_path = start_background(
            [str(exe)], BACKEND, "backend", env=env
        )
        print("Menunggu backend...")
        wait_for(
            backend_ready,
            60,
            f"Backend tidak siap. Lihat {out_path} dan {err_path}",
        )

    if port_open(5173):
        print("Frontend sudah berjalan.")
    else:
        if not (FRONTEND / "node_modules").exists():
            print("Menginstall dependency frontend...")
            result = subprocess.run(
                ["cmd.exe", "/c", "npm install"],
                cwd=FRONTEND,
            )
            if result.returncode != 0:
                raise RuntimeError("npm install gagal.")
        _, out_path, err_path = start_background(
            ["cmd.exe", "/c", "npm run dev -- --host 127.0.0.1 --port 5173"],
            FRONTEND,
            "frontend",
        )
        print("Menunggu frontend...")
        wait_for(
            lambda: port_open(5173),
            60,
            f"Frontend tidak siap. Lihat {out_path} dan {err_path}",
        )

    print()
    print("WinChat siap dibuka: http://localhost:5173")
    print("API: http://localhost:8080/api/v1/health")
    print(f"Log: {LOG_DIR}")
    print("Matikan dengan stop-winchat.cmd")
    if not no_browser:
        webbrowser.open("http://localhost:5173")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print()
        print(f"Gagal menyalakan WinChat: {error}")
        sys.exit(1)
