# yt_pull.py — pull thumbnails + descriptions for the Relatos de Eterya bench
import json, re, urllib.request, io, os, sys, tempfile
sys.stdout.reconfigure(encoding="utf-8")

VIDS = {
    "uUbeeBsNEjI": "28M_Alien_SAVE_His_Offspring",
    "IfYeyO9KU5I": "23M_Beautiful_Woman_Lost_Island",
    "_E2T66f2NFg": "20M_Fishing_Forbidden_Lake_Amphibian",
    "DqaUmewVm0E": "6.2M_Reptilian_Queen_Serpent",
    "66eflGZ_XVI": "5.6M_Crocodile_Woman_Saves",
    "x79oscigIm8": "4.8M_Drunk_Man_Oasis_JINN2",
    "Q_G6B9GUIHw": "3M_Kill_Medusa_Hypnotized",
    "hnauMy2j86Y": "3M_Loser_Rescue_Captive_JINN3",
    "fm-Hjid7kIY": "2.3M_Sea_Left_Him_Island",
    "aqmjTzvhpEA": "129K_FLOP_2_Friends_Creatures",
}
OUT = os.path.join(tempfile.gettempdir(), "yt_thumbs")
os.makedirs(OUT, exist_ok=True)
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9"}

def get(url, binary=False):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read() if binary else r.read().decode("utf-8", "replace")

meta = {}
for vid, label in VIDS.items():
    p = os.path.join(OUT, label + ".jpg")
    if not os.path.exists(p):
        try:
            data = get("https://i.ytimg.com/vi/%s/hq720.jpg" % vid, binary=True)
            io.open(p, "wb").write(data)
        except Exception as e:
            print("thumb fail", vid, e)
    meta[vid] = {"label": label, "thumb": p}

# descriptions + chapters for the top 3 (and flop for contrast)
for vid in ["uUbeeBsNEjI", "IfYeyO9KU5I", "_E2T66f2NFg", "aqmjTzvhpEA"]:
    try:
        html = get("https://www.youtube.com/watch?v=" + vid)
        m = re.search(r'"shortDescription":"(.*?)","isCrawlable"', html, re.S)
        desc = json.loads('"' + m.group(1) + '"') if m else ""
        ch = re.findall(r'"chapterRenderer":\{"title":\{"simpleText":"(.*?)"\},"timeRangeStartMillis":(\d+)', html)
        meta[vid]["desc"] = desc[:2500]
        meta[vid]["chapters"] = [(int(ms) // 1000, t) for t, ms in ch]
    except Exception as e:
        meta[vid]["err"] = str(e)

RAW = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "references", "yt_bench_raw.json")
io.open(RAW, "w", encoding="utf-8").write(
    json.dumps(meta, ensure_ascii=False, indent=1))

for vid in ["uUbeeBsNEjI", "IfYeyO9KU5I", "_E2T66f2NFg", "aqmjTzvhpEA"]:
    m = meta[vid]
    print("=" * 70)
    print(m["label"])
    print("CHAPTERS:", m.get("chapters"))
    print("DESC:", (m.get("desc") or "")[:900].replace("\n", " / "))
print("thumbs:", len([f for f in os.listdir(OUT) if f.endswith(".jpg")]))
