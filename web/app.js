import { Engine } from "./engine.js";
import * as THREE from "three";
import { Stage, drawEvidence, drawBars } from "./viz3d.js";

const $ = (id) => document.getElementById(id);
const status = $("status");
let evidence3d, bars3d; // the two three.js stages, created once the page is ready

const sr = (r, b) => (b ? (100 * r / b).toFixed(1) : "0.0");
const rec = (x) => `${x.runs} off ${x.balls} (SR ${sr(x.runs, x.balls)}), out ${x.out}x`;

function render(engine, batter, suggestions, ms) {
  $("out").hidden = false;
  $("title").textContent = suggestions.length ? `Who gets ${batter} out?` : `Not enough evidence for ${batter}`;
  const cards = $("cards");
  cards.replaceChildren();
  let selected = 0;
  const select = (i) => {
    selected = i;
    [...cards.children].forEach((c, j) => c.classList.toggle("sel", j === i));
    drawEvidence(evidence3d, batter, suggestions, i, select);
  };
  suggestions.forEach((s, i) => {
    const li = document.createElement("li");
    li.className = "card";
    li.innerHTML = `<h3>${i + 1}. </h3><div class="meta"></div><div class="direct"></div><ul></ul>`;
    li.querySelector("h3").append(s.bowler);
    li.querySelector(".meta").textContent = `score ${s.score} per 100 balls · backed by ${s.similarUsed} similar batters`;
    li.querySelector(".direct").textContent = s.direct ? `${batter} himself: ${rec(s.direct)}` : `${batter} has barely faced him`;
    const ul = li.querySelector("ul");
    for (const e of s.evidence) {
      const item = document.createElement("li");
      item.textContent = `${e.batter} (shares ${e.shared} dismissers): ${rec(e)}`;
      ul.append(item);
    }
    li.addEventListener("click", () => select(i));
    cards.append(li);
  });
  if (suggestions.length) select(selected);
  else evidence3d.clear();
  status.textContent = `Answered in ${ms} ms by Relate, in your browser.`;
}

// Blue (safe for the batter) through amber to red (dangerous), centred on the league dismissal rate.
function heat(value, league) {
  const t = Math.max(0, Math.min(1, (value - league * 0.7) / (league * 0.8)));
  const hue = t < 0.5 ? 200 - 152 * (t / 0.5) : 48 - 40 * ((t - 0.5) / 0.5); // blue, amber, red: the legend's colours
  return `hsl(${hue.toFixed(0)}, ${(60 + 25 * t).toFixed(0)}%, ${(62 - 2 * t).toFixed(0)}%)`;
}

const cell = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? "", className: cls ?? "" });

function renderPlan(engine, batTeam, bowlTeam, plan) {
  const league = engine.leagueRate * 100;
  $("planOut").hidden = false;
  $("planTitle").textContent = `${batTeam} batting vs ${bowlTeam} bowling`;
  $("leagueRate").textContent = league.toFixed(2);
  drawBars(bars3d, plan, league, (v) => heat(v, league));
  const table = $("heat");
  table.replaceChildren();
  const head = table.insertRow();
  head.append(cell("th", ""));
  plan.attack.forEach((a) => head.append(cell("th", a.bowler)));
  for (const row of plan.rows) {
    const tr = table.insertRow();
    tr.append(cell("th", row.batter, "row"));
    for (const c of row.cells) {
      const td = cell("td", "", `cell ${c.source}`);
      if (c.value === null) {
        td.textContent = "no data";
      } else {
        td.style.background = heat(c.value, league);
        td.append(c.value.toFixed(1));
        const sub = document.createElement("small");
        sub.textContent = c.source === "graph"
          ? `via graph, ${c.inferred.similarUsed} similar batters`
          : `${c.direct.out} out in ${c.direct.balls} balls`;
        td.append(sub);
        td.title = c.source === "graph"
          ? `${row.batter} has ${c.direct ? `only faced ${c.bowler} for ${c.direct.balls} balls` : `never faced ${c.bowler}`}. Inferred from: ${c.inferred.evidence.map((e) => e.batter).join(", ")}`
          : `${row.batter} vs ${c.bowler}: ${rec(c.direct)}`;
      }
      tr.append(td);
    }
  }
  const plays = $("gameplan");
  plays.replaceChildren();
  for (const row of plan.rows) {
    const best = row.cells.filter((c) => c.value !== null).sort((a, b) => b.value - a.value)[0];
    const li = document.createElement("li");
    if (!best) { li.textContent = `${row.batter}: not enough data`; plays.append(li); continue; }
    const why = best.source === "graph"
      ? `inferred from ${best.inferred.evidence.map((e) => e.batter).slice(0, 2).join(" and ")}, who get out the same way`
      : `${best.direct.out} dismissals in ${best.direct.balls} balls`;
    li.innerHTML = `<b></b> → <b class="g"></b> <span></span>`;
    li.children[0].textContent = row.batter;
    li.children[1].textContent = best.bowler;
    li.children[2].textContent = `(${best.value.toFixed(1)} per 100 balls; ${why})`;
    plays.append(li);
  }
  const max = Math.max(...plan.attack.map((a) => a.avg ?? 0), league);
  const bars = $("attack");
  bars.replaceChildren();
  [...plan.attack].sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0)).forEach((a) => {
    const li = document.createElement("li");
    li.innerHTML = `<div></div><div class="track"><div class="fill"></div></div><small></small>`;
    li.children[0].textContent = a.bowler;
    li.querySelector(".fill").style.width = `${((a.avg ?? 0) / max) * 100}%`;
    li.querySelector("small").textContent = a.avg === null ? "no data" : `${a.avg.toFixed(2)} avg vs this lineup (${a.graphCells} cells inferred)`;
    bars.append(li);
  });
}

async function main() {
  const engine = await Engine.create((done, total) => {
    $("stats").innerHTML = `<li>Loading the graph into Relate… ${Math.round((100 * done) / total)}%</li>`;
  });
  evidence3d = new Stage($("stage"));
  evidence3d.view(new THREE.Vector3(0, 10, 28));
  bars3d = new Stage($("barStage"));
  bars3d.view(new THREE.Vector3(0, 15, 25), new THREE.Vector3(0, 0.5, 0));
  window.engine = engine; // handy for poking around in the console
  window.stages = { evidence3d, bars3d }; // the demo recorder aims the mouse at specific nodes
  const { nodes, relationships, loadMs } = engine.stats;
  $("stats").innerHTML = `<li><b>${nodes}</b> players</li><li><b>${relationships.toLocaleString()}</b> matchups</li><li><b>${engine.graph.matches}</b> IPL matches</li><li>loaded into Relate in <b>${loadMs} ms</b></li>`;
  const c = engine.cypher;
  $("cypher").textContent = [`// who gets him out (graph walk)`, c.whisper, ``, `// head to head`, c.matchup, ``, `// league rate (the prior)`, c.league].join("\n");

  // Tabs
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t === b));
    document.querySelectorAll(".pane").forEach((p) => (p.hidden = p.id !== `tab-${b.dataset.tab}`));
  }));

  // Batter whisper
  const list = $("players");
  for (const p of engine.playersByFame.slice(0, 400)) {
    const o = document.createElement("option");
    o.value = p.name;
    list.append(o);
  }
  const input = $("batter");
  const go = () => {
    const name = engine.resolve(input.value);
    if (!name) { status.textContent = `No player matches "${input.value}".`; return; }
    input.value = name;
    const t = performance.now();
    const result = engine.whisper(name);
    render(engine, name, result, Math.round(performance.now() - t));
  };
  $("go").addEventListener("click", go);
  input.addEventListener("keydown", (e) => e.key === "Enter" && go());
  input.disabled = false;
  $("go").disabled = false;
  input.value = "V Kohli";
  go();

  // Match plan: real current squads (the latest XI of every team in the newest season of the data)
  const squads = engine.graph.squads;
  for (const id of ["batTeam", "bowlTeam"]) {
    const sel = $(id);
    squads.forEach((q, i) => sel.append(new Option(`${q.team} (XI of ${q.date})`, i)));
    sel.disabled = false;
  }
  const rcb = squads.findIndex((q) => q.team.includes("Bengaluru"));
  const mi = squads.findIndex((q) => q.team.includes("Mumbai"));
  $("batTeam").value = rcb >= 0 ? rcb : 0;
  $("bowlTeam").value = mi >= 0 ? mi : 1;
  const buildPlan = async () => {
    const bat = squads[$("batTeam").value], bowl = squads[$("bowlTeam").value];
    $("planStatus").textContent = "Walking the graph for every batter…";
    await new Promise((r) => setTimeout(r, 30)); // let the status paint
    const t = performance.now();
    const batters = bat.xi.map((i) => engine.graph.players[i]);
    const bowlers = engine.bowlersOf(bowl.squad).slice(0, engine.cypher.defaults.plan_bowlers);
    const plan = engine.plan(batters, bowlers);
    renderPlan(engine, bat.team, bowl.team, plan);
    $("planStatus").textContent = `${batters.length} batters x ${bowlers.length} bowlers planned in ${Math.round(performance.now() - t)} ms.`;
  };
  $("planGo").addEventListener("click", buildPlan);
  $("planGo").disabled = false;
  buildPlan();
}

main().catch((err) => {
  console.error(err);
  $("stats").innerHTML = `<li>Could not start: ${err.message}</li>`;
});
