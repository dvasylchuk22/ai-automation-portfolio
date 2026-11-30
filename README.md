# AI automation portfolio — Dmytro Vasylchuk

Things I built to take routine work off people: Telegram bots, LLM pipelines, Apps Script automations and an executive-assistant system. Most of it runs on free tiers (Cloudflare Workers, Gemini, GitHub Actions). I build with Claude Code and review what it produces.

Contact: Telegram [@dvasylchuk](https://t.me/dvasylchuk)

| Project | What it does | Stack |
|---|---|---|
| [AI Digest Bot](projects/ai-digest-bot) | Collects posts and videos about building AI systems, scores them with an LLM against a rubric, writes a short post in Ukrainian and sends it to me with ✅/❌ buttons before publishing. Rejected posts become negative examples in the prompt. | Cloudflare Workers, D1, cron, Gemini, Telegram Bot API, YouTube Data API, RSS |
| [GTD Bot](projects/gtd-bot) | Write or dictate anything to a Telegram bot; voice is transcribed, the LLM sorts it by Getting Things Done (next actions, projects, waiting, someday, goals) and writes it to Notion. Morning plan, Friday weekly review, private dashboard. One-command setup creates the Notion databases and deploys. | Cloudflare Workers, Notion API, Gemini, ElevenLabs, Telegram |
| [Team Task Tracker](projects/team-task-tracker) | Task tracker for the team of a student education program, on Google Sheets + Apps Script. Tasks come from an AI terminal through an API and from Fireflies meeting notes every hour; a person confirms each one, every task keeps a quote of its source, duplicates are flagged, finished tasks go to an archive with results and files in Drive. Separate approval sheet for the team lead. 60+ tests on a fake Sheets environment. | Google Apps Script (doPost API, installable triggers), Google Sheets, Drive, Fireflies GraphQL API, Node.js CLI |
| Track Card Bot *(private repo, demo on request)* | Like a track on Spotify, get a card in Telegram 1–2 min later: genre, label, year, BPM and key, where the artist is from, 3 similar tracks. The track is auto-sorted into genre and label playlists. BPM/key are computed from a 30-s preview in GitHub Actions when no source has them. | Cloudflare Workers, KV, Queues, Spotify Web API (PKCE), Discogs, MusicBrainz, Last.fm, Beatport, GitHub Actions (essentia/librosa) |
| [Silpo Health Assistant](projects/silpo-health-assistant) | Hackathon project for Silpo AI Factory (built in one day): an agent on the official Silpo MCP server (OAuth 2.1 + PKCE). Calculates daily calories and macros, picks a branch where the products actually are in stock, builds a day menu, finds the most relevant products and fills a real shopping cart with a checkout link. Mock mode for testing without an account. 27 unit tests. | Node.js, Express, MCP client (OAuth 2.1, PKCE, dynamic client registration), Jest |
| [AI Food Photos](projects/ai-food-photos) | Product photos for my small kitchen-appliance store, generated for free in one consistent style: a reference image anchors angle and light, and code rejects results that just copy the reference. Runs in GitHub Actions on a push, resumes when the free quota ends. | Python, Pillow, NumPy, Cloudflare Workers AI (FLUX.2), GitHub Actions |
| Smaller Apps Script automations *(run in a work account, code private)* | An email assistant that summarizes each incoming message and suggests the next step; a weekly job that books 2-hour focus blocks in a busy calendar by agreed rules and reports where it could not. | Apps Script, Gmail, Google Calendar, Gemini, Notion |
| [Executive assistant (case study)](case-studies/executive-assistant.md) | A personal AI assistant for a C-level leader, built together with the leader I support: reads email, calendar, chats and meeting notes read-only, keeps one task register with evidence for every task, and gives a daily brief and ready drafts. Code and data are private. | Python pipeline, SQLite, Claude agents, Google Workspace read-only connectors |

## How I work

- **Start from the routine, not the tool.** Each project began with something that took someone 30+ minutes a week.
- **Read-only first, human approval for anything that sends.** Bots draft; people press send.
- **Code checks, the model judges.** Deterministic code does parsing, dedup and validation; the LLM gets the parts that need judgment.
- **Secrets never in the repo.** Keys live in Cloudflare / GitHub secrets; every project has an `.env.example`.
- **Tests with fake APIs**, so a change can be checked without touching real accounts.
