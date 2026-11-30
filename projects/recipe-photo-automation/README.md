# Recipe photo automation (mealmi)

## Problem

The mealmi recipe catalog (~500 dishes, mostly Ukrainian home cooking) had icons where photos should be. The team needed ~500 realistic, visually consistent dish photos, and the budget was $0. The photos also could not show anything outside the recipe, so a picture would never suggest a wrong ingredient or allergen.

## How it works

1. **Dish list.** A script in the app repo (`backend/scripts/photo-prompts.ts`) prints JSON for every catalog recipe: `slug`, `title` and a `head` block. The `head` holds the dish name, the serving vessel and the list of required ingredients. That script reads the app's catalog, so it is not included here. `data/photo-prompts.example.json` shows the output format.
2. **Visual descriptions.** Claude Haiku wrote a short English description of how each finished dish looks (`dish-looks.json`). FLUX does not know many Ukrainian dishes and misdraws them without one. Hard cases get manual fixes in `overrides.json`: a different `vessel`, a replacement `look`, or a `check_note` for the reviewer.
3. **Prompt assembly** (`build_prompt`): intro → dish head → "What it looks like" → no-garnish rule → `REF_NOTE` → shared style block.
4. **Generation.** Each prompt goes to Cloudflare Workers AI, model `@cf/black-forest-labs/flux-2-klein-4b`, at 1024×768. The style-anchor photo is attached as `input_image_0`, so every image gets the same angle, tablecloth, light and ceramics.
5. **Automatic check.** A vision model looks at each image and answers `{"ok": true|false, "reason": "…"}`. If `ok` is false, the image is regenerated with a different seed, up to 3 attempts in total. Images that still fail are left out of the batch, and the dish stays in the queue for the next run.
6. **Free quota handling.** The script stops cleanly when Cloudflare reports the daily neuron quota is used up (HTTP 429). If a teammate's second account is configured, it switches to that account and retries the same dish.
7. **Delivery.** Accepted images are resized to 800×600 JPEG and saved as `backend/public/photos/<slug>.jpg`. The script also updates the `ai-photos.json` manifest (`{slug: title}`), which is the record of what is done. GitHub Actions commits only these files to the `photos/cloudflare` branch of the app repo and opens or updates a single PR. `pr_body.py` writes the PR description: a table of dish, file and preview. The generator code never goes into the app repo.
8. **Human review.** The team reviewed thumbnail contact sheets and an HTML gallery. Bad photos went back into the queue.

## Stack

- **Image model:** FLUX.2 [klein] 4B (Apache 2.0, commercial use allowed, no watermark) on **Cloudflare Workers AI**, free tier of 10,000 neurons per day per account
- **Checker:** Claude Haiku via the Anthropic Messages API if `ANTHROPIC_API_KEY` is set (paid, optional). Otherwise `@cf/meta/llama-3.2-11b-vision-instruct` on Cloudflare, which is free and uses the same neuron quota
- **Descriptions:** Claude Haiku, run as a sub-agent in batches of ~50 dishes
- **Runtime:** Python 3.12 (`requests`, `Pillow`), GitHub Actions (schedule, push-triggered test mode, manual dispatch), `gh` CLI for the PR
- **Earlier phases, replaced by this pipeline:** a 6-photo pilot in Canva (stopped by credit limits), then generation in Gemini / Google AI Studio driven from a browser

## Prompts

These are copied word for word from the project chats.

**Intro**
```
Generate exactly ONE photograph: a single image of a single dish, not a collage, grid or set of images.
```

**Dish head**, one per recipe, produced by `photo-prompts.ts`. Example:
```
Dish: «Хумус» (hummus), Middle Eastern home cooking, one serving, ready to eat.
Served in a small matte off-white ceramic bowl.
The dish is made only from: chickpeas (canned), tahini, lemon, garlic. Do not add any other food, garnish, herbs, seeds, nuts, sauce, sour cream or side dish.
```

**Look and no-garnish lines**, added by `generate.py`
```
What it looks like: <entry from dish-looks.json or overrides.json>
Strictly no garnish, herbs, sauce, cream or toppings that are not listed above.
```

**Reference note** (`REF_NOTE`)
```
Image 0 is a style reference only: match its camera angle (about 40 degrees from above), distance and framing, the muted sage-green linen tablecloth, the soft window daylight from the upper left with the window-shadow pattern in the top-left corner, the calm muted colours and the matte off-white ceramics. Do NOT copy the food from image 0.
```

**Style block.** `generate.py` removes the "copy the attached reference photo exactly:" lead-in before sending.
```
STYLE — copy the attached reference photo exactly: same camera angle (about 40 degrees from above), same distance and framing, the dish in the centre taking about one third of the frame width, the same muted sage-green linen tablecloth filling the whole frame, the same soft daylight from the upper left with the same soft window-shadow pattern in the top-left corner, the same calm muted colours and matte ceramics. NO napkin, towel or any other textile except the tablecloth. No text, captions, labels, numbers or file names anywhere in the image. No cutlery, no other dishes, no raw ingredients around, no people, no hands, no text, no logo. The food looks freshly cooked and appetizing, with rich natural colour and visible texture. Realistic editorial home-cooking photo. High resolution, sharp focus, fine natural texture. Landscape 4:3.
```

**Checker prompt** (`CHECK_PROMPT`). If the dish has a `check_note` in `overrides.json`, it is appended as `Note: …`.
```
You check food photos for a recipe app. Dish: "{title}". {look}
Allowed ingredients: {ingr}
Answer strictly with JSON {"ok": true|false, "reason": "<max 15 words>"}. ok=true only if the photo clearly shows this exact dish cooked the traditional way (right shape, cooking method, colour), exactly one dish, no visible text, and no garnish or toppings that are not in the allowed ingredients.
```
This sentence was added later to fight copies of the anchor:
```
If the photo shows a red beetroot soup (borscht) but the dish is not borscht, ok=false. If the dish is a salad, stew, main course or dessert and the photo shows a soup, ok=false.
```

**Empty-anchor prompt**, from the later `ref` mode. It removes the borscht from the anchor photo so the model has no food to copy.
```
Edit image 0: remove all the soup and food. Show the exact same scene with the same white ceramic bowl standing empty and clean, the same sage-green linen tablecloth, the same window light and shadows, same camera angle and framing. Nothing else changes. Photorealistic. Landscape 4:3.
```

**Rules given to the Haiku description writer**, an excerpt from the sub-agent prompt:
```
Each description, max 30 words, describes only what the finished dish LOOKS like on the plate: shape, size, colour, texture, how pieces are arranged, liquid/thick.
1. Mention ONLY ingredients from that dish's ingredients list (flour/dough/water/oil/salt/spices may be implied for dough, frying, crust). Never mention sour cream, herbs, seeds, nuts or garnish unless they are in the list.
2. If a garnish is not in the list, end with "no topping".
3. Be accurate to how the dish is traditionally served (e.g. holubtsi = cabbage rolls; deruny = thin crispy potato pancakes; kutia = wheat porridge; nalysnyky = rolled thin crepes).
```

## Quality checks

- **Before generation:** each prompt lists the exact ingredients, carries a visual description and forbids extra garnish. FLUX liked to add dill, nuts and cheese on top.
- **During generation** (in this code): the vision checker reviews every image, with up to 3 attempts per dish at seeds `SEED + attempt * 7919`. Rejected images are never saved into the app. In test mode they are kept as `<slug>.rejected.jpg`. If the checker itself errors (anything except quota), the image is accepted and marked `перевірку не виконано` ("check not performed").
- **Later additions in the private generator.** These are described in the chats, but their full code is not there (see "What is missing"):
  - a copy guard: a numpy pixel distance to the borscht anchor, rejected if `< 0.13`. It was added after the model returned borscht for 9 other red dishes
  - an empty-bowl anchor made in `ref` mode
  - `@cf/meta/llama-4-scout-17b-16e-instruct` as the free checker, with fallback to Llama 3.2 Vision
  - a seed that changes every 10 minutes, so a rejected dish does not get the same bad image on the next run
  - a `redo.txt` queue for regenerating photos that were already accepted
- **After generation:** three independent AI reviewers (Haiku and two Sonnet agents with different focus) checked all 494 photos against their recipes. A photo marked by at least two of them went back for regeneration, which came to 33 photos. `data/photo-review.example.json` shows the reviewer output format. The team then reviewed the photos by eye using contact sheets and an HTML gallery.

## Results

- **500 / 500** catalog dishes got a photo: 800×600 JPEG in `backend/public/photos/` of the app. The app shows them on recipe tiles in place of the old icons.
- Delivered in batches through PRs #31, #37, #45, #58, #61, #64 and #76 in the app repo. The 33 flagged photos were regenerated after the 3-reviewer audit (PR #72).
- A cache bug showed up along the way: photos were served `immutable` for 30 days under the same filename, so phones kept the old images. It was fixed in PR #74 with a 1-day cache and a `?v=` version parameter.
- Generation cost **$0**, all on the free Cloudflare quota. In the end it used three accounts belonging to real team members, with automatic switching between them.

## How to run

Requirements: Python 3.12, `pip install requests pillow`, Node (for the app's `photo-prompts.ts`), a Cloudflare account with a Workers AI API token, and a local copy of the app repo containing `backend/scripts/photo-prompts.ts` and `docs/photos/style-reference.jpg`.

```bash
cp .env.example .env        # fill CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (others optional)
set -a; . ./.env; set +a

# test: images go to ./samples, the app repo is not touched
python generate.py --mise ./mise --mode test --slugs $(cat test-slugs.txt)

# batch: next N recipes without a photo -> mise/backend/public/photos/<slug>.jpg + ai-photos.json
python generate.py --mise ./mise --mode batch --count 120
```

`dish-looks.json` and `overrides.json` must sit next to `generate.py`. The copies here contain 5 and 2 example entries; the real `dish-looks.json` has all 500.

In CI, the generator lives in its own repo with this workflow at `.github/workflows/photos.yml` (here it is stored as `workflow/photos.yml`; move it there in a standalone repo). It runs on a schedule, on pushes that change the code or the test list, and on manual dispatch. It needs these repo secrets: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, optionally `CLOUDFLARE_ACCOUNT_ID_2` / `CLOUDFLARE_API_TOKEN_2` and `ANTHROPIC_API_KEY`, and `MISE_REPO_TOKEN` (write access to the app repo). Set `MISE_REPO` in the workflow to your `<OWNER>/<APP_REPO>`. GitHub only runs workflows from the root `.github/workflows/` of a repository, so inside this portfolio folder the file is for reference only.

## My role

**Dmytro Vasylchuk (me):**
- started the project and set the constraints: completely free, only legitimate use of free tiers, and a separate generator repo, with nothing but photos going into the app repo
- chose Cloudflare Workers AI after comparing it with GPT Image, Gemini and Kaggle
- provided the borscht style-anchor photo
- set up the Cloudflare token and the GitHub secrets, and connected teammates' accounts
- asked for the cooking-method check after test batches came out inconsistent (different-looking syrnyky)
- ordered the independent 3-reviewer audit and reviewed the photos myself

The code was written with Claude (Anthropic) working as a coding agent under my direction: Opus orchestrated, Sonnet and Haiku sub-agents handled code edits, dish descriptions and photo reviews.

**Matvii Onyshchenko** owns the app repository and reviewed and merged the photo PRs and the cache fix. The photo plan in the app docs and `photo-prompts.ts` already existed in the app repo before this pipeline. The chats do not say who wrote them.

## What is missing

- **The final `generate.py` (~350 lines) is not in the chats in full.** It lives in a private generator repo, and several later edits were made by a sub-agent whose resulting code was never printed. The `generate.py` here is the first complete version from the chat, with the four later patches that appear in the chat word for word, applied in order:
  1. dish descriptions
  2. vision checker with retries
  3. second account with switching
  4. per-dish overrides

  These are missing from the code: the copy guard, `ref` mode and the empty anchor, the Llama 4 Scout checker, the time-based seed, `redo.txt`, the third account, and `logs/last-run.json`.
- **`workflow/photos.yml`** is the first version from the chat, with the chat's later edits applied: the checker key, the second account, and a samples fix. The final private workflow also had a schedule every 3 hours (`17 */3 * * *`), `run-batch.txt` / `run-ref.txt` triggers, samples uploaded as an artifact, PRs opened through `gh api` REST instead of `gh pr create/edit`, and a summary step that ran after the PR.
- **`backend/scripts/photo-prompts.ts`** is not included: it is app code that reads the recipe catalog. Its output format is in `data/photo-prompts.example.json`.
- **`style-reference.jpg`** (the borscht anchor) and the generated photos are not included. They are not in the chats, and the repositories that hold them were not accessible when this folder was put together. To add examples, copy 2–4 files from `backend/public/photos/` into `examples/`.
- The browser automation script from the Gemini / AI Studio phase and the HTML review gallery appear only partially in the chats, so they are not included.
