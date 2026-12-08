// Records the demo video: an automated Chrome session drives the real app (real data, real Relate queries),
// shows subtitle-style captions, and logs when each narration line starts (demo/timeline.json).
// tools/mux.py then lays the narration audio (demo/audio, from tools/make_audio.py) over the video.
//   python -m http.server 8765 --directory web
//   python tools/make_audio.py
//   $env:PW_DIR="<folder with node_modules/playwright-core>"; node tools/record_demo.mjs
//   python tools/mux.py
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const require = createRequire(path.resolve(process.env.PW_DIR ?? ".") + path.sep);
const { chromium } = require("playwright-core");

const URL = process.env.DEMO_URL ?? "http://localhost:8765/index.html";
const OUT = path.resolve("demo");
const manifest = JSON.parse(fs.readFileSync(path.join(OUT, "audio", "manifest.json"), "utf-8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: { width: 1280, height: 720 } } });
const page = await ctx.newPage();
const t0 = Date.now(); // the video clock starts when the page opens, so time from here
const now = () => (Date.now() - t0) / 1000;

// Cursor, subtitle caption and title/end card, injected into the page because automation shows none of them.
await page.addInitScript(() => {
  window.addEventListener("DOMContentLoaded", () => {
    const css = document.createElement("style");
    css.textContent = `
      #demo-flash{position:fixed;z-index:100000;inset:0;background:#fff;opacity:0;pointer-events:none}
      #demo-cur{position:fixed;z-index:99999;width:20px;height:20px;border-radius:50%;background:#ffc931;border:3px solid #fff;pointer-events:none;left:-50px;top:-50px;box-shadow:0 0 14px #ffc931;transform:translate(-50%,-50%)}
      #demo-cap{position:fixed;z-index:99998;left:44px;bottom:34px;max-width:880px;opacity:0;transform:translateY(8px);transition:opacity .35s,transform .35s;pointer-events:none}
      #demo-cap.on{opacity:1;transform:none}
      #demo-cap .tag{display:inline-block;padding:3px 12px;background:#2ee6d6;color:#04201d;font:700 15px 'Barlow Condensed',sans-serif;letter-spacing:2px;border-radius:6px 6px 0 0}
      #demo-cap .txt{padding:12px 20px 13px;background:rgba(7,11,31,.9);border-left:5px solid #2ee6d6;border-radius:0 10px 10px 10px;color:#fff;font:600 25px/1.3 'Barlow',sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.45)}
      #demo-card{position:fixed;z-index:99997;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;opacity:0;pointer-events:none;transition:opacity .6s;
        background:radial-gradient(900px 500px at 80% 0%,#25306f,transparent 70%),radial-gradient(800px 450px at 0% 20%,#0e4a4f,transparent 65%),#070b1f}
      #demo-card.on{opacity:1}
      #demo-card h1{margin:0;font:700 128px/0.95 'Barlow Condensed',sans-serif;letter-spacing:2px;text-transform:uppercase;color:#fff}
      #demo-card h1 span{color:#2ee6d6;text-shadow:0 0 40px rgba(46,230,214,.5)}
      #demo-card p{margin:22px 0 0;font:600 32px 'Barlow',sans-serif;color:#ffc931;max-width:900px}
      #demo-card small{margin-top:30px;font:600 20px 'Barlow Condensed',sans-serif;letter-spacing:4px;color:#a3b2e2;text-transform:uppercase}`;
    document.head.append(css);
    const cur = Object.assign(document.createElement("div"), { id: "demo-cur" });
    const cap = Object.assign(document.createElement("div"), { id: "demo-cap" });
    const card = Object.assign(document.createElement("div"), { id: "demo-card" });
    const flash = Object.assign(document.createElement("div"), { id: "demo-flash" });
    window.__flash = () => { flash.style.opacity = 1; setTimeout(() => { flash.style.opacity = 0; }, 350); };
    document.body.append(cur, cap, card, flash);
    window.addEventListener("pointermove", (e) => { cur.style.left = e.clientX + "px"; cur.style.top = e.clientY + "px"; }, true);
    window.__cap = (tag, text) => {
      if (!text) { cap.classList.remove("on"); return; }
      cap.innerHTML = '<div class="tag"></div><div class="txt"></div>';
      cap.firstChild.textContent = tag;
      cap.lastChild.textContent = text;
      cap.classList.add("on");
    };
    window.__card = (on, sub, small) => {
      card.innerHTML = '<h1>Wicket <span>Whisperer</span></h1><p></p><small></small>';
      card.querySelector("p").textContent = sub;
      card.querySelector("small").textContent = small;
      card.classList.toggle("on", on);
    };
  });
});

const spin = (stage, on) => page.evaluate(([s, o]) => { window.stages[s].controls.autoRotate = o; }, [stage, on]);
const scrollTo = async (sel, block = "center") => { await page.evaluate(([s, b]) => document.querySelector(s).scrollIntoView({ behavior: "smooth", block: b }), [sel, block]); await sleep(1100); };
const toTop = async () => { await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" })); await sleep(900); };

/** Show the caption, log the start of the narration line, and return a function that waits for the line to finish. */
const timeline = [];
function say(id) {
  const line = manifest[id];
  const start = now();
  timeline.push({ id, start, file: line.file, seconds: line.seconds });
  page.evaluate(([t, c]) => window.__cap(t, c), [line.tag, line.caption]);
  return async () => { const left = start + line.seconds + 0.5 - now(); if (left > 0) await sleep(left * 1000); };
}

/** A screen point where the mouse really hits the wanted node (the stage's own raycaster decides, so occlusion is respected). */
const where = (stage, text) => page.evaluate(([s, t]) => {
  const st = window.stages[s];
  const target = st.pickables.find((p) => p.userData.tip.includes(t));
  if (!target) return null;
  const c = target.position.clone().project(st.camera);
  const r = st.renderer.domElement.getBoundingClientRect();
  const cx = r.left + ((c.x + 1) / 2) * r.width, cy = r.top + ((1 - c.y) / 2) * r.height;
  let best = null;
  for (let y = r.top + 4; y < r.bottom; y += 4) {
    for (let x = r.left + 4; x < r.right; x += 4) {
      st.pointer.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      st.ray.setFromCamera(st.pointer, st.camera);
      if (st.ray.intersectObjects(st.pickables, false)[0]?.object === target) {
        const d = Math.hypot(x - cx, y - cy);
        if (!best || d < best.d) best = { x, y, d };
      }
    }
  }
  return best;
}, [stage, text]);

/** Park the camera at a known angle so the node we aim at is not hidden behind others. */
const setView = (stage, pos, target) => page.evaluate(([s, p, t]) => {
  const st = window.stages[s];
  st.camera.position.set(...p);
  st.controls.target.set(...t);
  st.controls.update();
}, [stage, pos, target]);

async function hoverNode(stage, text, click = false) {
  await spin(stage, false);
  const p = await where(stage, text);
  if (!p) throw new Error(`no node for "${text}" in ${stage}`);
  await page.mouse.move(p.x, p.y, { steps: 25 });
  await sleep(400);
  if (click) await page.mouse.click(p.x, p.y);
}

async function dragRotate(stage, dx) {
  const box = await page.locator(stage === "bars3d" ? "#barStage" : "#stage").boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await spin(stage, false);
  await page.mouse.move(x - dx / 2, y, { steps: 10 });
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y - 25, { steps: 40 });
  await page.mouse.up();
}

// --- the film ---
await page.goto(URL);
await page.waitForFunction(() => window.stages && document.getElementById("planStatus").textContent.includes("planned"), null, { timeout: 60000 });
// A white flash marks one moment in both clocks, so mux.py can line the audio up with the picture exactly.
const flashAt = now();
await page.evaluate(() => window.__flash());
await sleep(900);
await page.evaluate(() => window.__card(true, "Who can get this batter out?", "Relate  ·  three.js  ·  Cricsheet IPL data"));
await sleep(700);
const trimStart = now(); // everything before this (page loading) is cut in mux.py

let done = say("intro");
await done();
await page.evaluate(() => window.__card(false, "", ""));
await sleep(700);

done = say("relate");
const chips = await page.locator("#stats li").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }));
for (const [x, y] of chips) await page.mouse.move(x, y, { steps: 18 });
await done();

done = say("plan");
await scrollTo("#barStage", "start");
await spin("bars3d", true);
await done();

done = say("rotate");
await dragRotate("bars3d", 380);
await done();

done = say("solid");
await setView("bars3d", [0, 24, 15], [0, 0, 0]);
await sleep(600);
await hoverNode("bars3d", "V Kohli vs JJ Bumrah");
await done();

done = say("ghost");
await hoverNode("bars3d", "VR Iyer vs JJ Bumrah");
await done();

done = say("table");
await spin("bars3d", true);
await scrollTo("#heat", "start");
await done();

done = say("gameplan");
await scrollTo("#gameplan");
await done();

done = say("whisper");
await toTop();
await page.click('[data-tab="whisper"]');
await sleep(500);
await scrollTo("#stage", "start");
await spin("evidence3d", true);
await done();

done = say("legend");
await setView("evidence3d", [0, 10, 28], [0, 0, 0]);
await sleep(500);
await hoverNode("evidence3d", "2. YS Chahal", true);
await done();

done = say("evidence");
await hoverNode("evidence3d", "dismissed by");
await done();

done = say("rohit");
await spin("evidence3d", true);
await toTop();
await page.fill("#batter", "Rohit");
await page.press("#batter", "Enter");
await sleep(1200);
await scrollTo("#stage", "start");
await done();

done = say("cypher");
await page.evaluate(() => { document.querySelector("details").open = true; });
await scrollTo("details", "start");
await done();

done = say("outro");
await page.evaluate(() => window.__cap("", ""));
await page.evaluate(() => window.__card(true, "Statistical hints, not predictions.", "Built for the Relate by Neo4j Hackathon"));
await done();
await sleep(1200);

const end = now();
const video = page.video();
await ctx.close();
const file = await video.path();
await browser.close();
fs.copyFileSync(file, path.join(OUT, "raw.webm"));
fs.rmSync(file);
fs.writeFileSync(path.join(OUT, "timeline.json"), JSON.stringify({ flashAt, trimStart, end, events: timeline }, null, 2));
console.log("saved raw video and timeline; length", (end - trimStart).toFixed(1), "s");
