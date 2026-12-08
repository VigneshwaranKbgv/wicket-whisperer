"""Command line: python -m wicket whisper "kohli"."""

from __future__ import annotations

import argparse
import sys

from . import queries, report
from .service import PlayerNotFound, get_db, resolve


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="wicket", description="Wicket Whisperer: a cricket matchup graph on Relate.")
    sub = p.add_subparsers(dest="command", required=True)
    w = sub.add_parser("whisper", help="who is most likely to get this batter out?")
    w.add_argument("batter")
    w.add_argument("--top", type=int, default=5)
    m = sub.add_parser("matchup", help="batter vs bowler record")
    m.add_argument("batter")
    m.add_argument("bowler")
    for name, helptext in [("partners", "best batting partners"), ("venues", "best venues"), ("threats", "bowlers who dismissed him most")]:
        s = sub.add_parser(name, help=helptext)
        s.add_argument("player")
    f = sub.add_parser("find", help="search player names")
    f.add_argument("text")
    return p


def run(argv: list[str]) -> str:
    args = build_parser().parse_args(argv)
    db = get_db()
    if args.command == "find":
        return "\n".join(queries.find_players(db, args.text, limit=20)) or "No match."
    if args.command == "matchup":
        a, b = resolve(db, args.batter), resolve(db, args.bowler)
        return report.matchup_text(a, b, queries.matchup(db, a, b))
    player = resolve(db, args.batter if args.command == "whisper" else args.player)
    if args.command == "whisper":
        return report.whisper_text(player, queries.whisper(db, player, top=args.top))
    if args.command == "partners":
        return report.pairs_text(f"Best partners for {player}", queries.best_partners(db, player), None)
    if args.command == "venues":
        return report.pairs_text(f"Best venues for {player}", queries.venue_record(db, player), "wickets taken")
    return report.pairs_text(f"Bowlers who dismiss {player} most", queries.direct_threats(db, player))


def main() -> None:
    try:
        print(run(sys.argv[1:]))
    except PlayerNotFound as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
