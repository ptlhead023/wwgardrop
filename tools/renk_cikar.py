"""Item renklerini çıkarır. Sitede renk okuma engellenirse (CORS) bunu kullan.

    pip install pillow
    python renk_cikar.py purchasable-items-cache-items-min-v2.json

Çıkan renkler.json dosyasını Admin panelinden "Renk JSON yükle" ile yükle.
Yarıda kalırsa tekrar çalıştır; kaldığı yerden devam eder.
"""
import io, json, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"
OUT = "renkler.json"


def classify(r, g, b):
    mx, mn = max(r, g, b), min(r, g, b)
    d = mx - mn
    v, s = mx / 255, d / mx if mx else 0
    if v < 0.22: return 9
    if s < 0.16: return 10 if v > 0.8 else 11
    if mx == r: h = (g - b) / d
    elif mx == g: h = (b - r) / d + 2
    else: h = (r - g) / d + 4
    h = (h * 60) % 360
    if 10 <= h < 45 and v < 0.65: return 8
    if h < 12 or h >= 345: return 0
    for limit, index in ((40, 1), (68, 2), (160, 3), (195, 4), (250, 5), (290, 6)):
        if h < limit: return index
    return 7


def analyze(row):
    item_id, slug = row[0], row[11]
    url = f"https://cdn.wolvesville.com/avatarItems/{slug}.store.png"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=20) as res:
            img = Image.open(io.BytesIO(res.read())).convert("RGBA").resize((40, 40))
    except Exception:
        return item_id, None
    n = [0] * 12
    for r, g, b, a in img.getdata():
        if a >= 128: n[classify(r, g, b)] += 1
    total = sum(n)
    return item_id, "".join(DIGITS[int(x / total * 35 + 0.5)] for x in n) if total else None


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        rows = json.load(f)["avatarItems"]
    done = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            done = json.load(f)
    todo = [r for r in rows if r[0] not in done]
    with ThreadPoolExecutor(8) as pool:
        for i, (item_id, code) in enumerate(pool.map(analyze, todo), 1):
            if code: done[item_id] = code
            if i % 500 == 0 or i == len(todo):
                with open(OUT, "w", encoding="utf-8") as f:
                    json.dump(done, f, separators=(",", ":"))
                print(f"{i}/{len(todo)}  (toplam {len(done)})")
    print("Bitti:", OUT)


if __name__ == "__main__":
    main()
