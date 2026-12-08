"""Load aggregated cricket rows into a Relate graph."""

from __future__ import annotations

import relate

from .ingest import Aggregates

CHUNK = 5000

# Shared with the browser page (exported by wicket.export).
PLAYER_CYPHER = "UNWIND $rows AS r CREATE (:Player {id: r.id, name: r.name})"
FACED_CYPHER = (
    "UNWIND $rows AS r MATCH (a:Player {id: r.a}), (b:Player {id: r.b}) "
    "CREATE (a)-[:FACED {balls: r.balls, runs: r.runs, dismissals: r.out}]->(b)"
)


def _chunks(rows: list[dict]):
    for i in range(0, len(rows), CHUNK):
        yield rows[i : i + CHUNK]


def _run(db: relate.Database, query: str, rows: list[dict]) -> None:
    for chunk in _chunks(rows):
        db.execute(query, {"rows": chunk})


def build(agg: Aggregates, path: str = ":memory:") -> relate.Database:
    db = relate.Database(path)
    _run(db, PLAYER_CYPHER, [{"id": i, "name": n} for i, n in agg.players.items()])
    _run(db, "UNWIND $rows AS r CREATE (:Team {name: r.name})", [{"name": t} for t in sorted(agg.teams)])
    _run(db, "UNWIND $rows AS r CREATE (:Venue {name: r.name})", [{"name": v} for v in sorted(agg.venues)])
    _run(
        db,
        FACED_CYPHER,
        [{"a": a, "b": b, "balls": v[0], "runs": v[1], "out": v[2]} for (a, b), v in agg.faced.items()],
    )
    _run(
        db,
        "UNWIND $rows AS r MATCH (a:Player {id: r.a}), (b:Player {id: r.b}) "
        "CREATE (a)-[:PARTNERED {balls: r.balls, runs: r.runs}]->(b)",
        [{"a": a, "b": b, "balls": v[0], "runs": v[1]} for (a, b), v in agg.partnered.items() if a != b],
    )
    _run(
        db,
        "UNWIND $rows AS r MATCH (p:Player {id: r.p}), (t:Team {name: r.t}) CREATE (p)-[:PLAYED_FOR {matches: r.n}]->(t)",
        [{"p": p, "t": t, "n": n} for (p, t), n in agg.played_for.items()],
    )
    _run(
        db,
        "UNWIND $rows AS r MATCH (p:Player {id: r.p}), (v:Venue {name: r.v}) "
        "CREATE (p)-[:PLAYED_AT {balls: r.balls, runs: r.runs, wickets: r.w}]->(v)",
        [{"p": p, "v": v, "balls": x[0], "runs": x[1], "w": x[2]} for (p, v), x in agg.played_at.items()],
    )
    return db
