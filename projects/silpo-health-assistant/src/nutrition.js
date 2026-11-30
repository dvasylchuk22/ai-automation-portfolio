// Нутриціологічний двигун: Mifflin-St Jeor + red flags screening.
// Джерела: Mifflin MD et al. 1990 (BMR formula); ISSN Position Stand on protein
// (Jäger et al. 2017, 1.4-2.0 g/kg); PREDIMED (розподіл жирів у середземноморській дієті).

const ACTIVITY_FACTORS = {
  sedentary: 1.2, // сидяча робота, без тренувань
  light: 1.375, // легка активність 1-3 р/тиждень
  moderate: 1.55, // помірна активність 3-5 р/тиждень
  active: 1.725, // висока активність 6-7 р/тиждень
  very_active: 1.9, // фізична праця + тренування
};

const GOAL_ADJUSTMENT = {
  lose: -0.2,
  maintain: 0,
  gain: 0.15,
};

const MIN_SAFE_CALORIES = { male: 1500, female: 1200 };

function calculateBMR({ weightKg, heightCm, age, sex }) {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return sex === "male" ? base + 5 : base - 161;
}

function calculateTDEE({ weightKg, heightCm, age, sex, activityLevel }) {
  const factor = ACTIVITY_FACTORS[activityLevel];
  if (!factor) {
    throw new Error(`Невідомий рівень активності: ${activityLevel}`);
  }
  return calculateBMR({ weightKg, heightCm, age, sex }) * factor;
}

function calculateTargetCalories(profile) {
  const tdee = calculateTDEE(profile);
  const adjustment = GOAL_ADJUSTMENT[profile.goal];
  if (adjustment === undefined) {
    throw new Error(`Невідома мета: ${profile.goal}`);
  }
  return tdee * (1 + adjustment);
}

// ISSN: 1.4-2.0 г/кг для активних людей, 0.8 г/кг — базова норма (RDA)
function calculateProteinTargetG({ weightKg, activityLevel, goal }) {
  let gPerKg = 0.8;
  if (activityLevel === "moderate") gPerKg = 1.4;
  if (activityLevel === "active" || activityLevel === "very_active") gPerKg = 1.8;
  if (goal === "gain") gPerKg += 0.2;
  return Math.round(weightKg * gPerKg);
}

// PREDIMED / середземноморська модель: 30% калорій з жирів, решта — вуглеводи
function calculateMacros(profile) {
  const targetCalories = calculateTargetCalories(profile);
  const proteinG = calculateProteinTargetG(profile);
  const proteinKcal = proteinG * 4;
  const fatKcal = targetCalories * 0.3;
  const fatG = Math.round(fatKcal / 9);
  const carbsKcal = Math.max(targetCalories - proteinKcal - fatKcal, 0);
  const carbsG = Math.round(carbsKcal / 4);

  return {
    targetCalories: Math.round(targetCalories),
    proteinG,
    fatG,
    carbsG,
  };
}

function screenRedFlags(profile) {
  const flags = [];
  const tdee = calculateTDEE(profile);
  const targetCalories = calculateTargetCalories(profile);
  const minSafe = MIN_SAFE_CALORIES[profile.sex] ?? MIN_SAFE_CALORIES.female;

  if (targetCalories < minSafe) {
    flags.push({
      level: "critical",
      code: "CALORIES_TOO_LOW",
      message: `Розрахована ціль (${Math.round(targetCalories)} ккал) нижча за безпечний мінімум (${minSafe} ккал). Рекомендуємо звернутись до лікаря/дієтолога перед різким дефіцитом.`,
    });
  }

  if (profile.goal === "lose" && tdee > 0 && (tdee - targetCalories) / tdee > 0.25) {
    flags.push({
      level: "warning",
      code: "DEFICIT_TOO_AGGRESSIVE",
      message: "Дефіцит калорій перевищує 25% від норми підтримки — це швидше за рекомендований темп схуднення (0.5-1% ваги тіла/тиждень).",
    });
  }

  const bmi = profile.weightKg / Math.pow(profile.heightCm / 100, 2);
  if (bmi < 16 || bmi > 40) {
    flags.push({
      level: "critical",
      code: "BMI_EXTREME",
      message: `ІМТ ${bmi.toFixed(1)} перебуває за межами звичайного діапазону — рекомендація перед стартом програми проконсультуватись з лікарем.`,
    });
  }

  if (profile.age < 18 || profile.age > 75) {
    flags.push({
      level: "warning",
      code: "AGE_OUT_OF_RANGE",
      message: "Формула Mifflin-St Jeor валідована переважно для дорослих 18-75 років — результат орієнтовний.",
    });
  }

  return flags;
}

function buildNutritionProfile(profile) {
  const macros = calculateMacros(profile);
  const redFlags = screenRedFlags(profile);
  return {
    input: profile,
    bmr: Math.round(calculateBMR(profile)),
    tdee: Math.round(calculateTDEE(profile)),
    ...macros,
    redFlags,
    evidence: {
      formula: "Mifflin-St Jeor (1990)",
      proteinSource: "ISSN Position Stand: Protein and Exercise (Jäger et al., 2017)",
      fatDistributionSource: "PREDIMED trial — середземноморський розподіл нутрієнтів",
      disclaimer:
        "Це орієнтовний розрахунок на основі загальновизнаних формул, не медична консультація. При наявності хронічних станів — проконсультуйтесь з лікарем/дієтологом.",
    },
  };
}

module.exports = {
  ACTIVITY_FACTORS,
  GOAL_ADJUSTMENT,
  MIN_SAFE_CALORIES,
  calculateBMR,
  calculateTDEE,
  calculateTargetCalories,
  calculateProteinTargetG,
  calculateMacros,
  screenRedFlags,
  buildNutritionProfile,
};
