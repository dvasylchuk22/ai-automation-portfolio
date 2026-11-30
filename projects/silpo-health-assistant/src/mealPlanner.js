const fs = require("fs");
const path = require("path");

const RECIPES_PATH = path.join(__dirname, "..", "data", "recipes.json");

function loadRecipes() {
  const raw = fs.readFileSync(RECIPES_PATH, "utf-8");
  return JSON.parse(raw);
}

// Розподіл частки денних калорій по прийомах їжі залежно від їх кількості (1-7).
// Пріоритет: сніданок/обід/вечеря завжди присутні першими, далі йдуть перекуси.
function getMealSlots(mealsPerDay) {
  if (mealsPerDay < 1 || mealsPerDay > 7) {
    throw new Error("Кількість прийомів їжі має бути від 1 до 7");
  }

  const templates = {
    1: [{ type: "lunch", share: 1 }],
    2: [
      { type: "breakfast", share: 0.4 },
      { type: "dinner", share: 0.6 },
    ],
    3: [
      { type: "breakfast", share: 0.3 },
      { type: "lunch", share: 0.4 },
      { type: "dinner", share: 0.3 },
    ],
    4: [
      { type: "breakfast", share: 0.25 },
      { type: "lunch", share: 0.35 },
      { type: "dinner", share: 0.3 },
      { type: "snack", share: 0.1 },
    ],
    5: [
      { type: "breakfast", share: 0.22 },
      { type: "snack", share: 0.08 },
      { type: "lunch", share: 0.32 },
      { type: "dinner", share: 0.28 },
      { type: "snack", share: 0.1 },
    ],
    6: [
      { type: "breakfast", share: 0.2 },
      { type: "snack", share: 0.08 },
      { type: "lunch", share: 0.28 },
      { type: "snack", share: 0.08 },
      { type: "dinner", share: 0.26 },
      { type: "snack", share: 0.1 },
    ],
    7: [
      { type: "breakfast", share: 0.18 },
      { type: "snack", share: 0.07 },
      { type: "lunch", share: 0.25 },
      { type: "snack", share: 0.07 },
      { type: "dinner", share: 0.24 },
      { type: "snack", share: 0.07 },
      { type: "snack", share: 0.12 },
    ],
  };

  return templates[mealsPerDay];
}

function splitCaloriesAcrossMeals(targetCalories, mealsPerDay) {
  const slots = getMealSlots(mealsPerDay);
  return slots.map((slot) => ({
    ...slot,
    targetCalories: Math.round(targetCalories * slot.share),
  }));
}

function recipeMatchesRestrictions(recipe, restrictions) {
  const { allergies = [], diet = null } = restrictions || {};
  const hasAllergen = recipe.allergens.some((a) =>
    allergies.map((x) => x.toLowerCase()).includes(a.toLowerCase())
  );
  if (hasAllergen) return false;

  if (diet && diet !== "none") {
    if (!recipe.tags.includes(diet)) return false;
  }
  return true;
}

// Обирає рецепт із найближчою калорійністю до цілі прийому їжі серед доступних.
// cookingEffort "easy"/"medium" звужує вибір до рецептів такої (чи простішої)
// складності, якщо такі є серед доступних — інакше не блокує підбір взагалі
// (краще показати трохи складніший рецепт, ніж лишити прийом їжі порожнім).
const EFFORT_RANK = { easy: 1, medium: 2, hard: 3 };

function pickRecipeForSlot(slot, restrictions, recipes, excludeIds = [], cookingEffort = "any") {
  const matchesTypeAndRestrictions = (r) =>
    r.mealType === slot.type && recipeMatchesRestrictions(r, restrictions);

  let base = recipes.filter((r) => matchesTypeAndRestrictions(r) && !excludeIds.includes(r.id));
  // Датасет рецептів малий (3 на тип прийому їжі) — за кілька днів поспіль вони
  // вичерпуються. Різноманіття важливіше в перші дні; коли вибір вичерпано,
  // краще повторити рецепт, ніж лишити прийом їжі порожнім.
  if (base.length === 0) {
    base = recipes.filter(matchesTypeAndRestrictions);
  }

  const effortLimit = EFFORT_RANK[cookingEffort];
  const candidates =
    effortLimit && base.some((r) => (EFFORT_RANK[r.difficulty] || 2) <= effortLimit)
      ? base.filter((r) => (EFFORT_RANK[r.difficulty] || 2) <= effortLimit)
      : base;

  if (candidates.length === 0) return null;

  candidates.sort(
    (a, b) =>
      Math.abs(a.calories - slot.targetCalories) -
      Math.abs(b.calories - slot.targetCalories)
  );

  return candidates[0];
}

function buildDailyMealPlan(
  { targetCalories, mealsPerDay, restrictions, excludeIds = [], cookingEffort = "any" },
  recipes = loadRecipes()
) {
  const slots = splitCaloriesAcrossMeals(targetCalories, mealsPerDay);
  const usedIds = [...excludeIds];
  const plan = slots.map((slot) => {
    const recipe = pickRecipeForSlot(slot, restrictions, recipes, usedIds, cookingEffort);
    if (recipe) usedIds.push(recipe.id);
    return {
      slot: slot.type,
      targetCalories: slot.targetCalories,
      recipe,
    };
  });

  const totals = plan.reduce(
    (acc, item) => {
      if (!item.recipe) return acc;
      acc.calories += item.recipe.calories;
      acc.proteinG += item.recipe.proteinG;
      acc.fatG += item.recipe.fatG;
      acc.carbsG += item.recipe.carbsG;
      return acc;
    },
    { calories: 0, proteinG: 0, fatG: 0, carbsG: 0 }
  );

  return { plan, totals };
}

// Агрегує список покупок з усіх рецептів дня, виключаючи те, що вже є в pantry.
function buildShoppingList(dailyPlan, pantryItems = []) {
  const normalizedPantry = pantryItems.map((p) => p.toLowerCase().trim());
  const aggregated = new Map();

  for (const item of dailyPlan.plan) {
    if (!item.recipe) continue;
    for (const ing of item.recipe.ingredients) {
      const key = ing.name.toLowerCase().trim();
      if (normalizedPantry.includes(key)) continue;

      if (aggregated.has(key)) {
        const existing = aggregated.get(key);
        if (existing.unit === ing.unit) {
          existing.qty += ing.qty;
        } else {
          existing.qty = existing.qty; // різні одиниці — не підсумовуємо автоматично
        }
      } else {
        aggregated.set(key, { name: ing.name, qty: ing.qty, unit: ing.unit });
      }
    }
  }

  return Array.from(aggregated.values());
}

module.exports = {
  loadRecipes,
  getMealSlots,
  splitCaloriesAcrossMeals,
  recipeMatchesRestrictions,
  pickRecipeForSlot,
  buildDailyMealPlan,
  buildShoppingList,
};
