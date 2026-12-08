"""Lay the narration over the recorded video: demo/raw.webm + demo/audio/*.mp3 -> demo/wicket-whisperer-demo.mp4.

Cuts the page-loading seconds at the start, delays each narration clip to where the recorder logged it, and
encodes H.264 + AAC (plays on YouTube and Devpost).

Run:  python tools/mux.py
"""

import json
import re
import subprocess
from pathlib import Path

import imageio_ffmpeg

DEMO = Path(__file__).resolve().parent.parent / "demo"


def video_flash_time(ffmpeg: str, video: Path) -> float:
    """When the recorder's white sync flash appears in the video: the first clearly bright frame."""
    out = subprocess.run(
        [ffmpeg, "-i", str(video), "-an", "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"],
        capture_output=True, text=True,
    ).stdout
    for t, y in re.findall(r"pts_time:([\d.]+)\s+lavfi.signalstats.YAVG=([\d.]+)", out):
        if float(y) > 200:
            return float(t)
    raise SystemExit("sync flash not found in the video")


def main() -> None:
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    tl = json.loads((DEMO / "timeline.json").read_text(encoding="utf-8"))
    trim = tl["trimStart"]
    # The video clock and the recorder's clock start at different moments; the flash shows the gap.
    gap = video_flash_time(ffmpeg, DEMO / "raw.webm") - tl["flashAt"]
    print(f"video clock is {gap:+.2f}s from the recorder clock")
    cmd = [ffmpeg, "-y", "-ss", f"{trim + gap:.3f}", "-i", str(DEMO / "raw.webm")]
    chains, labels = [], []
    for i, ev in enumerate(tl["events"]):
        cmd += ["-i", str(DEMO / "audio" / ev["file"])]
        delay = max(0, int((ev["start"] - trim) * 1000))
        chains.append(f"[{i + 1}:a]adelay={delay}|{delay},volume=1.3[a{i}]")
        labels.append(f"[a{i}]")
    chains.append("".join(labels) + f"amix=inputs={len(labels)}:normalize=0[aout]")
    out = DEMO / "wicket-whisperer-demo.mp4"
    cmd += [
        "-filter_complex", ";".join(chains), "-map", "0:v", "-map", "[aout]",
        "-c:v", "libx264", "-crf", "20", "-preset", "medium", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-t", f"{tl['end'] - trim:.2f}", str(out),
    ]
    subprocess.run(cmd, check=True)
    print("wrote", out, f"({out.stat().st_size / 1e6:.1f} MB)")


main()
