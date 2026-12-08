from wicket.graph import build
from wicket.ingest import Aggregates, add_match


def _match() -> dict:
    def ball(batter: str, bowler: str, runs: int, extras: dict | None = None, wicket: str | None = None) -> dict:
        d = {"batter": batter, "bowler": bowler, "non_striker": "Sam", "runs": {"batter": runs, "extras": 0, "total": runs}}
        if extras:
            d["extras"] = extras
        if wicket:
            d["wickets"] = [{"kind": wicket, "player_out": batter}]
        return d

    return {
        "info": {
            "venue": "Test Ground",
            "players": {"Reds": ["Ann", "Sam"], "Blues": ["Bo"]},
            "registry": {"people": {"Ann": "a1", "Sam": "s1", "Bo": "b1"}},
        },
        "innings": [
            {
                "overs": [
                    {
                        "deliveries": [
                            ball("Ann", "Bo", 4),
                            ball("Ann", "Bo", 1, extras={"wides": 1}),  # not a legal ball
                            ball("Ann", "Bo", 0, wicket="bowled"),
                            ball("Sam", "Bo", 0, wicket="run out"),  # not credited to the bowler
                        ]
                    }
                ]
            }
        ],
    }


def _agg() -> Aggregates:
    agg = Aggregates()
    add_match(agg, _match())
    return agg


def test_matchup_counts_legal_balls_runs_and_credited_dismissals() -> None:
    assert _agg().faced[("a1", "b1")] == [2, 5, 1]


def test_run_out_is_not_credited_to_the_bowler() -> None:
    assert _agg().faced[("s1", "b1")] == [1, 0, 0]


def test_partnership_pair_is_ordered_and_counts_runs() -> None:
    assert _agg().partnered[("a1", "s1")] == [2, 5]


def test_graph_has_expected_shape() -> None:
    db = build(_agg())
    assert db.node_count() == 3 + 2 + 1  # players, teams, venue
    rows = db.execute("MATCH (:Player {id: 'a1'})-[f:FACED]->(:Player {id: 'b1'}) RETURN f.dismissals AS out").data
    assert rows == [{"out": 1}]
