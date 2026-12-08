// Loads the IPL matchup graph into Relate (WebAssembly) and answers "who gets him out?".
// The Cypher comes from data/cypher.json, which wicket.export writes from the same constants the Python code uses.
import init, { RelateDb } from "./vendor/relate.js";

const CHUNK = 5000;

export class Engine {
  static async create(onProgress = () => {}) {
    const [graph, cypher] = await Promise.all([
      fetch("data/graph.json").then((r) => r.json()),
      fetch("data/cypher.json").then((r) => r.json()),
    ]);
    await init();
    const engine = new Engine(new RelateDb(), graph, cypher);
    await engine.load(onProgress);
    return engine;
  }

  constructor(db, graph, cypher) {
    this.db = db;
    this.graph = graph;
    this.cypher = cypher;
    this.stats = { nodes: 0, relationships: 0, loadMs: 0 };
    this.lastQueries = [];
  }

  run(query, params = {}) {
    const result = JSON.parse(this.db.execute(query, JSON.stringify(params)));
    if (result.error) throw new Error(result.error);
    return result.rows;
  }

  async load(onProgress) {
    const t0 = performance.now();
    const players = this.graph.players.map((name, id) => ({ id, name }));
    this.run(this.cypher.player, { rows: players });
    const faced = this.graph.faced.map(([a, b, balls, runs, out]) => ({ a, b, balls, runs, out }));
    for (let i = 0; i < faced.length; i += CHUNK) {
      this.run(this.cypher.faced, { rows: faced.slice(i, i + CHUNK) });
      onProgress(Math.min(i + CHUNK, faced.length), faced.length);
      await new Promise((r) => setTimeout(r)); // let the page repaint
    }
    this.stats = {
      nodes: players.length,
      relationships: faced.length,
      loadMs: Math.round(performance.now() - t0),
    };
    const lg = this.run(this.cypher.league)[0];
    this.leagueRate = lg.b ? lg.o / lg.b : 0;
    // Most-played first, so the search box suggests well-known players.
    const balls = new Array(players.length).fill(0);
    for (const [a, b, n] of this.graph.faced) { balls[a] += n; balls[b] += n; }
    this.playersByFame = players.map((p) => ({ ...p, balls: balls[p.id] })).sort((x, y) => y.balls - x.balls);
  }

  /** Same scoring as wicket.queries.whisper, for every bowler that qualifies: similar batters' dismissal rate, shrunk towards the league rate. */
  scoreAll(batter, opts = {}) {
    const d = { ...this.cypher.defaults, ...opts };
    const rows = this.run(this.cypher.whisper, { a: batter, m: d.min_shared, mb: d.min_balls });
    const topShared = Math.max(1, ...rows.map((r) => r.shared));
    const byBowler = new Map();
    for (const r of rows) {
      if (!byBowler.has(r.bowler)) byBowler.set(r.bowler, []);
      byBowler.get(r.bowler).push(r);
    }
    const out = [];
    for (const [bowler, items] of byBowler) {
      if (items.length < d.min_similar) continue;
      const w = (i) => i.shared / topShared;
      const wOuts = items.reduce((s, i) => s + w(i) * i.out, 0);
      const wBalls = items.reduce((s, i) => s + w(i) * i.balls, 0);
      if (!wOuts) continue;
      items.sort((x, y) => y.shared * y.out - x.shared * x.out || y.balls - x.balls);
      out.push({
        bowler,
        score: Math.round(10000 * (wOuts + this.leagueRate * d.prior_balls) / (wBalls + d.prior_balls)) / 100,
        similarUsed: items.length,
        evidence: items.filter((i) => i.out > 0).slice(0, d.evidence).map((i) => ({ batter: i.similar, shared: i.shared, balls: i.balls, runs: i.runs, out: i.out })),
        direct: null,
      });
    }
    return out.sort((x, y) => y.score - x.score || y.similarUsed - x.similarUsed);
  }

  direct(batter, bowler) {
    const m = this.run(this.cypher.matchup, { a: batter, b: bowler })[0];
    return m ? { balls: m.balls, runs: m.runs, out: m.out } : null;
  }

  whisper(batter, opts = {}) {
    const top = this.scoreAll(batter, opts).slice(0, { ...this.cypher.defaults, ...opts }.top);
    for (const s of top) s.direct = this.direct(batter, s.bowler);
    return top;
  }

  /** A direct record shrunk towards the league rate, same prior as the graph score so the two are comparable. */
  shrunk(rec) {
    const K = this.cypher.defaults.prior_balls;
    return Math.round(10000 * (rec.out + this.leagueRate * K) / (rec.balls + K)) / 100;
  }

  /**
   * Match plan: every batter against every bowler. A cell uses the batter's own record when he has faced the bowler
   * enough; otherwise it falls back to the graph (similar batters), which is where Relate fills the gaps.
   */
  plan(batters, bowlers) {
    const d = this.cypher.defaults;
    const rows = batters.map((batter) => {
      const scored = new Map(this.scoreAll(batter).map((s) => [s.bowler, s]));
      const cells = bowlers.map((bowler) => {
        const direct = this.direct(batter, bowler);
        const inferred = scored.get(bowler) || null;
        let source = "none", value = null;
        if (direct && direct.balls >= d.direct_min) { source = "direct"; value = this.shrunk(direct); }
        else if (inferred) { source = "graph"; value = inferred.score; }
        else if (direct) { source = "thin"; value = this.shrunk(direct); }
        return { bowler, direct, inferred, source, value };
      });
      return { batter, cells };
    });
    const attack = bowlers.map((bowler, j) => {
      const vals = rows.map((r) => r.cells[j].value).filter((v) => v !== null);
      return { bowler, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, graphCells: rows.filter((r) => r.cells[j].source === "graph").length };
    });
    return { rows, attack };
  }

  /** The bowlers in a side's XI, most experienced first. */
  bowlersOf(xi) {
    const bowled = new Map();
    for (const [, b, balls] of this.graph.faced) bowled.set(b, (bowled.get(b) || 0) + balls);
    return xi.filter((i) => (bowled.get(i) || 0) >= 400).sort((a, b) => bowled.get(b) - bowled.get(a)).map((i) => this.graph.players[i]);
  }

  find(text, limit = 40) {
    const t = text.toLowerCase();
    return this.playersByFame.filter((p) => p.name.toLowerCase().includes(t)).slice(0, limit);
  }

  resolve(text) {
    const t = text.trim().toLowerCase();
    const exact = this.playersByFame.find((p) => p.name.toLowerCase() === t);
    if (exact) return exact.name;
    const found = this.find(text, 2);
    if (!found.length) return null;
    // A clear favourite wins; otherwise the best-known match is used and the page shows who it picked.
    return found[0].name;
  }
}
