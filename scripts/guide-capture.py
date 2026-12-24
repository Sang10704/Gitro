import base64
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

import imageio_ffmpeg
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "assets" / "guide"
OUT_DIR.mkdir(parents=True, exist_ok=True)
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
PORT = 4189
FPS = 30
DURATION = 4.0
TOPICS = ["aim-camera", "power-shot", "chalk", "spin-elevate", "ball-hall", "rules-combo"]


def wait_for_http(url: str, timeout_sec: float = 35.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for Vite server at {url}")


def capture_topic(page, topic_id: str) -> Path:
    out_path = OUT_DIR / f"{topic_id}.mp4"
    total_frames = int(round(DURATION * FPS))
    print(f"[guide] Recording {topic_id} ({total_frames} frames @ {FPS}fps)...", flush=True)

    page.evaluate("async (id) => { await window.__guideCapture.setupScene(id); }", topic_id)
    page.evaluate("() => { window.__guideCapture.renderAt(0); window.__guideCapture.renderAt(0.033); }")

    cmd = [
        FFMPEG,
        "-y",
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-framerate",
        str(FPS),
        "-vcodec",
        "mjpeg",
        "-i",
        "-",
        "-an",
        "-vcodec",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "26",
        "-preset",
        "medium",
        "-movflags",
        "+faststart",
        str(out_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for i in range(total_frames):
            t = i / FPS
            data_url = page.evaluate(
                "(sec) => { window.__guideCapture.renderAt(sec); return document.querySelector('canvas').toDataURL('image/jpeg', 0.90); }",
                t,
            )
            proc.stdin.write(base64.b64decode(data_url.split(",", 1)[1]))
        proc.stdin.close()
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"FFmpeg failed for {topic_id} with exit code {rc}")
    finally:
        if proc.poll() is None:
            proc.kill()

    size_kb = out_path.stat().st_size / 1024
    print(f"  -> {out_path.name}: {size_kb:.1f} KB", flush=True)
    return out_path


def main() -> int:
    url = f"http://127.0.0.1:{PORT}/?guideCapture=1"
    vite = subprocess.Popen(
        ["cmd", "/c", "npx", "vite", "--port", str(PORT), "--host", "127.0.0.1", "--strictPort"],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        wait_for_http(f"http://127.0.0.1:{PORT}/")
        with sync_playwright() as p:
            browser = p.chromium.launch(
                channel="chrome",
                headless=True,
                args=[
                    "--headless=new",
                    "--use-gl=angle",
                    "--use-angle=d3d11",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                    "--window-size=720,406",
                    "--mute-audio",
                ],
            )
            page = browser.new_page(viewport={"width": 720, "height": 406}, device_scale_factor=1)
            page.on("pageerror", lambda err: print(f"[pageerror] {err}", flush=True))
            page.goto(url, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_function("() => window.__guideCapture && window.__guideCapture.ready === true", timeout=60000)
            for topic in TOPICS:
                capture_topic(page, topic)
            browser.close()
    finally:
        vite.terminate()
        try:
            vite.wait(timeout=5)
        except subprocess.TimeoutExpired:
            vite.kill()
    print("[guide] All 6 clips encoded successfully.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
