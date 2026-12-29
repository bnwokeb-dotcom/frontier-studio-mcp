# curiosity_score.py — the scroll test, 12 points, deterministic
# usage: python curiosity_score.py "Title" ...   |  python curiosity_score.py --file titles.txt
# Levers: C1 gap · C2 her claim · C3 concrete object · C4 specific number/name · C5 no vague words · C6 breath
import re, sys

TURN = [" but ", " then ", " when ", " until ", " after ", " — ", " - ", " on, "]
CLAIM = ["won't", "wouldn't", "asked", "begged", "let ", "leave", "stay", "take him", "back", "hide",
         "marry", "husband", "wife", "chooses", "saved", "keep"]
CONCRETE = ["well", "rope", "bucket", "lamp", "book", "wall", "chapel", "bread", "skin", "chimney",
            "hive", "wax", "stone", "quarry", "block", "bog", "bridge", "arm", "finger", "corn",
            "gate", "coin", "tea", "cup", "door", "boat", "field", "net", "sea", "lake", "island"]
VAGUE = ["something", "creature", "creatures", "unknown", "mysterious", "ancient evil", "evil",
         "nothing is as it seems", "secret", "thing ", "they ", "it came"]
NUM = re.compile(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|thirty|hundred|thousand)\b", re.I)


def score(t):
    low = " " + t.lower() + " "
    s = {}
    s["C1 gap"] = 2 if (" — " in t or " - " in t) and any(w in low for w in TURN) else (1 if any(w in low for w in TURN) else 0)
    s["C2 claim"] = 2 if any(w in low for w in CLAIM) else 0
    hits = sum(1 for w in CONCRETE if w in low)
    s["C3 concrete"] = 2 if hits >= 2 else hits
    s["C4 specific"] = 2 if NUM.search(t) else 0
    v = sum(1 for w in VAGUE if w in low)
    s["C5 no-vague"] = 2 if v == 0 else (1 if v == 1 else 0)
    wc = len(t.split())
    s["C6 breath"] = 2 if (wc <= 20 and len(t) <= 95) else (1 if len(t) <= 95 else 0)
    return s


def main(argv):
    if len(argv) > 2 and argv[1] == "--file":
        titles = [l.strip() for l in open(argv[2], encoding="utf-8") if l.strip()]
    elif len(argv) > 1:
        titles = argv[1:]
    else:
        titles = [l.strip() for l in sys.stdin if l.strip()]
    rows = []
    for t in titles:
        s = score(t)
        rows.append((sum(s.values()), t, s))
    for tot, t, s in sorted(rows, reverse=True):
        print("%2d/12  %s  %s" % (tot, " ".join("%s=%d" % (k, v) for k, v in s.items()), t))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
