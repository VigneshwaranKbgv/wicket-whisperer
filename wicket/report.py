"""Plain-text rendering of query results."""

from __future__ import annotations

from .queries import Record, Suggestion

CAVEAT = (
    "Based on past IPL ball-by-ball data. These are statistical hints, not predictions: "
    "check the sample sizes before trusting them."
)


def record_text(r: Record, count_label: str | None = "out") -> str:
    """count_label names the dismissals column ('out', 'wickets taken'); None leaves it out (partnerships)."""
    base = f"{r.runs} runs off {r.balls} balls (SR {r.strike_rate})"
    return f"{base}, {count_label} {r.dismissals}x" if count_label else base


def whisper_text(batter: str, suggestions: list[Suggestion]) -> str:
    if not suggestions:
        return f"Not enough similar-batter evidence for {batter}."
    lines = [f"Who gets {batter} out? Ranked by similar batters' dismissal rate (per 100 balls):", ""]
    for i, s in enumerate(suggestions, 1):
        direct = f"{batter} himself: {record_text(s.direct)}" if s.direct else f"{batter} has barely faced him"
        lines.append(f"{i}. {s.bowler}  (score {s.score}, backed by {s.similar_batters_used} similar batters)")
        lines.append(f"   {direct}")
        for e in s.evidence:
            lines.append(f"   path: {batter} ~ {e.similar_batter} (share {e.shared_dismissers} dismissers) -> {s.bowler}: {record_text(e.record)}")
    lines += ["", CAVEAT]
    return "\n".join(lines)


def matchup_text(batter: str, bowler: str, r: Record | None) -> str:
    return f"{batter} vs {bowler}: " + (record_text(r) if r else "they have never met in the dataset.")


def pairs_text(title: str, pairs: list[tuple[str, Record]], count_label: str | None = "out") -> str:
    if not pairs:
        return f"{title}: nothing found."
    return "\n".join([title] + [f"  {name}: {record_text(r, count_label)}" for name, r in pairs])
