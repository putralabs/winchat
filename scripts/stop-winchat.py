import os
import subprocess
from pathlib import Path

LOG_DIR = Path(
    os.environ.get("WINCHAT_LOCAL_DIR", Path(os.environ.get("TEMP", ".")) / "winchat-local")
) / "logs"

for name in ("frontend", "backend"):
    pid_file = LOG_DIR / f"{name}.pid"
    if not pid_file.exists():
        continue
    process_id = pid_file.read_text(encoding="ascii").strip()
    if process_id:
        subprocess.run(
            ["taskkill.exe", "/PID", process_id, "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    pid_file.unlink(missing_ok=True)

print("WinChat dihentikan. PostgreSQL tetap berjalan.")
