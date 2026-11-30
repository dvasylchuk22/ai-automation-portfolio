require("dotenv").config();
const express = require("express");
const cookieSession = require("cookie-session");
const path = require("path");

const { buildNutritionProfile } = require("./nutrition");
const { buildDailyMealPlan, buildShoppingList, loadRecipes } = require("./mealPlanner");
const { SilpoMcpClient } = require("./mcpClient");
const { buildCartForShoppingList } = require("./cartBuilder");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));
app.use(
  cookieSession({
    name: "silpo_session",
    secret: process.env.SESSION_SECRET || "dev-secret-change-me",
    maxAge: 24 * 60 * 60 * 1000,
  })
);

const mcpClient = new SilpoMcpClient();

// --- OAuth (реальний режим): гість сам відкриває /auth/login у браузері ---
app.get("/auth/login", async (req, res) => {
  try {
    const oauthMetadata = await mcpClient.discoverOAuthServer();
    const clientRegistration = await mcpClient.registerClient(oauthMetadata);
    const { authorizationUrl, pkceVerifier, state } = mcpClient.buildAuthorizationUrl(
      oauthMetadata,
      clientRegistration
    );

    req.session.oauth = { oauthMetadata, clientRegistration, pkceVerifier, state };
    res.redirect(authorizationUrl);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/auth/callback", async (req, res) => {
  try {
    const { code, state } = req.query;
    const saved = req.session.oauth;
    if (!saved || saved.state !== state) {
      return res.status(400).send("Невалідний state — почни логін заново через /auth/login");
    }

    await mcpClient.exchangeCodeForToken({
      oauthMetadata: saved.oauthMetadata,
      clientRegistration: saved.clientRegistration,
      code,
      pkceVerifier: saved.pkceVerifier,
    });

    res.redirect("/?authorized=1");
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Нутриціологічний розрахунок ---
app.post("/api/nutrition", (req, res) => {
  try {
    const profile = req.body;
    const result = buildNutritionProfile(profile);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Філії самовивозу ---
app.get("/api/branches", async (req, res) => {
  try {
    // limit:500 — щоб дістати весь список одним запитом (реальний MCP пагінує по 50
    // за замовчуванням), пошук за адресою/містом далі фільтрується на фронтенді.
    const result = await mcpClient.callTool("silpo_list_branches", { hasPickup: true, limit: 500 });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Доставка додому: пошук адреси -> доступні типи доставки для неї ---
app.post("/api/address", async (req, res) => {
  try {
    const { query } = req.body;
    const result = await mcpClient.callTool("silpo_find_address", { address: query });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/delivery-options", async (req, res) => {
  try {
    const { latitude, longitude } = req.query;
    const result = await mcpClient.callTool("silpo_get_available_delivery_types", {
      latitude: Number(latitude),
      longitude: Number(longitude),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/timeslots", async (req, res) => {
  try {
    const { branchId, deliveryType } = req.query;
    const result = await mcpClient.callTool("silpo_get_time_slots", {
      branchId,
      deliveryTypes: [deliveryType || "SelfPickup"],
    });
    // Реальний MCP повертає слоти під ключем "slots", mock-фікстура — під "timeslots".
    // Нормалізуємо тут, щоб фронтенд знав лише одну назву поля.
    res.json({ timeslots: result.slots || result.timeslots || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Меню дня ---
app.post("/api/mealplan", (req, res) => {
  try {
    const { targetCalories, mealsPerDay, restrictions, excludeIds, cookingEffort } = req.body;
    const recipes = loadRecipes();
    const dailyPlan = buildDailyMealPlan(
      { targetCalories, mealsPerDay, restrictions, excludeIds, cookingEffort },
      recipes
    );
    res.json(dailyPlan);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Список покупок (з урахуванням pantry) ---
app.post("/api/shopping-list", (req, res) => {
  try {
    const { dailyPlan, pantryItems } = req.body;
    const shoppingList = buildShoppingList(dailyPlan, pantryItems || []);
    res.json({ shoppingList });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Побудова кошика в обраній філії (availability-first) ---
app.post("/api/cart", async (req, res) => {
  try {
    const { branchId, deliveryType, timeslot, shoppingList, branch } = req.body;
    const result = await buildCartForShoppingList(mcpClient, {
      branchId,
      deliveryType: deliveryType || "SelfPickup",
      timeslot,
      shoppingList,
      branch,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/mode", (req, res) => {
  res.json({ mode: mcpClient.mode });
});

app.listen(PORT, () => {
  console.log(`Silpo Health Assistant запущено на http://localhost:${PORT} (MCP_MODE=${mcpClient.mode})`);
});
