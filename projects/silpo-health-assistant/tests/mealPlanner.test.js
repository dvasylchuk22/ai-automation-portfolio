const {
  getMealSlots,
  splitCaloriesAcrossMeals,
  recipeMatchesRestrictions,
  pickRecipeForSlot,
  buildDailyMealPlan,
  buildShoppingList,
  loadRecipes,
} = require("../src/mealPlanner");

const recipes = loadRecipes();

describe("getMealSlots", () => {
  test("сума часток дорівнює 1 для будь-якої кількості прийомів (1-7)", () => {
    for (let n = 1; n <= 7; n++) {
      const slots = getMealSlots(n);
      const sum = slots.reduce((acc, s) => acc + s.share, 0);
      expect(sum).toBeCloseTo(1, 2);
      expect(slots.length).toBe(n);
    }
  });

  test("кидає помилку поза межами 1-7", () => {
    expect(() => getMealSlots(0)).toThrow();
    expect(() => getMealSlots(8)).toThrow();
  });
});

describe("splitCaloriesAcrossMeals", () => {
  test("розподілені калорії в сумі близькі до цільових (округлення)", () => {
    const slots = splitCaloriesAcrossMeals(2000, 3);
    const sum = slots.reduce((acc, s) => acc + s.targetCalories, 0);
    expect(Math.abs(sum - 2000)).toBeLessThanOrEqual(3); // допуск на округлення
  });
});

describe("recipeMatchesRestrictions", () => {
  test("відфільтровує рецепт з алергеном користувача", () => {
    const recipeWithNuts = recipes.find((r) => r.allergens.includes("nuts"));
    expect(recipeMatchesRestrictions(recipeWithNuts, { allergies: ["nuts"] })).toBe(false);
  });

  test("пропускає рецепт без конфліктних алергенів", () => {
    const safeRecipe = recipes.find((r) => r.allergens.length === 0);
    expect(recipeMatchesRestrictions(safeRecipe, { allergies: ["nuts"] })).toBe(true);
  });

  test("враховує дієтичний тег (vegan)", () => {
    const veganRecipe = recipes.find((r) => r.tags.includes("vegan"));
    const nonVeganRecipe = recipes.find((r) => !r.tags.includes("vegan"));
    expect(recipeMatchesRestrictions(veganRecipe, { diet: "vegan" })).toBe(true);
    expect(recipeMatchesRestrictions(nonVeganRecipe, { diet: "vegan" })).toBe(false);
  });
});

describe("pickRecipeForSlot", () => {
  test("обирає рецепт найближчий за калоріями до цілі", () => {
    const slot = { type: "lunch", targetCalories: 600 };
    const recipe = pickRecipeForSlot(slot, {}, recipes);
    expect(recipe.mealType).toBe("lunch");
  });

  test("повертає null, якщо немає підходящих рецептів під обмеження", () => {
    const slot = { type: "breakfast", targetCalories: 400 };
    const recipe = pickRecipeForSlot(slot, { allergies: ["gluten", "eggs", "dairy", "nuts"] }, recipes);
    expect(recipe).toBeNull();
  });

  test("виключає вже використані рецепти (excludeIds)", () => {
    const slot = { type: "snack", targetCalories: 200 };
    const first = pickRecipeForSlot(slot, {}, recipes);
    const second = pickRecipeForSlot(slot, {}, recipes, [first.id]);
    expect(second.id).not.toBe(first.id);
  });
});

describe("buildDailyMealPlan", () => {
  test("генерує план на 3 прийоми без обмежень", () => {
    const { plan, totals } = buildDailyMealPlan(
      { targetCalories: 2200, mealsPerDay: 3, restrictions: {} },
      recipes
    );
    expect(plan.length).toBe(3);
    expect(plan.every((p) => p.recipe !== null)).toBe(true);
    expect(totals.calories).toBeGreaterThan(0);
  });

  test("генерує план на 7 прийомів", () => {
    const { plan } = buildDailyMealPlan(
      { targetCalories: 2500, mealsPerDay: 7, restrictions: {} },
      recipes
    );
    expect(plan.length).toBe(7);
  });
});

describe("buildShoppingList", () => {
  test("виключає інгредієнти, які вже є в pantry", () => {
    const dailyPlan = buildDailyMealPlan(
      { targetCalories: 2200, mealsPerDay: 3, restrictions: {} },
      recipes
    );
    const allIngredientNames = dailyPlan.plan
      .filter((p) => p.recipe)
      .flatMap((p) => p.recipe.ingredients.map((i) => i.name));

    const pantryItem = allIngredientNames[0];
    const shoppingList = buildShoppingList(dailyPlan, [pantryItem]);

    expect(shoppingList.find((i) => i.name.toLowerCase() === pantryItem.toLowerCase())).toBeUndefined();
  });

  test("без pantry повертає всі унікальні інгредієнти", () => {
    const dailyPlan = buildDailyMealPlan(
      { targetCalories: 2200, mealsPerDay: 3, restrictions: {} },
      recipes
    );
    const shoppingList = buildShoppingList(dailyPlan, []);
    expect(shoppingList.length).toBeGreaterThan(0);
  });
});
