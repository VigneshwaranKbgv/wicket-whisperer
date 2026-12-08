"""Parse Cricsheet ball-by-ball JSON into aggregated graph rows (no database here)."""

from __future__ import annotations

import json
import zipfile
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

# Dismissals credited to the bowler. Run outs and similar are not.
BOWLER_KINDS = {"bowled", "caught", "lbw", "stumped", "caught and bowled", "hit wicket"}


@dataclass
class Aggregates:
    players: dict[str, str] = field(default_factory=dict)  # id -> name
    teams: set[str] = field(default_factory=set)
    venues: set[str] = field(default_factory=set)
    matches: int = 0
    # (batter_id, bowler_id) -> [balls, runs, dismissals]
    faced: dict[tuple[str, str], list[int]] = field(default_factory=lambda: defaultdict(lambda: [0, 0, 0]))
    # (batter_id, non_striker_id) -> [balls, runs] (ordered pair, lower id first)
    partnered: dict[tuple[str, str], list[int]] = field(default_factory=lambda: defaultdict(lambda: [0, 0]))
    # (player_id, team) -> matches played
    played_for: dict[tuple[str, str], int] = field(default_factory=lambda: defaultdict(int))
    # (player_id, venue) -> [bat_balls, bat_runs, wickets]
    played_at: dict[tuple[str, str], list[int]] = field(default_factory=lambda: defaultdict(lambda: [0, 0, 0]))
    # team -> (date of its latest match, player ids in that match): the "last XI", used for the match planner
    last_xi: dict[str, tuple[str, list[str]]] = field(default_factory=dict)
    # (team, player id) -> date of the player's latest match for that team
    last_seen: dict[tuple[str, str], str] = field(default_factory=dict)


def _legal(delivery: dict) -> bool:
    extras = delivery.get("extras", {})
    return "wides" not in extras and "noballs" not in extras


def add_match(agg: Aggregates, match: dict) -> None:
    info = match["info"]
    people = info["registry"]["people"]
    venue = info.get("venue", "Unknown")
    agg.matches += 1
    agg.venues.add(venue)
    date = (info.get("dates") or [""])[0]
    for team, names in info["players"].items():
        agg.teams.add(team)
        if team not in agg.last_xi or date >= agg.last_xi[team][0]:
            agg.last_xi[team] = (date, [people.get(n, n) for n in names])
        for name in names:
            pid = people.get(name, name)
            agg.players[pid] = name
            agg.played_for[(pid, team)] += 1
            agg.last_seen[(team, pid)] = max(date, agg.last_seen.get((team, pid), ""))
    for innings in match.get("innings", []):
        for over in innings["overs"]:
            for d in over["deliveries"]:
                batter = people.get(d["batter"], d["batter"])
                bowler = people.get(d["bowler"], d["bowler"])
                non_striker = people.get(d["non_striker"], d["non_striker"])
                runs = d["runs"]["batter"]
                legal = _legal(d)
                pair = agg.faced[(batter, bowler)]
                pair[1] += runs
                bat_at = agg.played_at[(batter, venue)]
                bat_at[1] += runs
                if legal:
                    pair[0] += 1
                    bat_at[0] += 1
                partner = agg.partnered[tuple(sorted((batter, non_striker)))]
                partner[1] += d["runs"]["total"]
                if legal:
                    partner[0] += 1
                for w in d.get("wickets", []):
                    if w["kind"] in BOWLER_KINDS and people.get(w["player_out"], w["player_out"]) == batter:
                        pair[2] += 1
                        agg.played_at[(bowler, venue)][2] += 1


def load_zip(path: str | Path, limit: int | None = None) -> Aggregates:
    agg = Aggregates()
    with zipfile.ZipFile(path) as z:
        names = sorted(n for n in z.namelist() if n.endswith(".json"))
        for name in names[:limit]:
            add_match(agg, json.loads(z.read(name)))
    return agg
