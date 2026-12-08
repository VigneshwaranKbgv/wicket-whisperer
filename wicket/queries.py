"""Cricket questions answered by walking the Relate graph. Every answer carries its evidence."""

from __future__ import annotations

from dataclasses import dataclass

import relate


# Cypher shared with the browser page (exported by wicket.export), so both run the same queries.
SIMILAR_CYPHER = (
    "MATCH (t:Player {name: $a})-[ft:FACED]->(y:Player)<-[fs:FACED]-(s:Player) "
    "WHERE ft.dismissals > 0 AND fs.dismissals > 0 AND s <> t "
    "WITH s, count(DISTINCT y) AS shared WHERE shared >= $m "
    "RETURN s.name AS name, shared ORDER BY shared DESC, name LIMIT $n"
)
WHISPER_CYPHER = (
    "MATCH (t:Player {name: $a})-[ft:FACED]->(y:Player)<-[fs:FACED]-(s:Player) "
    "WHERE ft.dismissals > 0 AND fs.dismissals > 0 AND s <> t "
    "WITH t, s, count(DISTINCT y) AS shared WHERE shared >= $m "
    "MATCH (s)-[fx:FACED]->(x:Player) WHERE fx.balls >= $mb AND x.name <> t.name "
    "RETURN x.name AS bowler, s.name AS similar, shared, fx.balls AS balls, fx.runs AS runs, fx.dismissals AS out"
)
THREATS_CYPHER = (
    "MATCH (:Player {name: $a})-[f:FACED]->(b:Player) WHERE f.balls >= $m AND f.dismissals > 0 "
    "RETURN b.name AS bowler, f.balls AS balls, f.runs AS runs, f.dismissals AS out "
    "ORDER BY toFloat(f.dismissals) / f.balls DESC, f.dismissals DESC LIMIT $n"
)
LEAGUE_CYPHER = "MATCH ()-[f:FACED]->() RETURN sum(f.dismissals) AS o, sum(f.balls) AS b"
MATCHUP_CYPHER = (
    "MATCH (:Player {name: $a})-[f:FACED]->(:Player {name: $b}) "
    "RETURN f.balls AS balls, f.runs AS runs, f.dismissals AS out"
)


@dataclass(frozen=True)
class Record:
    balls: int
    runs: int
    dismissals: int

    @property
    def strike_rate(self) -> float:
        return round(100 * self.runs / self.balls, 1) if self.balls else 0.0


@dataclass(frozen=True)
class Evidence:
    """One step of the inferred path: a similar batter and how he fared against the bowler."""

    similar_batter: str
    shared_dismissers: int
    record: Record


@dataclass(frozen=True)
class Suggestion:
    bowler: str
    score: float  # similarity-weighted dismissals per 100 balls, shrunk towards the league rate
    direct: Record | None  # what the target batter actually did against this bowler
    evidence: tuple[Evidence, ...]
    similar_batters_used: int


def _rows(db: relate.Database, query: str, params: dict | None = None) -> list[dict]:
    return db.execute(query, params or {}).data


def find_players(db: relate.Database, text: str, limit: int = 8) -> list[str]:
    """Case-insensitive substring search over player names."""
    rows = _rows(
        db,
        "MATCH (p:Player) WHERE toLower(p.name) CONTAINS toLower($t) RETURN p.name AS name ORDER BY name LIMIT $n",
        {"t": text, "n": limit},
    )
    return [r["name"] for r in rows]


def activity(db: relate.Database, name: str) -> int:
    """Balls this player has batted or bowled in the dataset: a proxy for how well known he is."""
    rows = _rows(
        db,
        "MATCH (p:Player {name: $a}) OPTIONAL MATCH (p)-[f:FACED]-() RETURN coalesce(sum(f.balls), 0) AS n",
        {"a": name},
    )
    return rows[0]["n"]


def matchup(db: relate.Database, batter: str, bowler: str) -> Record | None:
    rows = _rows(db, MATCHUP_CYPHER, {"a": batter, "b": bowler})
    return Record(rows[0]["balls"], rows[0]["runs"], rows[0]["out"]) if rows else None


def direct_threats(db: relate.Database, batter: str, min_balls: int = 12, limit: int = 5) -> list[tuple[str, Record]]:
    """Bowlers with the best dismissal record against this batter, from his own history."""
    rows = _rows(db, THREATS_CYPHER, {"a": batter, "m": min_balls, "n": limit})
    return [(r["bowler"], Record(r["balls"], r["runs"], r["out"])) for r in rows]


def similar_batters(db: relate.Database, batter: str, min_shared: int = 2, limit: int = 15) -> list[tuple[str, int]]:
    """Batters who were dismissed by the same bowlers: path  batter -> bowler <- other batter."""
    rows = _rows(db, SIMILAR_CYPHER, {"a": batter, "m": min_shared, "n": limit})
    return [(r["name"], r["shared"]) for r in rows]


def league_dismissal_rate(db: relate.Database) -> float:
    """Bowler-credited dismissals per ball across the whole dataset: the prior small samples shrink towards."""
    row = _rows(db, LEAGUE_CYPHER)[0]
    return row["o"] / row["b"] if row["b"] else 0.0


def whisper(
    db: relate.Database,
    batter: str,
    min_shared: int = 2,
    min_balls: int = 12,
    top: int = 5,
    evidence_per_bowler: int = 3,
    min_similar: int = 8,
    prior_balls: int = 150,
) -> list[Suggestion]:
    """Who is most likely to get this batter out?

    Walks  batter -> bowler <- similar batter -> candidate bowler  and scores each candidate by how often
    the similar batters were dismissed by him. Each similar batter is weighted by how many dismissers he
    shares with the target (relative to the most similar one). Works even when the target has barely faced
    the candidate.

    Small samples are shrunk towards the league dismissal rate: the score behaves as if `prior_balls`
    league-average balls were added, so a bowler with 3 lucky balls cannot outrank a proven one.
    Bowlers backed by fewer than `min_similar` similar batters are left out.
    """
    prior = league_dismissal_rate(db)
    rows = _rows(db, WHISPER_CYPHER, {"a": batter, "m": min_shared, "mb": min_balls})
    by_bowler: dict[str, list[dict]] = {}
    for r in rows:
        by_bowler.setdefault(r["bowler"], []).append(r)

    suggestions: list[Suggestion] = []
    top_shared = max((r["shared"] for r in rows), default=1)
    for bowler, items in by_bowler.items():
        if len(items) < min_similar:
            continue
        weighted_outs = sum(i["shared"] / top_shared * i["out"] for i in items)
        weighted_balls = sum(i["shared"] / top_shared * i["balls"] for i in items)
        if not weighted_outs:
            continue
        items.sort(key=lambda i: (i["shared"] * i["out"], i["balls"]), reverse=True)
        evidence = tuple(
            Evidence(i["similar"], i["shared"], Record(i["balls"], i["runs"], i["out"]))
            for i in items
            if i["out"] > 0
        )[:evidence_per_bowler]
        suggestions.append(
            Suggestion(
                bowler=bowler,
                score=round(100 * (weighted_outs + prior * prior_balls) / (weighted_balls + prior_balls), 2),
                direct=matchup(db, batter, bowler),
                evidence=evidence,
                similar_batters_used=len(items),
            )
        )
    suggestions.sort(key=lambda s: (s.score, s.similar_batters_used), reverse=True)
    return suggestions[:top]


def best_partners(db: relate.Database, batter: str, min_balls: int = 60, limit: int = 5) -> list[tuple[str, Record]]:
    """Batting partners with the highest run rate together (the partnership edge is stored once per pair)."""
    rows = _rows(
        db,
        "MATCH (:Player {name: $a})-[r:PARTNERED]-(q:Player) WHERE r.balls >= $m "
        "RETURN q.name AS partner, r.balls AS balls, r.runs AS runs ORDER BY toFloat(r.runs) / r.balls DESC LIMIT $n",
        {"a": batter, "m": min_balls, "n": limit},
    )
    return [(r["partner"], Record(r["balls"], r["runs"], 0)) for r in rows]


def venue_record(db: relate.Database, player: str, limit: int = 5) -> list[tuple[str, Record]]:
    """Where this player has scored the most runs (batting) and taken the most wickets."""
    rows = _rows(
        db,
        "MATCH (:Player {name: $a})-[r:PLAYED_AT]->(v:Venue) WHERE r.balls > 0 OR r.wickets > 0 "
        "RETURN v.name AS venue, r.balls AS balls, r.runs AS runs, r.wickets AS w ORDER BY r.runs DESC LIMIT $n",
        {"a": player, "n": limit},
    )
    return [(r["venue"], Record(r["balls"], r["runs"], r["w"])) for r in rows]
