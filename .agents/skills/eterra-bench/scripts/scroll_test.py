# scroll_test.py — bench-fitted scroll test: carry the same native ingredients
# the 10 real hits carry.  Derived from 11 rows (n is small): heuristic, not a law.
import io, re, sys
sys.stdout.reconfigure(encoding="utf-8")

CREATURE = ["woman", "women", "girl", "queen", "alien", "creature", "serpent", "bride", "wife",
            "medusa", "humanoid", "amphibian", "reptilian", "crocodile", "seal", "giantess"]
DESIRE = ["beautiful", "lonely", "drunk", "loser", "muscular", "captive", "pretty", "sweet", "little"]
ERRAND = ["went", "found", "finds", "lost", "falls", "captures", "saves", "saved", "stole", "split",
          "cut", "heard", "paid", "opened", "put", "hid", "took", "came", "left", "gives", "gave",
          "sent", "crawled", "dug", "fished", "walks", "stepped", "built", "bought", "painted", "carved"]
CLAIM = ["wouldn't", "won't", "she asked", "was waiting", "chooses", "begged", "let him",
         "let them", "hunts her", "hypnotized", "asked me", "for me", "for her", "for him"]
KEYS = ["creature", "desire", "errand", "claim", "turn"]


def feats(t):
    low = t.lower()
    return {
        "creature": any(w in low for w in CREATURE),
        "desire": any(w in low for w in DESIRE),
        "errand": any(w in low for w in ERRAND),
        "claim": any(w in low for w in CLAIM),
        "turn": (" but " in low) or ("—" in t) or (" - " in t) or ("…" in t) or ("..." in t),
    }


def rank(t):
    return sum(feats(t).values())


def code(t):
    f = feats(t)
    return "".join(k[0].upper() if f[k] else "." for k in KEYS)


if __name__ == "__main__":
    bench = [
        ("28M", "An Alien Asked Me to SAVE His Offspring… While His Giants Destroyed Our World"),
        ("23M", "Beautiful Woman Falls on a Lost Island and a Reptilian Humanoid Hunts Her Down"),
        ("20M", "A Man Went Fishing in a Forbidden Lake and Caught a Beautiful Amphibian Woman but She Wouldn't Leave"),
        ("8.9M", "The Tomb Raider Awakened Something That Should Have Never Been Awakened"),
        ("6.2M", "Reptilian Queen Captures a Muscular Man but Her Giant Serpent Chooses Him"),
        ("5.6M", "A Lonely Crocodile Woman Saves a Hunted Man—and She Won't Let Them Take Him"),
        ("4.8M", "A Drunk Man Lost in the Desert Finds an Oasis... but She Was Waiting | JINN Ep. 2"),
        ("3M-M", "They Sent Me to Kill Medusa But Her Beauty Hypnotized Me"),
        ("3M-J", "A Loser Took the Risk to Rescue a Beautiful Captive but Awakened Something in the Desert / JINN Ep.3"),
        ("2.3M", "The Sea left him to die on an island… but the island's creature saved him."),
        ("FLOP", "2 Friends Were Surprised by Creatures from Another Planet… But Nothing Is as It Seems"),
    ]
    print("=== bench: 5 native ingredients (C creature · D desire · E errand · C claim · T turn) ===")
    for v, t in bench:
        print("%2d/5 %-5s %s  %s" % (rank(t), v, code(t), t))
