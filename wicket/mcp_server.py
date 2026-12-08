"""MCP server: lets an agent ask Wicket Whisperer cricket matchup questions over stdio.

Run:  python -m wicket.mcp_server
"""

from __future__ import annotations

from dataclasses import asdict

from mcp.server.mcpserver import MCPServer

from . import queries, report
from .service import PlayerNotFound, get_db, resolve

server = MCPServer(
    "wicket-whisperer",
    instructions=(
        "Cricket matchup graph built from IPL ball-by-ball data and stored in Relate. "
        "Player names are Cricsheet style, e.g. 'V Kohli'; partial names are resolved. "
        "Answers are statistical hints from past data, not predictions; always mention sample sizes."
    ),
)


def _player(text: str) -> str:
    return resolve(get_db(), text)


@server.tool()
def find_player(text: str) -> list[str]:
    """Search player names by part of the name."""
    return queries.find_players(get_db(), text, limit=20)


@server.tool()
def who_gets_him_out(batter: str, top: int = 5) -> dict:
    """Which bowlers are most likely to dismiss this batter? Returns ranked bowlers, each with the
    evidence path (similar batters who were dismissed by that bowler) and the batter's own record."""
    try:
        name = _player(batter)
    except PlayerNotFound as e:
        return {"error": str(e)}
    suggestions = queries.whisper(get_db(), name, top=top)
    return {"batter": name, "suggestions": [asdict(s) for s in suggestions], "summary": report.whisper_text(name, suggestions)}


@server.tool()
def batter_vs_bowler(batter: str, bowler: str) -> dict:
    """Head-to-head record: balls, runs and dismissals."""
    try:
        a, b = _player(batter), _player(bowler)
    except PlayerNotFound as e:
        return {"error": str(e)}
    record = queries.matchup(get_db(), a, b)
    return {"batter": a, "bowler": b, "record": asdict(record) if record else None, "summary": report.matchup_text(a, b, record)}


@server.tool()
def similar_batters(batter: str, limit: int = 10) -> dict:
    """Batters who were dismissed by the same bowlers (path: batter -> bowler <- other batter)."""
    try:
        name = _player(batter)
    except PlayerNotFound as e:
        return {"error": str(e)}
    return {"batter": name, "similar": [{"name": n, "shared_dismissers": s} for n, s in queries.similar_batters(get_db(), name, limit=limit)]}


@server.tool()
def best_partners(player: str) -> dict:
    """Batting partners with the highest run rate together."""
    try:
        name = _player(player)
    except PlayerNotFound as e:
        return {"error": str(e)}
    return {"player": name, "partners": [{"name": n, **asdict(r)} for n, r in queries.best_partners(get_db(), name)]}


if __name__ == "__main__":
    server.run()
