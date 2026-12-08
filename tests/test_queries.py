import pytest

from wicket import queries
from wicket.graph import build
from wicket.ingest import Aggregates


def _db():
    """T is dismissed by Y1 and Y2. S1 and S2 are dismissed by the same two, and also by X.
    N is dismissed only by Z, so he is not similar to T. T has never faced X."""
    agg = Aggregates()
    agg.players = {k: k for k in ["T", "S1", "S2", "N", "Y1", "Y2", "X", "Z"]}
    agg.teams = {"Reds"}
    agg.venues = {"Ground"}
    agg.faced.update(
        {
            ("T", "Y1"): [20, 20, 2],
            ("T", "Y2"): [20, 25, 2],
            ("S1", "Y1"): [20, 18, 2],
            ("S1", "Y2"): [20, 20, 1],
            ("S1", "X"): [24, 15, 4],
            ("S2", "Y1"): [20, 20, 1],
            ("S2", "Y2"): [20, 20, 2],
            ("S2", "X"): [24, 20, 3],
            ("N", "Z"): [24, 10, 5],
        }
    )
    agg.partnered.update({("S1", "T"): [120, 150], ("S2", "T"): [60, 60]})
    agg.played_for.update({(p, "Reds"): 1 for p in agg.players})
    agg.played_at.update({("T", "Ground"): [40, 45, 0]})
    return build(agg)


def test_matchup_returns_direct_record_or_none() -> None:
    db = _db()
    assert queries.matchup(db, "T", "Y1") == queries.Record(20, 20, 2)
    assert queries.matchup(db, "T", "X") is None


def test_similar_batters_share_dismissers_and_exclude_unrelated() -> None:
    names = [n for n, _ in queries.similar_batters(_db(), "T")]
    assert set(names) == {"S1", "S2"}


def test_whisper_infers_a_bowler_the_batter_never_faced() -> None:
    top = queries.whisper(_db(), "T", min_similar=2)[0]
    assert top.bowler == "X"
    assert top.direct is None
    assert top.similar_batters_used == 2
    assert {e.similar_batter for e in top.evidence} == {"S1", "S2"}


def test_whisper_score_without_shrinkage_is_weighted_dismissals_per_100_balls() -> None:
    top = queries.whisper(_db(), "T", min_similar=2, prior_balls=0)[0]
    assert top.score == pytest.approx(100 * (4 + 3) / (24 + 24), abs=0.01)


def test_whisper_shrinks_small_samples_towards_the_league_rate() -> None:
    db = _db()
    raw = queries.whisper(db, "T", min_similar=2, prior_balls=0)[0].score
    shrunk = queries.whisper(db, "T", min_similar=2, prior_balls=60)[0].score
    league = 100 * queries.league_dismissal_rate(db)
    assert league < shrunk < raw


def test_whisper_drops_bowlers_backed_by_too_few_similar_batters() -> None:
    assert queries.whisper(_db(), "T", min_similar=3) == []


def test_direct_threats_respect_min_balls() -> None:
    db = _db()
    assert {b for b, _ in queries.direct_threats(db, "T", min_balls=20)} == {"Y1", "Y2"}
    assert queries.direct_threats(db, "T", min_balls=21) == []


def test_best_partners_ordered_by_run_rate() -> None:
    partners = queries.best_partners(_db(), "T", min_balls=60)
    assert [p for p, _ in partners] == ["S1", "S2"]  # 1.25 runs per ball beats 1.0


def test_find_players_is_case_insensitive() -> None:
    assert queries.find_players(_db(), "s") == ["S1", "S2"]
