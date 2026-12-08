# Wicket Whisperer

**Who gets this batter out?** Wicket Whisperer answers that by walking a graph of IPL matchups in [Relate](https://relatedb.ai), and it shows the evidence for every answer.

Built for the Relate by Neo4j Hackathon.

## The idea

Most batters have faced only a fraction of the bowlers in the league, so their own head-to-head record is thin. The graph fills the gap:

```
(target batter) -[FACED, dismissed by]-> (shared bowler) <-[FACED, dismissed by]- (similar batter) -[FACED]-> (candidate bowler)
```

1. Find batters who were dismissed by the same bowlers as the target (the "similar batters").
2. Weight each by how many dismissers they share with the target.
3. See which bowlers got those similar batters out most often.
4. Score each bowler as dismissals per 100 balls, shrunk towards the league rate so small samples cannot win.

Every suggestion lists the similar batters behind it, plus the target's own record against that bowler.

## Try it in 30 seconds (browser, no server-side anything)

The page loads Relate compiled to WebAssembly and runs all queries in your browser. The Relate runtime is vendored in `web/vendor`, so no npm install is needed.

```powershell
python -m http.server 8765 --directory web
```

Open http://localhost:8765. There are two views:

- **Match plan** (the real-world use): pick the team batting and the team bowling (the real latest-season XIs from the data). It builds a batter-by-bowler heatmap and a game plan for the bowling captain or a fantasy-team picker. Solid cells use the batter's own history. Dashed cells are where the two have barely met, so the score is inferred by walking the Relate graph through similar batters. Those dashed cells are where the graph earns its place.
- **Batter whisper**: pick one batter and see the bowlers most likely to get him out, with the path as a graph.

In the whisper view, type a batter (try `Kohli`, `Dhoni`, `Rohit`, `Warner`), press **Whisper**. Click a card to see its path graph. Open "Cypher this page ran in Relate" to see the queries.

Loading about 800 players and 31,000 matchups takes roughly 1 to 2 seconds. Each query takes a fraction of a second.

## Python CLI and MCP server

Needs Python 3.13 (the `relate-db` wheel is not available for older versions on Windows).

```powershell
py -3.13 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

Download the data from [Cricsheet](https://cricsheet.org/downloads/ipl_json.zip) (the IPL JSON zip) and save it as `data/ipl_json.zip`. To use another path, set the `WICKET_DATA` environment variable.

```powershell
python -m wicket whisper "V Kohli"          # who gets him out, with evidence
python -m wicket matchup "V Kohli" "JJ Bumrah"
python -m wicket partners "V Kohli"         # best batting partners
python -m wicket venues "JJ Bumrah"         # where a bowler takes wickets
python -m wicket threats "V Kohli"          # his own record against bowlers
python -m wicket find kohli                 # look up player names
```

If a name is ambiguous, the tool lists the candidates instead of guessing.

### MCP server

`python -m wicket.mcp_server` serves five tools over stdio: `find_player`, `who_gets_him_out`, `batter_vs_bowler`, `similar_batters`, `best_partners`. Example client config:

```json
{
  "mcpServers": {
    "wicket-whisperer": {
      "command": ".venv\\Scripts\\python.exe",
      "args": ["-m", "wicket.mcp_server"]
    }
  }
}
```

### Regenerate the browser data

```powershell
python -m wicket.export
```

This writes `web/data/graph.json` and `web/data/cypher.json`. The Cypher text comes from the same constants the Python code uses, so the CLI, the MCP server and the browser page run identical queries.

### Re-record the demo video (optional)

The demo video is an automated capture of the real app with narration. The scripts are in `tools/`: `make_audio.py` (text-to-speech via `edge-tts`, which sends the narration text to Microsoft's online voice service), `record_demo.mjs` (Chrome driven by `playwright-core`) and `mux.py` (joins audio and video with ffmpeg from `imageio-ffmpeg`). Dependencies for the audio and mux steps are in `tools/requirements-demo.txt`. Each script's header has the exact commands.

### Tests

```powershell
python -m pytest
```

`pytest.ini` passes `-p no:faulthandler` because Python's faulthandler triggers a Windows access violation inside Relate on very small graphs. Everything else is unaffected. I have not investigated the root cause.

## How Relate is used

- **Embedded graph database**: `relate-db` in Python, `@relate/relate-wasm` in the browser. No server process.
- **Relate mode: in memory.** The graph is rebuilt at startup (from `web/data/graph.json` in the browser, from `data/ipl_json.zip` in Python), so there is no persistent store to commit. **Why:** loading takes a second or two and queries are instant, which keeps the app a zero-install static page with nothing to persist or sync.
- **Graph model**: `Player`, `Team`, `Venue` nodes. `FACED {balls, runs, dismissals}` (batter to bowler), `PARTNERED {balls, runs}`, `PLAYED_FOR {matches}`, `PLAYED_AT {balls, runs, wickets}`.
- **Cypher**: `UNWIND` with parameters for bulk loading, `MERGE`/`CREATE`, multi-hop path patterns for the whisper query, aggregation, list comprehensions, `shortestPath`.
- **Same queries in two runtimes**: native Python and WebAssembly.

The graph is built from 1,243 IPL matches: 809 players, 31,370 batter/bowler matchups and 5,409 batting partnerships.

## How this maps to the judging criteria

| Criterion | Where to look |
|---|---|
| Relate and connected context (30) | Every answer is a multi-hop Cypher walk (batter → shared dismisser → similar batter → candidate bowler). The Match plan's dashed cells exist only because of the graph: those pairs have almost no direct data. The page shows the exact Cypher it ran. Relate runs embedded in Python and as WebAssembly in the browser, with the same queries. |
| Functionality and completeness (25) | Browser app with two 3D views, a Python CLI, an MCP server, a data exporter and 18 tests. Works offline once the data zip is in place. |
| Usefulness (20) | Match plan for a bowling captain or fantasy-cricket player: batter-by-bowler danger, a game plan with the evidence, and a ranked attack. |
| Documentation and reproducibility (15) | This README, a vendored runtime (no npm), pinned data source, `pytest`, and a stated list of limits. |
| Creativity (10) | The graph is used to answer questions about pairs that never met; the 3D evidence graph and danger bars let you rotate around the evidence. |

## Data

Ball-by-ball data from [Cricsheet](https://cricsheet.org), used under its open data licence (Open Data Commons Attribution License). Credit to Cricsheet and its contributors. The data zip is not committed to this repo.

## AI and third-party tools

- **No LLM or paid service runs in this app**, and no API keys are needed. The scoring is plain graph queries and arithmetic.
- Relate (`relate-db`, `@relate/relate-wasm`) is the database.
- The `mcp` Python SDK serves the MCP tools.
- [three.js](https://threejs.org) (MIT, vendored in `web/vendor/three`) draws the 3D views.
- Barlow and Barlow Condensed fonts (SIL Open Font License, vendored in `web/vendor/fonts`).
- The project was built with help from Claude Code (an AI coding assistant), which wrote much of the code under my direction.

## Limits (please read)

- These are **statistical hints from past IPL data, not predictions**. Cricket outcomes depend on pitch, form, match situation and luck.
- Score differences between top bowlers are small: roughly 5.2 to 5.7 dismissals per 100 balls against a league rate of 4.74. Check the sample sizes shown on each card.
- Players with little data return "not enough evidence" instead of a guess.
- IPL only; no international or other T20 leagues.
- Dismissal credit goes to the bowler only for bowler-credited kinds (bowled, caught, lbw, stumped, caught and bowled, hit wicket). Run outs are not counted.
