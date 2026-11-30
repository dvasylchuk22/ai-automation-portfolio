"""Kitchen Lab UA — AI-фото страв «як з аерогриля» через Cloudflare Workers AI (безкоштовна квота).

Працює в GitHub Actions (секрети CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN).
Режим береться з першого слова run.txt (або з аргументу): ref | test | gen.
  ref  — 3 варіанти порожнього якоря -> photos/ref/ref_1..3.jpg (найкращий копіюємо в reference.jpg)
  test — перші 3 страви з items.json -> photos/test/
  gen  — спершу slug з redo.txt, потім усі, яких ще немає -> photos/<slug>.jpg
Якщо reference.jpg немає — автоматично ref.
Модель: @cf/black-forest-labs/flux-2-klein-4b (Apache 2.0).
"""
import base64, io, json, os, sys, time
from pathlib import Path

import numpy as np
import requests
from PIL import Image

HERE = Path(__file__).parent
PHOTOS, LOGS = HERE / "photos", HERE / "logs"
MODEL = "@cf/black-forest-labs/flux-2-klein-4b"
W, H = 896, 1120             # 4:5 під Instagram
FINAL = (1080, 1350)
COPY_THRESHOLD = 0.13
MAX_TRIES = 3

STYLE = ("Photorealistic food photography, full-frame camera, 4:5 vertical frame, warm evening home-kitchen light, "
         "shallow depth of field, appetizing golden crispy texture, a little steam. "
         "No text, no logos, no brand names, no hands, no people, no watermark.")
REF_NOTE = ("Image 0 is a style reference only: match its camera angle, distance and framing, countertop, light, "
            "colours and the plain matte black air fryer basket. Do NOT copy anything else from image 0.")
REF_PROMPT = ("An EMPTY plain matte black air fryer basket with a perforated bottom, pulled out and standing on a light "
              "wooden kitchen countertop, 45-degree angle, cosy home kitchen softly blurred behind, warm evening light. "
              "The basket is completely empty and clean. No brand, no logo, no buttons, no text. " + STYLE)
FORBID = "Nothing else in the basket except what is described. No herbs, no sauces, no garnish unless described."


class Quota(Exception):
    pass


def secrets():
    acc, tok = os.environ.get("CLOUDFLARE_ACCOUNT_ID", ""), os.environ.get("CLOUDFLARE_API_TOKEN", "")
    print(f"secrets: CLOUDFLARE_ACCOUNT_ID={bool(acc)}, CLOUDFLARE_API_TOKEN={bool(tok)}")
    if not (acc and tok):
        sys.exit("Немає секретів CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN")
    return acc, tok


def run(acc, tok, prompt, seed, ref_bytes=None):
    url = f"https://api.cloudflare.com/client/v4/accounts/{acc}/ai/run/{MODEL}"
    files = {"prompt": (None, prompt), "width": (None, str(W)), "height": (None, str(H)), "seed": (None, str(seed))}
    if ref_bytes:
        files["input_image_0"] = ("reference.jpg", ref_bytes, "image/jpeg")
    r = requests.post(url, headers={"Authorization": f"Bearer {tok}"}, files=files, timeout=180)
    ctype = r.headers.get("content-type", "")
    txt = "" if ctype.startswith("image/") else r.text[:500]
    low = txt.lower()
    if r.status_code == 429 or ("neuron" in low and ("allocation" in low or "exceeded" in low)):
        raise Quota(txt)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}: {txt}")
    if ctype.startswith("image/"):
        return r.content
    img = (r.json().get("result") or {}).get("image")
    if not img:
        raise RuntimeError(f"Немає зображення у відповіді: {txt[:300]}")
    return base64.b64decode(img)


def distance(a, b):
    f = lambda x: np.asarray(Image.open(io.BytesIO(x)).convert("L").resize((32, 40)), dtype=np.float32) / 255
    return float(np.abs(f(a) - f(b)).mean())


def save(img_bytes, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.open(io.BytesIO(img_bytes)).convert("RGB").resize(FINAL, Image.LANCZOS).save(
        path, "JPEG", quality=88, optimize=True, progressive=True)


def seed_for(attempt):
    return 4242 + int(time.time() // 600) * 101 + attempt * 7919


def read_lines(name):
    p = HERE / name
    return [l.strip() for l in p.read_text(encoding="utf-8").splitlines() if l.strip()] if p.exists() else []


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else (read_lines("run.txt") or ["gen"])[0].split()[0].lower()
    if mode not in ("ref", "test", "gen"):
        mode = "gen"
    if mode != "ref" and not (HERE / "reference.jpg").exists():
        print("reference.jpg немає — роблю ref"); mode = "ref"
    acc, tok = secrets()
    log = {"mode": mode, "done": [], "rejected": [], "failed": [], "errors": [], "quota": False}
    try:
        if mode == "ref":
            for i in range(1, 4):
                save(run(acc, tok, REF_PROMPT, seed_for(i)), PHOTOS / "ref" / f"ref_{i}.jpg")
                log["done"].append(f"ref_{i}"); print(f"ref_{i} OK")
        else:
            ref = (HERE / "reference.jpg").read_bytes()
            items = {it["slug"]: it for it in json.loads((HERE / "items.json").read_text(encoding="utf-8"))}
            redo = [s for s in read_lines("redo.txt") if s in items]
            if mode == "test":
                queue, outdir = list(items)[:3], PHOTOS / "test"
            else:
                outdir = PHOTOS
                queue = redo + [s for s in items if s not in redo and not (outdir / f"{s}.jpg").exists()]
            for slug in queue:
                it = items[slug]
                prompt = (f"A plain matte black air fryer basket on a wooden countertop, filled with: {it['look']}. "
                          f"{FORBID} {REF_NOTE} {STYLE}")
                ok = False
                for attempt in range(MAX_TRIES):
                    try:
                        b = run(acc, tok, prompt, seed_for(attempt), ref)
                    except Quota:
                        raise
                    except Exception as e:
                        log["errors"].append({"slug": slug, "error": str(e)[:300]}); continue
                    d = distance(b, ref)
                    if d < COPY_THRESHOLD:
                        log["rejected"].append({"slug": slug, "reason": f"копія якоря ({d:.3f})"}); continue
                    save(b, outdir / f"{slug}.jpg"); ok = True
                    log["done"].append(slug); print(f"{slug} OK (dist {d:.3f})")
                    break
                if not ok:
                    log["failed"].append(slug)
                elif slug in redo and mode == "gen":
                    redo.remove(slug)
                    (HERE / "redo.txt").write_text("\n".join(redo) + ("\n" if redo else ""), encoding="utf-8")
    except Quota:
        log["quota"] = True
        print("Квота Cloudflare закінчилась — зроблене збережено, решта наступного запуску (~24 год).")
    LOGS.mkdir(exist_ok=True)
    (LOGS / "last-run.json").write_text(json.dumps(log, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: (len(v) if isinstance(v, list) else v) for k, v in log.items()}, ensure_ascii=False))


if __name__ == "__main__":
    main()
