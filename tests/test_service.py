import pytest

from tests.test_queries import _db
from wicket import report
from wicket.service import PlayerNotFound, resolve


def test_resolve_exact_and_partial_names() -> None:
    db = _db()
    assert resolve(db, "T") == "T"
    assert resolve(db, "y1") == "Y1"


def test_resolve_no_match_explains() -> None:
    with pytest.raises(PlayerNotFound, match="No player matches"):
        resolve(_db(), "zzz")


def test_resolve_ambiguous_lists_candidates() -> None:
    with pytest.raises(PlayerNotFound, match="ambiguous"):
        resolve(_db(), "s")  # S1 and S2 are equally active


def test_report_whisper_names_the_path_and_the_caveat() -> None:
    from wicket import queries

    text = report.whisper_text("T", queries.whisper(_db(), "T", min_similar=2))
    assert "path: T ~ S1" in text and "statistical hints" in text


def test_report_labels_partnerships_without_dismissals() -> None:
    from wicket.queries import Record

    assert "out" not in report.pairs_text("Partners", [("A", Record(10, 12, 0))], None)
