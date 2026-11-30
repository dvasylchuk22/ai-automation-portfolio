"""Опис PR з фото для репозиторію проєкту: таблиця «Страва | Файл | Фото» для всіх фото гілки."""
import json, sys
from pathlib import Path

mise, branch, repo = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
summary = json.loads(Path('summary.json').read_text())
manifest = json.loads((mise / 'backend/public/photos/ai-photos.json').read_text())
added = json.loads(Path('added.json').read_text()) if Path('added.json').exists() else summary['done']
raw = f'https://github.com/{repo}/blob/{branch}/backend/public/photos'
rows = '\n'.join(f'| {manifest[s]} | `{s}.jpg` | <img src="{raw}/{s}.jpg?raw=true" width="200"> |' for s in added if s in manifest)
print(f"""Реалістичні фото страв, згенеровані автоматично (Cloudflare Workers AI, FLUX.2 [klein] 4B — Apache 2.0, безкоштовна денна квота) у стилі фото-якоря `docs/photos/style-reference.jpg`.

Генератор живе в окремому репозиторії; у цей PR потрапляють лише фото `backend/public/photos/<slug>.jpg` (800×600) і список `ai-photos.json`.

Усього фото в каталозі: **{len(manifest)} з 500**. У цьому PR — {len(added)}:

| Страва | Файл | Фото |
|---|---|---|
{rows}

PR оновлюється щодня новими фото, поки його не змерджено. Невдале фото: прибрати його рядок з `ai-photos.json` у цій гілці — наступного запуску воно згенерується знову.
""")
