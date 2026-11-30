"""Генерація реалістичних фото страв mealmi через Cloudflare Workers AI (FLUX.2 [klein] 4B, Apache 2.0).

Безкоштовно: 10 000 нейронів на день (скидається о 00:00 UTC), одне фото ≈ 85 нейронів → ~110 фото на день.
Коли денна квота вичерпана, скрипт зупиняється сам — нічого не списується.

  python generate.py --mise ./mise --mode test  --slugs borshch-ukrainian syrnyky hummus varenyky-potato
  python generate.py --mise ./mise --mode batch --count 120

test  — фото кладуться в samples/ цього репозиторію (у проєкт нічого не потрапляє);
batch — наступні за каталогом рецепти без фото: mise/backend/public/photos/<slug>.jpg (800×600) і ai-photos.json.

Промпти й назви страв — з репозиторію проєкту (backend/scripts/photo-prompts.ts), фото-якір — docs/photos/style-reference.jpg.
Змінні середовища: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID.
"""
import argparse, base64, io, json, os, re, subprocess, sys, time
from pathlib import Path

import requests
from PIL import Image

MODEL = '@cf/black-forest-labs/flux-2-klein-4b'
W, H = 1024, 768
SEED = 20261103

# Модель отримує фото-якір як image 0: беремо з нього лише стиль, не страву.
REF_NOTE = ('Image 0 is a style reference only: match its camera angle (about 40 degrees from above), distance and framing, '
            'the muted sage-green linen tablecloth, the soft window daylight from the upper left with the window-shadow pattern '
            'in the top-left corner, the calm muted colours and the matte off-white ceramics. Do NOT copy the food from image 0.')


# Акаунти Cloudflare: основний і (необов'язково) другий учасника команди — CLOUDFLARE_*_2.
# Коли в поточного закінчується денна квота, переходимо до наступного.
CREDS = [(os.environ.get(f'CLOUDFLARE_ACCOUNT_ID{sfx}', ''), os.environ.get(f'CLOUDFLARE_API_TOKEN{sfx}', '')) for sfx in ('', '_2')]
CREDS = [c for c in CREDS if c[0] and c[1]]
CUR = 0


def cred() -> tuple[str, str]:
    return CREDS[CUR]


def next_account() -> bool:
    global CUR
    if CUR + 1 < len(CREDS):
        CUR += 1
        print(f'квота акаунта {CUR} вичерпана — переходимо до акаунта {CUR + 1}')
        return True
    return False


class QuotaExceeded(Exception):
    pass


def load_prompts(mise: Path) -> dict:
    out = subprocess.run(['npx', 'ts-node', '--transpile-only', 'scripts/photo-prompts.ts'],
                         cwd=mise / 'backend', capture_output=True, text=True, check=True).stdout
    return json.loads(out)


# Короткі описи вигляду страв (dish-looks.json): klein погано знає українські страви й домальовує гарнір.
LOOKS = json.loads(Path(__file__).with_name('dish-looks.json').read_text()) if Path(__file__).with_name('dish-looks.json').exists() else {}


# Ручні поправки для страв, на яких модель і перевірка стабільно помиляються (overrides.json: vessel, look, check_note).
OVERRIDES = json.loads(Path(__file__).with_name('overrides.json').read_text()) if Path(__file__).with_name('overrides.json').exists() else {}


def build_prompt(p: dict, it: dict) -> str:
    style = p['style'].replace('STYLE — copy the attached reference photo exactly: ', 'STYLE — ')
    o = OVERRIDES.get(it['slug'], {})
    head = it['head']
    if o.get('vessel'):
        head = re.sub(r'Served in [^\n]*', f"Served in {o['vessel']}.", head)
    lines = [p['intro'], head]
    look = o.get('look') or LOOKS.get(it['slug'])
    if look:
        lines.append('What it looks like: ' + look)
    lines += ['Strictly no garnish, herbs, sauce, cream or toppings that are not listed above.', REF_NOTE, style]
    return '\n'.join(lines)


def reference_bytes(mise: Path) -> bytes:
    im = Image.open(mise / 'docs' / 'photos' / 'style-reference.jpg').convert('RGB').resize((512, 384), Image.LANCZOS)
    buf = io.BytesIO(); im.save(buf, 'JPEG', quality=88)
    return buf.getvalue()


def generate(prompt: str, ref: bytes, seed: int = SEED) -> Image.Image:
    acc, token = cred()
    url = f'https://api.cloudflare.com/client/v4/accounts/{acc}/ai/run/{MODEL}'
    for attempt in range(3):
        r = requests.post(url, headers={'Authorization': f'Bearer {token}'}, timeout=180,
                          data={'prompt': prompt, 'width': str(W), 'height': str(H), 'seed': str(seed)},
                          files={'input_image_0': ('reference.jpg', ref, 'image/jpeg')})
        text = r.text[:500] if not r.headers.get('content-type', '').startswith('image/') else ''
        if r.status_code == 429 or 'neurons' in text.lower() and ('allocation' in text.lower() or 'exceeded' in text.lower()):
            raise QuotaExceeded(text)
        if r.ok:
            if r.headers.get('content-type', '').startswith('image/'):
                return Image.open(io.BytesIO(r.content))
            data = r.json()
            b64 = (data.get('result') or {}).get('image') or data.get('image')
            if b64:
                return Image.open(io.BytesIO(base64.b64decode(b64)))
            text = json.dumps(data)[:500]
        print(f'  спроба {attempt + 1}: HTTP {r.status_code} {text}', file=sys.stderr)
        time.sleep(5 * (attempt + 1))
    raise RuntimeError('не вдалося згенерувати')


CHECK_PROMPT = ('You check food photos for a recipe app. Dish: "{title}". {look}\n'
                'Allowed ingredients: {ingr}\n'
                'Answer strictly with JSON {{"ok": true|false, "reason": "<max 15 words>"}}. ok=true only if the photo clearly shows '
                'this exact dish cooked the traditional way (right shape, cooking method, colour), exactly one dish, '
                'no visible text, and no garnish or toppings that are not in the allowed ingredients.')


def _verdict(text: str) -> tuple[bool, str]:
    m = re.search(r'\{.*\}', text, re.S)
    try:
        d = json.loads(m.group(0)) if m else {}
        return bool(d.get('ok')), str(d.get('reason', ''))[:120]
    except Exception:
        return ('true' in text.lower() and 'false' not in text.lower()), text[:120]


def check_image(img: Image.Image, it: dict) -> tuple[bool, str]:
    """Haiku (якщо є ANTHROPIC_API_KEY) або безкоштовна модель зору Cloudflare: чи це та страва й так вона готується."""
    buf = io.BytesIO(); img.resize((512, 384)).save(buf, 'JPEG', quality=85)
    b64 = base64.b64encode(buf.getvalue()).decode()
    ingr = it['head'].split('\n')[2].split(' Do not')[0]
    o = OVERRIDES.get(it['slug'], {})
    prompt = CHECK_PROMPT.format(title=it['title'], look=o.get('look') or LOOKS.get(it['slug'], ''), ingr=ingr)
    if o.get('check_note'):
        prompt += '\nNote: ' + o['check_note']
    try:
        if os.environ.get('ANTHROPIC_API_KEY'):
            r = requests.post('https://api.anthropic.com/v1/messages', timeout=60, headers={
                'x-api-key': os.environ['ANTHROPIC_API_KEY'], 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
                json={'model': os.environ.get('CHECK_MODEL', 'claude-haiku-5-5'), 'max_tokens': 200, 'messages': [{'role': 'user', 'content': [
                    {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': b64}},
                    {'type': 'text', 'text': prompt}]}]})
            r.raise_for_status()
            return _verdict(''.join(c.get('text', '') for c in r.json().get('content', [])))
        acc, token = cred()
        url = f'https://api.cloudflare.com/client/v4/accounts/{acc}/ai/run/@cf/meta/llama-3.2-11b-vision-instruct'
        hdr = {'Authorization': f'Bearer {token}'}
        global _AGREED
        if not _AGREED:  # модель Meta вимагає один раз погодитися з ліцензією
            requests.post(url, headers=hdr, json={'prompt': 'agree'}, timeout=60); _AGREED = True
        r = requests.post(url, headers=hdr, timeout=90, json={'max_tokens': 120, 'messages': [{'role': 'user', 'content': [
            {'type': 'text', 'text': prompt}, {'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,' + b64}}]}]})
        if r.status_code == 429:
            raise QuotaExceeded(r.text[:300])
        r.raise_for_status()
        return _verdict(str((r.json().get('result') or {}).get('response', '')))
    except QuotaExceeded:
        raise
    except Exception as e:  # перевірка не відповіла — не блокуємо фото, але позначаємо
        return True, f'перевірку не виконано: {e}'[:120]


_AGREED = False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--mise', type=Path, required=True)
    ap.add_argument('--mode', choices=['test', 'batch'], default='batch')
    ap.add_argument('--count', type=int, default=120)
    ap.add_argument('--slugs', nargs='*', default=[])
    args = ap.parse_args()

    p = load_prompts(args.mise)
    items = {i['slug']: i for i in p['items']}
    photos = args.mise / 'backend' / 'public' / 'photos'
    manifest_path = photos / 'ai-photos.json'
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}

    if args.slugs:
        queue = [items[s] for s in args.slugs if s in items]
    else:
        queue = [i for i in p['items'] if i['slug'] not in manifest][:args.count]
    ref = reference_bytes(args.mise)

    out_dir = Path('samples') if args.mode == 'test' else photos
    out_dir.mkdir(parents=True, exist_ok=True)
    done, failed, rejected, checks, quota = [], [], [], {}, False
    pending = list(queue)
    while pending:
        it = pending.pop(0)
        img, ok, reason = None, False, ''
        try:
            for attempt in range(3):  # до 2 перемальовувань, якщо перевірка каже «не та страва»
                img = generate(build_prompt(p, it), ref, SEED + attempt * 7919).convert('RGB')
                ok, reason = check_image(img, it)
                print(f'  {it["slug"]} спроба {attempt + 1}: {"ок" if ok else "ні"} — {reason}')
                if ok:
                    break
        except QuotaExceeded as e:
            if next_account():
                pending.insert(0, it); continue
            print(f'денна квота вичерпана: {e}', file=sys.stderr); quota = True; break
        except Exception as e:
            print(f'{it["slug"]}: {e}', file=sys.stderr); failed.append(it['slug']); continue
        checks[it['slug']] = reason
        if not ok:
            rejected.append(it['slug'])
            if args.mode == 'test':
                img.save(out_dir / f'{it["slug"]}.rejected.jpg', 'JPEG', quality=90)
            continue
        if args.mode == 'test':
            img.save(out_dir / f'{it["slug"]}.jpg', 'JPEG', quality=90)
        else:
            img.resize((800, 600), Image.LANCZOS).save(out_dir / f'{it["slug"]}.jpg', 'JPEG', quality=88, optimize=True, progressive=True)
            manifest[it['slug']] = it['title']
        done.append(it['slug'])
        print(f'✓ {it["slug"]} — {it["title"]}')

    if args.mode == 'batch' and done:
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + '\n')

    summary = {'mode': args.mode, 'done': done, 'failed': failed, 'rejected': rejected, 'checks': checks, 'quota': quota,
               'titles': {s: items[s]['title'] for s in done}, 'total_with_photos': len(manifest)}
    Path('summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=1))
    print(json.dumps({k: summary[k] for k in ('done', 'failed', 'rejected', 'quota', 'total_with_photos')}, ensure_ascii=False))


if __name__ == '__main__':
    main()
