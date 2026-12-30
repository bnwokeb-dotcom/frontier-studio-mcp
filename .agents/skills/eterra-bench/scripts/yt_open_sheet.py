# yt_open_sheet.py — first 0:00-2:40 of the top 3 hits, 1 frame / 10s from the YouTube storyboard
import re, urllib.request, io, sys, os, tempfile
from PIL import Image, ImageDraw
sys.stdout.reconfigure(encoding="utf-8")
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36"}
OUT = os.path.join(tempfile.gettempdir(), "yt_thumbs")
VIDS = {"uUbeeBsNEjI": "28M_Alien", "IfYeyO9KU5I": "23M_Island", "_E2T66f2NFg": "20M_Lake"}

def get(url, binary=False):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read() if binary else r.read().decode("utf-8", "replace")

for vid, name in VIDS.items():
    html = get("https://www.youtube.com/watch?v=" + vid)
    spec = re.search(r'"playerStoryboardSpecRenderer":\{"spec":"(.*?)"', html).group(1).replace("\\/", "/")
    base, *levels = spec.split("|")
    sqp = base.split("?sqp=")[1]
    lv = levels[3].split("#")
    w, h, count, cols, rows, interval = int(lv[0]), int(lv[1]), int(lv[2]), int(lv[3]), int(lv[4]), int(lv[5])
    sigh = lv[7]
    per = cols * rows
    frames = []
    for n in range(0, 17):                        # 0..160 s
        sheet_no = n // per
        idx = n % per
        url = "https://i.ytimg.com/sb/%s/storyboard3_L3/M%d.jpg?sigh=%s&sqp=%s" % (vid, sheet_no, sigh, sqp)
        fn = os.path.join(OUT, "%s_sb%d.jpg" % (vid, sheet_no))
        if not os.path.exists(fn) or os.path.getsize(fn) < 1000:
            io.open(fn, "wb").write(get(url, binary=True))
        im = Image.open(fn).convert("RGB")
        ca, cb = idx % cols, idx // cols
        frames.append((n * interval // 1000, im.crop((ca * w, cb * h, (ca + 1) * w, (cb + 1) * h))))
    c = 6
    r = (len(frames) + c - 1) // c
    sheet = Image.new("RGB", (w * c + 6, (h + 16) * r + 4), (15, 15, 15))
    d = ImageDraw.Draw(sheet)
    for i, (t, tile) in enumerate(frames):
        x = (i % c) * w + 3
        y = (i // c) * (h + 16) + 2
        sheet.paste(tile, (x, y))
        d.text((x + 3, y + h + 2), "%d:%02d" % (t // 60, t % 60), fill=(240, 240, 240))
    outp = os.path.join(OUT, "_open_%s.jpg" % name)
    sheet.save(outp, quality=90)
    print(" ->", outp, sheet.size)
