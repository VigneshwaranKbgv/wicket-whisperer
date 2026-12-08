"""Export the graph rows and the shared Cypher for the browser page (Relate compiled to WebAssembly).

Run:  python -m wicket.export
"""

from __future__ import annotations

import json
import os
from datetime import date, timedelta
from pathlib import Path

from . import graph, queries
from .ingest import load_zip
from .service import DEFAULT_DATA

OUT = Path(__file__).resolve().parent.parent / "web" / "data"


def current_squads(agg, ids) -> list[dict]:
    """Teams that played in the latest season of the data, with their most recent XI (player indexes)."""
    newest = max(d for d, _ in agg.last_xi.values())
    cutoff = (date.fromisoformat(newest) - timedelta(days=400)).isoformat()
    return sorted(
        (
            {
                "team": team,
                "date": d,
                "xi": [ids[p] for p in xi],
                # everyone who played for the team in the latest season: the bowling options
                "squad": [ids[p] for (t, p), seen in agg.last_seen.items() if t == team and seen >= cutoff],
            }
            for team, (d, xi) in agg.last_xi.items()
            if d >= cutoff
        ),
        key=lambda s: s["team"],
    )


def export(out: Path = OUT) -> None:
    agg = load_zip(os.environ.get("WICKET_DATA", DEFAULT_DATA))
    ids = {pid: i for i, pid in enumerate(agg.players)}
    out.mkdir(parents=True, exist_ok=True)
    graph_json = {
        "source": "Cricsheet IPL ball-by-ball (https://cricsheet.org)",
        "matches": agg.matches,
        "players": list(agg.players.values()),
        # [batter index, bowler index, balls, runs, dismissals]
        "squads": current_squads(agg, ids),
        "faced": [[ids[a], ids[b], v[0], v[1], v[2]] for (a, b), v in agg.faced.items()],
    }
    cypher_json = {
        "player": graph.PLAYER_CYPHER,
        "faced": graph.FACED_CYPHER,
        "whisper": queries.WHISPER_CYPHER,
        "similar": queries.SIMILAR_CYPHER,
        "threats": queries.THREATS_CYPHER,
        "league": queries.LEAGUE_CYPHER,
        "matchup": queries.MATCHUP_CYPHER,
        "defaults": {"min_shared": 2, "min_balls": 12, "min_similar": 8, "prior_balls": 150, "top": 5, "evidence": 3, "direct_min": 30, "plan_bowlers": 6},
    }
    (out / "graph.json").write_text(json.dumps(graph_json, separators=(",", ":")), encoding="utf-8")
    (out / "cypher.json").write_text(json.dumps(cypher_json, indent=2), encoding="utf-8")
    print(f"wrote {out} ({len(graph_json['players'])} players, {len(graph_json['faced'])} matchups)")


if __name__ == "__main__":
    export()
