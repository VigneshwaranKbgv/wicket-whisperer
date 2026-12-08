"""Shared entry points used by both the CLI and the MCP server."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

import relate

from . import queries
from .graph import build
from .ingest import load_zip

DEFAULT_DATA = Path(__file__).resolve().parent.parent / "data" / "ipl_json.zip"


DOMINANT = 5  # a match this many times more active than the runner-up wins automatically


class PlayerNotFound(LookupError):
    """Raised with a helpful message when a name matches no player, or too many."""


@lru_cache(maxsize=1)
def get_db() -> relate.Database:
    """Build the graph once per process from the Cricsheet zip (override with WICKET_DATA)."""
    return build(load_zip(os.environ.get("WICKET_DATA", DEFAULT_DATA)))


def resolve(db: relate.Database, text: str) -> str:
    """Turn user text like 'kohli' into the exact stored player name, or explain what went wrong."""
    matches = queries.find_players(db, text, limit=8)
    exact = [m for m in matches if m.lower() == text.lower()]
    if exact:
        return exact[0]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise PlayerNotFound(f"No player matches '{text}'. Try part of the surname.")
    ranked = sorted(((queries.activity(db, m), m) for m in matches), reverse=True)
    if ranked[0][0] >= DOMINANT * max(ranked[1][0], 1):
        return ranked[0][1]  # one clearly better-known player, e.g. 'kohli' -> V Kohli
    raise PlayerNotFound(f"'{text}' is ambiguous. Did you mean: {', '.join(m for _, m in ranked)}?")
