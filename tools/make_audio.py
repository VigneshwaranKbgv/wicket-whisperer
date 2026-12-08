"""Narration for the demo: text-to-speech per line (edge-tts), plus each clip's length for the recorder.

Needs `pip install -r tools/requirements-demo.txt`. The narration text is sent to Microsoft's online
text-to-speech service (that is how edge-tts works); it is the same text shown in the video.

Run:  python tools/make_audio.py
"""

import asyncio
import json
import re
import subprocess
from pathlib import Path

import edge_tts
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / "demo" / "audio"
VOICE = "en-IN-PrabhatNeural"
RATE = "+6%"


def seconds(ffmpeg: str, clip: Path) -> float:
    info = subprocess.run([ffmpeg, "-i", str(clip)], capture_output=True, text=True).stderr
    h, m, s = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info).groups()
    return int(h) * 3600 + int(m) * 60 + float(s)


async def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    lines = json.loads((ROOT / "narration.json").read_text(encoding="utf-8"))
    manifest = {}
    for line in lines:
        clip = OUT / f"{line['id']}.mp3"
        await edge_tts.Communicate(line["voice"], VOICE, rate=RATE).save(str(clip))
        manifest[line["id"]] = {"file": clip.name, "seconds": round(seconds(ffmpeg, clip), 2), "tag": line["tag"], "caption": line["caption"]}
        print(line["id"], manifest[line["id"]]["seconds"])
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print("total", round(sum(v["seconds"] for v in manifest.values()), 1), "s of speech")


asyncio.run(main())
