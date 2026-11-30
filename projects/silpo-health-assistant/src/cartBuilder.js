// Оркеструє Availability-First сценарій: філія вже обрана -> шукаємо товари в цій філії
// -> формуємо кошик -> повертаємо checkout-лінки.
//
// MCP-нюанс: silpo_get_replacements перевіряє ризик "не збереться" для товарів, які вже
// в кошику (за їхнім productId), а не шукає заміну за текстовою назвою — тому для
// товарів, яких пошук взагалі не знайшов, заміни не підбираються, вони чесно
// показуються як "не знайдено в цій філії".

const MAX_BATCH_SIZE = 30; // ліміт silpo_find_products_batch

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function ensureShoppingCart(mcpClient, { branchId, deliveryType, timeslot, branch }) {
  const existing = await mcpClient.callTool("silpo_get_my_shopping_cart", {});

  if (existing?.exists === false || !existing?.shoppingCartId) {
    const created = await mcpClient.callTool("silpo_create_shopping_cart", {
      addressType: "self-pickup",
      deliveryType,
      branchId,
      latitude: Number(branch?.latitude) || 0,
      longitude: Number(branch?.longitude) || 0,
      timeslot,
    });
    return mcpClient.callTool("silpo_get_shopping_cart_by_id", { shoppingCartId: created.shoppingCartId });
  }

  const shoppingCartId = existing.shoppingCartId;
  // Кошик міг лишитись з попередньої філії/сесії — чистимо товари й переставляємо
  // кошик на поточну філію/таймслот. Інакше додавання товарів нової філії впаде на
  // product.offer.not_found, бо branchId у кошику не збігається з тим, де шукали товари.
  await mcpClient.callTool("silpo_clear_shopping_cart", { shoppingCartId });
  const current = await mcpClient.callTool("silpo_get_shopping_cart_by_id", { shoppingCartId });

  await mcpClient.callTool("silpo_update_shopping_cart", {
    shoppingCartId,
    deliveryType,
    timeslot,
    address: {
      addressType: "self-pickup",
      latitude: String(branch?.latitude || ""),
      longitude: String(branch?.longitude || ""),
      city: branch?.city || null,
      street: branch?.address || null,
    },
    branchId,
    // shipments передаємо як список {companyId, branchId} з поточного кошика,
    // але з НОВИМ branchId — саме так реально перемикається філія кошика.
    shipments: (current.cart?.shipments || []).map((s) => ({ companyId: s.companyId, branchId })),
  });

  return mcpClient.callTool("silpo_get_shopping_cart_by_id", { shoppingCartId });
}

// Рецепти описують інгредієнти по-людськи ("фарш індичий", "яловичина (стейк)"),
// а повнотекстовий пошук Сільпо на такі складені фрази інколи повертає 0 (перевірено
// напряму проти живого MCP: "фарш індичий" -> 0, але "індичий" окремо -> 47).
// Для запиту без збігів пробуємо простіший варіант — вміст дужок або останнє слово фрази.
function fallbackQuery(name) {
  const parenMatch = name.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1].trim()) return parenMatch[1].trim();
  const cleaned = name.replace(/\(.*?\)/g, "").trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > 1) return words[words.length - 1];
  return null;
}

// Евристика "швидко псується": у Сільпо MCP немає поля терміну придатності,
// тож визначаємо за категорією інгредієнта — м'ясо/риба/молочка/свіжі овочі-фрукти
// псуються швидко (з'їсти в найближчий день), крупи/консерви/спеції — довго.
const PERISHABLE_KEYWORDS = [
  "м'яс", "фарш", "філе", "стейк", "курк", "яловичин", "свинин", "індич", "телятин",
  "риба", "лосось", "сьомга", "молок", "йогурт", "творог", "сир кисломолочн",
  "яйц", "банан", "авокадо", "ягод", "зелен", "салат", "броколі", "гриб", "лимон",
];

function isPerishable(name) {
  const lower = name.toLowerCase();
  return PERISHABLE_KEYWORDS.some((k) => lower.includes(k));
}

// Пакування Сільпо описане текстом на кшталт "950г", "500мл", "10шт" — розбираємо
// в {value, unit}, нормалізуючи кг->г і л->мл, щоб порівнювати з grams/ml рецепта.
function parseDisplayRatio(ratio) {
  if (!ratio) return null;
  const m = String(ratio).match(/^([\d.,]+)\s*(кг|г|л|мл|шт)$/i);
  if (!m) return null;
  let value = parseFloat(m[1].replace(",", "."));
  let unit = m[2].toLowerCase();
  if (unit === "кг") {
    value *= 1000;
    unit = "г";
  }
  if (unit === "л") {
    value *= 1000;
    unit = "мл";
  }
  return { value, unit };
}

// Скільки одиниць товару реально купити під конкретний рецепт, і скільки лишиться.
// Для вагових товарів (weighted:true) купуємо рівно стільки грамів/мл, скільки треба
// (округлено вгору до кроку продажу), а не завжди цілу упаковку — саме це головний
// драйвер завищеної ціни для дорогих інгредієнтів (лосось, стейк, пармезан тощо).
//
// Обов'язково враховуємо product.stock (скільки реально є в цій філії) — інакше
// Сільпо відхиляє ВЕСЬ кошик з помилкою product.offer.stock.max (перевірено:
// із 5 прийомами їжі за день зростають потрібні кількості, і кошик із товаром,
// якого фактично лишилось 0.4 упаковки, а треба було 1.2, ламав checkoutWebLink
// для всього кошика, не лише для цього рядка).
function computePurchase(item, product) {
  const stock = typeof product.stock === "number" ? product.stock : Infinity;
  const fallback = { quantity: Math.min(1, stock) || 1, leftoverAmount: 0, unit: null };
  const pkg = parseDisplayRatio(product.displayRatio);
  if (!pkg) return fallback;

  // Порівнюємо тільки грами/мл рецепта з вагою пакування — шт/скибки/зубчики
  // не мають надійного перерахунку у вагу, лишаємо їх як "1 упаковка".
  if (item.unit !== pkg.unit) return fallback;

  if (product.weighted) {
    const step = product.step > 0 ? product.step : 1;
    const rawQty = item.qty / pkg.value;
    let quantity = Math.round(Math.max(step, Math.ceil(rawQty / step) * step) * 1000) / 1000;
    if (quantity > stock) {
      // На складі менше, ніж треба — купуємо максимум, що є (округлено вниз до
      // кроку продажу), краще недокупити, ніж зламати весь кошик помилкою наявності.
      quantity = Math.floor(stock / step) * step;
    }
    if (quantity <= 0) return { quantity: 0, leftoverAmount: 0, unit: pkg.unit, outOfStock: true };
    const purchasedAmount = quantity * pkg.value;
    const leftover = Math.round(purchasedAmount - item.qty);
    return { quantity, leftoverAmount: leftover > 1 ? leftover : 0, unit: pkg.unit };
  }

  if (stock < 1) {
    return { quantity: 0, leftoverAmount: 0, unit: pkg.unit, outOfStock: true };
  }

  // Невагова упаковка — купити можна лише цілими штуками, але залишок все одно
  // корисно показати (напр. пачка молока 950г, а на день треба 200мл).
  const leftover = Math.round(pkg.value - item.qty);
  return { quantity: 1, leftoverAmount: leftover > 1 ? leftover : 0, unit: pkg.unit };
}

async function searchProducts(mcpClient, { names, branchId, deliveryType, timeslot }) {
  const byQuery = new Map();
  for (const batch of chunk(names, MAX_BATCH_SIZE)) {
    const res = await mcpClient.callTool("silpo_find_products_batch", {
      branchId,
      deliveryType,
      timeslotStart: timeslot.start,
      timeslotEnd: timeslot.end,
      products: batch,
    });
    for (const q of res.queries || []) {
      byQuery.set(q.query, q.products || []);
    }
  }
  return byQuery;
}

// Серед знайдених варіантів під конкретний запит обираємо найдешевший доступний —
// це другий (після покупки цілих упаковок замість потрібної ваги) драйвер завищеної
// вартості кошика: раніше код брав перший-ліпший результат пошуку без огляду на ціну.
//
// Два запобіжники, щоб "найдешевший" не виявився геть іншим товаром:
// 1. EXCLUDE_KEYWORDS — категорії, які повнотекстовий пошук Сільпо підмішує за збігом
//    ключових слів, але які ніколи не годяться як заміна харчового інгредієнта
//    (перевірено напряму: "фарш індичий" -> корм для котів, "банан" -> цукерки-пастила,
//    "томатний соус" -> локшина швидкого приготування, "болгарський перець" -> заправка).
// 2. RELEVANCE_WINDOW — беремо найдешевший лише серед перших N результатів (пошук
//    сортує за релевантністю), а не серед усіх ~30.
const EXCLUDE_KEYWORDS = [
  "корм для", "для котів", "для собак", "для тварин",
  "цукерк", "пастил", "мармелад", "льодяник",
  "чипси", "снек", "попкорн", "локшина швидкого приготування", "заправка", "приправа",
  "нектар", "напій", "смузі", "сік ", "gerber", "пюре gerber", "коктейль",
  "перепелин", "сосиск", "ковбас",
  "засіб для миття", "миюча", "мийн", "пральний", "гель для",
  "печиво", "тістечко", "торт", "кекс", "вода мінеральна",
  "в'ялен", "jerky", "копчен", "сушен",
  "горошок", "мелен", "спец",
];
const RELEVANCE_WINDOW = 8;

// Наївний стеммер: прибираємо до двох кінцевих голосних (типові відмінкові
// закінчення — "яйце"/"яйця", "морква"/"моркви"), щоб однина/множина/відмінок
// зводились до одного кореня без словника морфології.
function stem(word) {
  return word
    .toLowerCase()
    .replace(/[«»"'.,®™()]/g, "")
    .replace(/[аяеєиіїоу]{1,2}$/i, "");
}

function stems(text) {
  return text
    .split(/\s+/)
    .map(stem)
    .filter(Boolean);
}

function stemsOverlap(a, b) {
  return a === b || a.startsWith(b) || b.startsWith(a);
}

// Наскільки назва товару покриває СЛОВА запиту (а не навпаки) — тобто чи є в
// назві товару відповідник для кожного слова інгредієнта. Це набагато надійніший
// сигнал релевантності, ніж ціна: ціна взагалі не каже нам, ЩО за товар перед
// нами, лише скільки він коштує (перевірено: "лимон" -> мінеральна вода з лимоном
// за 20₴ замість самого лимона за 79₴ — дешевше, але геть інший товар).
function coverageOf(queryText, candidateName) {
  const queryStems = stems(queryText);
  if (queryStems.length === 0) return 0;
  const nameStems = stems(candidateName);
  const matched = queryStems.filter((qs) => nameStems.some((ns) => stemsOverlap(qs, ns)));
  return matched.length / queryStems.length;
}

function cheapestOf(list) {
  return list.reduce((cheapest, p) => (p.price < cheapest.price ? p : cheapest), list[0]);
}

// Перше слово назви товару ("Йогурт" у "Йогурт Ростишка банан", "Заправка" у
// "Заправка Торчин... з болгарським перцем") майже завжди називає, ЩО це за
// категорія товару. Якщо це слово не збігається з жодним словом запиту — товар
// лише ЗГАДУЄ інгредієнт як смак/добавку, а не Є ним. Це найсильніший сигнал
// релевантності з усіх, набагато сильніший за просте покриття слів: "Йогурт
// Ростишка банан" повністю покриває запит "банан" (слово присутнє), але його
// головне слово "йогурт" ніяк не про банан — а "Банан" саме про банан.
function headStem(name) {
  return stems(name)[0] || null;
}

function pickBest(candidates, queryText) {
  // Вікно релевантності фіксуємо ПЕРШИМ, за оригінальним порядком видачі пошуку,
  // і лише потім прибираємо з нього чорний список — якщо filter+slice зробити в
  // зворотному порядку, видалені "сміттєві" позиції звільняють місце для товарів
  // із набагато нижчою релевантністю (перевірено: "банан" підмішував дитячий йогурт
  // з позиції ~15+, який без цього бага в вікно топ-8 ніколи б не потрапив).
  const relevant = candidates.slice(0, RELEVANCE_WINDOW);
  const clean = relevant.filter(
    (p) => !EXCLUDE_KEYWORDS.some((k) => p.name.toLowerCase().includes(k))
  );
  const pool = clean.length ? clean : relevant.length ? relevant : candidates;
  if (!pool.length) return null;

  if (!queryText) {
    const available = pool.filter((p) => p.available && p.stock > 0);
    return { product: cheapestOf(available.length ? available : pool), headMatched: false };
  }

  const queryStems = stems(queryText);
  const scored = pool.map((p) => {
    const head = headStem(p.name);
    return {
      p,
      headMatched: head ? queryStems.some((qs) => stemsOverlap(qs, head)) : false,
      coverage: coverageOf(queryText, p.name),
    };
  });

  // Пріоритет: товари, де ГОЛОВНЕ СЛОВО збігається із запитом (реальна категорія
  // товару = інгредієнт), а серед них — найповніше покриття решти слів запиту.
  // Ціна вирішує лише останнім кроком, серед уже відфільтрованих за змістом
  // варіантів — ніколи не визначає, ЩО купити.
  const headMatches = scored.filter((s) => s.headMatched);
  const tierPool = headMatches.length ? headMatches : scored;

  const maxCoverage = Math.max(...tierPool.map((s) => s.coverage));
  const finalists = tierPool.filter((s) => s.coverage === maxCoverage).map((s) => s.p);

  const available = finalists.filter((p) => p.available && p.stock > 0);
  const usable = available.length ? available : finalists;

  return { product: cheapestOf(usable), headMatched: headMatches.length > 0 };
}

function buildFoundEntry(item, product) {
  const purchase = computePurchase(item, product);
  return {
    ...product,
    requestedName: item.name,
    purchaseQuantity: purchase.quantity,
    leftoverAmount: purchase.leftoverAmount,
    leftoverUnit: purchase.unit,
    perishable: isPerishable(item.name),
  };
}

async function findProductsForShoppingList(mcpClient, { shoppingList, branchId, deliveryType, timeslot }) {
  const found = [];
  const notFound = [];

  const primaryResults = await searchProducts(mcpClient, {
    names: shoppingList.map((i) => i.name),
    branchId,
    deliveryType,
    timeslot,
  });

  const primaryPicks = new Map();
  // Ширший fallback-запит (просте слово замість словосполучення) пробуємо не
  // лише коли основний пошук взагалі нічого не знайшов, а й коли знайшов
  // ЩОСЬ, але без збігу за головним словом — саме так "болгарський перець"
  // видавав лише заправку (0 справжніх результатів не було, тому раніше
  // fallback і не викликався), а звужений запит "перець" знаходить свіжий
  // перець напряму.
  const needsFallback = [];
  for (const item of shoppingList) {
    const pick = pickBest(primaryResults.get(item.name) || [], item.name);
    primaryPicks.set(item.name, pick);
    if (!pick || !pick.headMatched) needsFallback.push(item);
  }

  const fallbackPairs = needsFallback
    .map((item) => ({ item, query: fallbackQuery(item.name) }))
    .filter((p) => p.query);

  const fallbackResults = fallbackPairs.length
    ? await searchProducts(mcpClient, {
        names: fallbackPairs.map((p) => p.query),
        branchId,
        deliveryType,
        timeslot,
      })
    : new Map();

  for (const item of shoppingList) {
    const primary = primaryPicks.get(item.name);
    const pair = fallbackPairs.find((p) => p.item.name === item.name);
    const fb = pair ? pickBest(fallbackResults.get(pair.query) || [], pair.query) : null;

    const best = (primary?.headMatched && primary) || (fb?.headMatched && fb) || primary || fb || null;

    if (best?.product) {
      const entry = buildFoundEntry(item, best.product);
      // quantity:0 (реально немає на складі стільки, скільки треба) API кошика
      // просто відхилить (quantity має бути > 0) — чесніше показати як "не знайдено".
      if (entry.purchaseQuantity > 0) {
        found.push(entry);
      } else {
        notFound.push(item.name);
      }
    } else {
      notFound.push(item.name);
    }
  }

  return { found, notFound, replacements: [] };
}

async function addProductsToCart(mcpClient, { shoppingCartId, products, branchId }) {
  if (products.length === 0) {
    return { success: true, summary: "Немає товарів для додавання" };
  }
  return mcpClient.callTool("silpo_add_or_update_cart_products", {
    shoppingCartId,
    products: products.map((p) => ({
      productId: p.id,
      companyId: p.companyId,
      branchId: p.branchId || branchId,
      quantity: p.purchaseQuantity || 1,
    })),
  });
}

// Повний availability-first сценарій: філія + список покупок -> готовий кошик.
async function buildCartForShoppingList(mcpClient, { branchId, deliveryType, timeslot, shoppingList, branch }) {
  const cart = await ensureShoppingCart(mcpClient, { branchId, deliveryType, timeslot, branch });
  const { found, notFound, replacements } = await findProductsForShoppingList(mcpClient, {
    shoppingList,
    branchId,
    deliveryType,
    timeslot,
  });

  await addProductsToCart(mcpClient, {
    shoppingCartId: cart.cart.id,
    products: found,
    branchId,
  });

  const finalCart = await mcpClient.callTool("silpo_get_shopping_cart_by_id", {
    shoppingCartId: cart.cart.id,
  });

  return {
    cart: finalCart.cart,
    checkoutWebLink: finalCart.checkoutWebLink,
    checkoutMobileLink: finalCart.checkoutMobileLink,
    loyalty: finalCart.loyalty,
    matched: found,
    replaced: replacements,
    missing: notFound,
  };
}

module.exports = {
  ensureShoppingCart,
  findProductsForShoppingList,
  addProductsToCart,
  buildCartForShoppingList,
};
