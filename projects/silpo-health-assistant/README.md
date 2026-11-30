# Silpo Health Assistant

Агентний сервіс персоналізованого харчування на базі офіційного MCP «Сільпо» (`https://mcp.silpo.ua/mcp`). Проєкт для хакатону «Сільпо» AI Factory.

## Що робить

1. Розраховує добову норму КБЖУ (Mifflin-St Jeor + red flags screening, ISSN-норма білка, PREDIMED-розподіл жирів) — з поясненням методики за наведенням на «?».
2. Availability-First: обирає самовивіз (`silpo_list_branches`, пошук по 310+ філіях) або доставку додому (`silpo_find_address` → `silpo_get_available_delivery_types`) — і підбирає меню під те, що реально є в цій філії.
3. Генерує денне меню (1-7 прийомів їжі) зі статичного датасету рецептів (детальні кроки приготування, рівень складності/час), з урахуванням алергій/дієти/готовності морочитись готуванням.
4. Дає виключити зі списку покупок те, що вже є вдома (pantry) — і автоматично переносить залишки на наступний день (`state.pantryFromLeftovers`).
5. Шукає товари в обраній філії (`silpo_find_products_batch`), обирає найрелевантніший (не найдешевший — ціна ніколи не визначає ЩО купити, лише бренд серед однаково релевантних), рахує точну вагову кількість (не цілу упаковку), формує кошик (`silpo_create/update/clear_shopping_cart`, `silpo_add_or_update_cart_products`) і показує `checkoutWebLink`/`checkoutMobileLink`.
6. Опційний бюджет на день — порівнює з фактичною вартістю кошика.
7. Показує картки рецептів із кроками приготування, часом і залишком («швидко псується» / «можна зберігати довше»).

Повністю перевірено проти **живого** MCP «Сільпо» (реальний OAuth-логін, реальний каталог і ціни) — не лише в mock-режимі.

Повний розбір рішення, ризиків і рішень — у [`docs/CONVERSATION_LOG.md`](docs/CONVERSATION_LOG.md).

## Запуск

```bash
npm install
cp .env.example .env
npm start
```

Відкрити http://localhost:3000

### Режими MCP (`.env` → `MCP_MODE`)

- `mock` (за замовчуванням) — локальні фікстури (`data/mock-silpo.json`), працює одразу, без Сільпо-акаунта. Для тестування всього флоу сьогодні.
- `real` — справжній OAuth 2.1 + PKCE + Dynamic Client Registration проти `https://mcp.silpo.ua/mcp`. Відкрий `GET /auth/login` у браузері, увійди в акаунт «Сільпо» (телефон + OTP), токен збережеться в `tokens.json` (у `.gitignore`, не комітиться).

## Тести

```bash
npm test
```

27 юніт-тестів на нутриціологічний калькулятор (`src/nutrition.js`) і генератор меню/кошика (`src/mealPlanner.js`).

## Структура

```
src/
  nutrition.js      — Mifflin-St Jeor, ISSN протеїн, red flags
  mealPlanner.js    — розбивка КБЖУ по прийомах, підбір рецептів, shopping list
  mcpClient.js      — OAuth 2.1 + PKCE клієнт до MCP «Сільпо» (real + mock режими)
  cartBuilder.js    — availability-first оркестрація: філія → пошук товарів → заміни → кошик
  server.js         — Express API + OAuth callback роути
public/             — веб-UI (чистий HTML/CSS/JS, покроковий wizard)
data/recipes.json   — статичний датасет рецептів
data/mock-silpo.json — фікстури для MCP_MODE=mock
tests/              — Jest юніт-тести
docs/CONVERSATION_LOG.md — журнал розробки/рішень
```

## Відомі обмеження MVP (свідомо винесено з демо)

- Сім'я/діти, лояльність/бонуси, сертифікати, мультиденне планування, доставка додому з таймслотами — не в MVP-скоупі, дивись `docs/CONVERSATION_LOG.md`.
- Датасет рецептів — статичний (12 рецептів), не скрапінг.
- Pantry — власний стейт застосунку, не MCP tool.
