const {
  calculateBMR,
  calculateTDEE,
  calculateTargetCalories,
  calculateProteinTargetG,
  screenRedFlags,
  buildNutritionProfile,
} = require("../src/nutrition");

const baseProfile = {
  weightKg: 75,
  heightCm: 175,
  age: 28,
  sex: "male",
  activityLevel: "moderate",
  goal: "maintain",
};

describe("calculateBMR (Mifflin-St Jeor)", () => {
  test("чоловік: base + 5", () => {
    const bmr = calculateBMR(baseProfile);
    // 10*75 + 6.25*175 - 5*28 + 5 = 750 + 1093.75 - 140 + 5 = 1708.75
    expect(bmr).toBeCloseTo(1708.75, 1);
  });

  test("жінка: base - 161", () => {
    const bmr = calculateBMR({ ...baseProfile, sex: "female" });
    // 750 + 1093.75 - 140 - 161 = 1542.75
    expect(bmr).toBeCloseTo(1542.75, 1);
  });
});

describe("calculateTDEE", () => {
  test("множить BMR на коефіцієнт активності", () => {
    const tdee = calculateTDEE(baseProfile);
    expect(tdee).toBeCloseTo(1708.75 * 1.55, 1);
  });

  test("кидає помилку на невідомому рівні активності", () => {
    expect(() => calculateTDEE({ ...baseProfile, activityLevel: "unknown" })).toThrow();
  });
});

describe("calculateTargetCalories", () => {
  test("goal=maintain не змінює TDEE", () => {
    const tdee = calculateTDEE(baseProfile);
    const target = calculateTargetCalories(baseProfile);
    expect(target).toBeCloseTo(tdee, 1);
  });

  test("goal=lose зменшує на 20%", () => {
    const tdee = calculateTDEE(baseProfile);
    const target = calculateTargetCalories({ ...baseProfile, goal: "lose" });
    expect(target).toBeCloseTo(tdee * 0.8, 1);
  });

  test("goal=gain збільшує на 15%", () => {
    const tdee = calculateTDEE(baseProfile);
    const target = calculateTargetCalories({ ...baseProfile, goal: "gain" });
    expect(target).toBeCloseTo(tdee * 1.15, 1);
  });
});

describe("calculateProteinTargetG (ISSN)", () => {
  test("moderate activity ~1.4 г/кг", () => {
    const protein = calculateProteinTargetG(baseProfile);
    expect(protein).toBe(Math.round(75 * 1.4));
  });

  test("active + gain додає бонус", () => {
    const protein = calculateProteinTargetG({ ...baseProfile, activityLevel: "active", goal: "gain" });
    expect(protein).toBe(Math.round(75 * 2.0));
  });
});

describe("screenRedFlags", () => {
  test("не піднімає прапорців для здорового помірного профілю", () => {
    const flags = screenRedFlags(baseProfile);
    expect(flags.find((f) => f.code === "CALORIES_TOO_LOW")).toBeUndefined();
  });

  test("піднімає CALORIES_TOO_LOW для екстремально низької ваги + схуднення", () => {
    const flags = screenRedFlags({
      weightKg: 45,
      heightCm: 160,
      age: 25,
      sex: "female",
      activityLevel: "sedentary",
      goal: "lose",
    });
    expect(flags.some((f) => f.code === "CALORIES_TOO_LOW")).toBe(true);
  });

  test("піднімає BMI_EXTREME для аномального ІМТ", () => {
    const flags = screenRedFlags({ ...baseProfile, weightKg: 200, heightCm: 175 });
    expect(flags.some((f) => f.code === "BMI_EXTREME")).toBe(true);
  });

  test("піднімає AGE_OUT_OF_RANGE для 16-річного", () => {
    const flags = screenRedFlags({ ...baseProfile, age: 16 });
    expect(flags.some((f) => f.code === "AGE_OUT_OF_RANGE")).toBe(true);
  });
});

describe("buildNutritionProfile", () => {
  test("повертає повний профіль з evidence і без помилок", () => {
    const result = buildNutritionProfile(baseProfile);
    expect(result.targetCalories).toBeGreaterThan(0);
    expect(result.proteinG).toBeGreaterThan(0);
    expect(result.evidence.formula).toMatch(/Mifflin/);
    expect(Array.isArray(result.redFlags)).toBe(true);
  });
});
