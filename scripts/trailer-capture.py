import base64
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFilter
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "trailer"
OUT_DIR.mkdir(parents=True, exist_ok=True)
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
FPS = 60
PORT = 4188

# Exact durations with padding for smooth xfade transitions in trailer-render.mjs
SCENES = [
    ("01_intro", 4.00),
    ("02_lobby", 4.30),
    ("03_tables", 5.20),
    ("04_cue_0", 1.36),
    ("04_cue_1", 1.36),
    ("04_cue_2", 1.36),
    ("04_cue_3", 1.36),
    ("04_cue_4", 1.36),
    ("05_ranked", 5.45),
    ("06_outro", 4.75),
]


def prepare_clean_circular_icon() -> Path:
    """Create a crisp circular transparent-background PNG from public/icon-512.png (ZERO dark square box!)."""
    src = ROOT / "public" / "icon-512.png"
    dst = OUT_DIR / "icon_clean.png"
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    # Trim into a clean anti-aliased circle tightly hugging the 8-ball orb (removes dark square corners)
    scale = 4
    mask = Image.new("L", (w * scale, h * scale), 0)
    draw = ImageDraw.Draw(mask)
    pad = int(min(w, h) * 0.115 * scale)
    draw.ellipse((pad, pad, w * scale - pad, h * scale - pad), fill=255)
    mask = mask.resize((w, h), Image.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(0.6))
    im.putalpha(mask)
    # Crop tightly around the circle so scaling in FFmpeg is exact
    bbox = mask.getbbox()
    if bbox:
        im = im.crop(bbox).resize((512, 512), Image.Resampling.LANCZOS)
    im.save(dst, "PNG")
    print(f"[capture] Prepared clean circular icon: {dst}", flush=True)
    return dst


def wait_for_http(url: str, timeout_sec: float = 30.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for Vite server at {url}")


def encode_scene(page, scene_id: str, duration_sec: float) -> Path:
    out_path = OUT_DIR / f"{scene_id}.mp4"
    total_frames = int(round(duration_sec * FPS))
    print(f"[capture] {scene_id}: {duration_sec:.2f}s ({total_frames} frames @ {FPS}fps)...", flush=True)

    page.evaluate("async (id) => { await window.__trailer.setupScene(id); }", scene_id)
    page.evaluate("() => { window.__trailer.renderAt(0); window.__trailer.renderAt(0.016); }")
    print(f"  -> {scene_id}: scene ready, encoding...", flush=True)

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
        "-threads",
        "2",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "16",
        "-x264-params",
        "rc-lookahead=10",
        "-pix_fmt",
        "yuv420p",
        "-r",
        str(FPS),
        str(out_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None

    t_start = time.time()
    for f in range(total_frames):
        t = f / FPS
        data_url = page.evaluate(
            """(t) => {
                window.__trailer.renderAt(t);
                const c = document.querySelector('canvas');
                return c.toDataURL('image/jpeg', 0.94);
            }""",
            t,
        )
        b64 = data_url.split(",", 1)[1]
        proc.stdin.write(base64.b64decode(b64))
        if f == 0 or (f + 1) % 30 == 0 or f + 1 == total_frames:
            elapsed = time.time() - t_start
            print(f"  -> {scene_id}: {f + 1}/{total_frames} frames ({elapsed:.1f}s)", flush=True)

    proc.stdin.close()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg failed for {scene_id} with exit code {rc}")
    return out_path


def main() -> None:
    prepare_clean_circular_icon()
    only_scenes = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    vite_cmd = ["cmd", "/c", "npx", "vite", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"]
    vite = subprocess.Popen(
        vite_cmd,
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        url = f"http://127.0.0.1:{PORT}/?trailer=1"
        print(f"[capture] Starting Vite at {url}...", flush=True)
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
                    "--window-size=1920,1080",
                    "--mute-audio",
                ],
            )
            context = browser.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
            page = context.new_page()
            page.on("pageerror", lambda err: print(f"[pageerror] {err}", flush=True))
            page.goto(url, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_function("() => window.__trailer && (window.__trailer.ready || window.__trailer.error)", timeout=90000)
            err = page.evaluate("() => window.__trailer?.error || ''")
            if err:
                raise RuntimeError(f"TrailerDirector failed to boot: {err}")

            for scene_id, dur in SCENES:
                if only_scenes and scene_id not in only_scenes:
                    continue
                encode_scene(page, scene_id, dur)

            browser.close()
        print("[capture] All trailer raw clips captured successfully!", flush=True)
    finally:
        vite.terminate()
        try:
            vite.wait(timeout=5)
        except Exception:
            vite.kill()


if __name__ == "__main__":
    main()
