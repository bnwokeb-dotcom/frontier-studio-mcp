# verify_titles.py — deterministic title gate (evidence: eterra-bench E1-E8)
# usage:
#   python verify_titles.py "A title" "Another title"
#   python verify_titles.py --file titles.txt      (one title per line)
#   python verify_titles.py < titles.txt
# exit 0 = every title passed.  exit 1 = at least one failed.
import sys

BOND = ["but", "won't", "wouldn't", "asked", "begged", "wants", "stay", "leave", "let",
        "never", "knocks", "knock", "chooses", "saved"]
CREATURE = ["bride", "woman", "girl", "queen", "wife", "medusa", "she", "her", "mother"]
HUMAN = ["man", "mason", "boy", "riveter", "miller", "beekeeper", "peat-cutter", "farmer",
         "stone-cutter", "quarryman", "traveller", "he ", "his "]
TABOO = ["well", "chapel", "quarry", "bridge", "bog", "hive", "gate", "sea", "harvest",
         "field", "island", "lake", "desert", "wall", "toll"]
BANNED = ["nothing is as it seems", "2 friends", "creatures from another planet", "the cup"]


def check(t):
    low = t.lower()
    head = low[:60]
    fails = []
    if len(t) > 95:
        fails.append("len>95(%d)" % len(t))
    if not any(h in head for h in HUMAN):
        fails.append("no solo human in first 60")
    if not (any(c in head for c in CREATURE) or any(w in head for w in TABOO)):
        fails.append("no creature/taboo in first 60")
    if not any(b in low for b in BOND):
        fails.append("no claim/bond clause (E3)")
    if not any(c in low for c in CREATURE):
        fails.append("no she-signal (E2)")
    for b in BANNED:
        if b in low:
            fails.append("BANNED: " + b)
    if len(t.split()) <= 3 and t.istitle():
        fails.append("cryptic label")
    return fails


def main(argv):
    titles = []
    if len(argv) > 2 and argv[1] == "--file":
        titles = [l.strip() for l in open(argv[2], encoding="utf-8") if l.strip()]
    elif len(argv) > 1:
        titles = argv[1:]
    else:
        titles = [l.strip() for l in sys.stdin if l.strip()]

    bad = 0
    for t in titles:
        f = check(t)
        print(("PASS " if not f else "FAIL ") + str(len(t)).rjust(3) + "  " + t +
              ("" if not f else "   << " + "; ".join(f)))
        if f:
            bad += 1
    print("TOTAL %d titles, %d fail" % (len(titles), bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
