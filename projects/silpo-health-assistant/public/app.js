const state = {
  step: 1,
  profile: null,
  nutrition: null,
  budgetUAH: null,
  branch: null,
  deliveryType: "SelfPickup",
  timeslot: null,
  mealsPerDay: 3,
  dailyPlan: null,
  pantryChecked: new Set(),
  shoppingList: null,
  cartResult: null,
  day: 1,
  usedRecipeIds: [],
  pantryFromLeftovers: [],
  cookingEffort: "easy",
};

const TOTAL_STEPS = 7;
const root = document.getElementById("app-root");
const stepper = document.getElementById("stepper");

async function api(path, options) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Помилка запиту");
  return json;
}

function renderStepper() {
  stepper.innerHTML = "";
  for (let i = 1; i <= TOTAL_STEPS; i++) {
    const dot = document.createElement("div");
    dot.className = "step-dot" + (i === state.step ? " active" : i < state.step ? " done" : "");
    stepper.appendChild(dot);
  }
}

function goTo(step) {
  state.step = step;
  render();
}

async function loadMode() {
  try {
    const { mode } = await api("/api/mode");
    document.getElementById("mode-badge").textContent =
      mode === "mock" ? "режим: демо (mock-дані Сільпо)" : "режим: реальний MCP «Сільпо»";
  } catch {
    document.getElementById("mode-badge").textContent = "режим: невідомий";
  }
}

// --- Крок 1: профіль ---
function renderProfileStep() {
  root.innerHTML = `
    <div class="card">
      <h2>Крок 1. Розкажи про себе</h2>
      <p>Дані потрібні для розрахунку добової норми КБЖУ. Це орієнтовний розрахунок, не медична консультація.</p>
      <div class="row">
        <div>
          <label>Вага (кг)</label>
          <input type="number" id="weightKg" value="75" min="30" max="250" />
        </div>
        <div>
          <label>Зріст (см)</label>
          <input type="number" id="heightCm" value="175" min="100" max="230" />
        </div>
      </div>
      <div class="row">
        <div>
          <label>Вік</label>
          <input type="number" id="age" value="28" min="14" max="100" />
        </div>
        <div>
          <label>Стать</label>
          <select id="sex">
            <option value="male">Чоловіча</option>
            <option value="female">Жіноча</option>
          </select>
        </div>
      </div>
      <label>Рівень активності</label>
      <select id="activityLevel">
        <option value="sedentary">Сидячий спосіб життя — офісна робота, мінімум руху, без тренувань</option>
        <option value="light">Легка активність — легкі тренування 1-3 рази/тиждень</option>
        <option value="moderate" selected>Помірна активність — тренування середньої інтенсивності 3-5 разів/тиждень</option>
        <option value="active">Висока активність — інтенсивні тренування 6-7 разів/тиждень</option>
        <option value="very_active">Дуже висока — фізична робота на ногах ЩЕ й регулярний спорт</option>
      </select>
      <p class="hint-text">Йдеться про твій звичайний тиждень загалом — і роботу/побут, і тренування, а не лише спортзал.</p>
      <label>Наскільки готовий(-а) морочитись із готуванням?</label>
      <div class="effort-options" id="effort-options">
        <div class="effort-option selected" data-value="easy">
          <div class="effort-title">Легко</div>
          <div class="effort-desc">до ~15 хв, мінімум кроків</div>
        </div>
        <div class="effort-option" data-value="medium">
          <div class="effort-title">Середньо</div>
          <div class="effort-desc">15-30 хв, звичайна готовка</div>
        </div>
        <div class="effort-option" data-value="any">
          <div class="effort-title">Байдуже</div>
          <div class="effort-desc">без обмежень</div>
        </div>
      </div>
      <label>Мета</label>
      <select id="goal">
        <option value="lose">Схуднення</option>
        <option value="maintain" selected>Підтримка ваги</option>
        <option value="gain">Набір маси</option>
      </select>
      <label>Алергії (через кому, напр. nuts, gluten, dairy, fish, soy, eggs)</label>
      <input type="text" id="allergies" placeholder="напр. nuts, dairy" />
      <label>Дієта</label>
      <select id="diet">
        <option value="none">Без обмежень</option>
        <option value="vegan">Веган</option>
        <option value="vegetarian">Вегетаріанська</option>
      </select>
      <label>Бюджет на день (грн, опційно)</label>
      <input type="number" id="budgetUAH" placeholder="напр. 400" min="0" />
      <button class="primary" id="calc-btn">Розрахувати норму КБЖУ →</button>
    </div>
  `;

  document.querySelectorAll(".effort-option").forEach((el) => {
    el.onclick = () => {
      document.querySelectorAll(".effort-option").forEach((x) => x.classList.remove("selected"));
      el.classList.add("selected");
      state.cookingEffort = el.dataset.value;
    };
  });

  document.getElementById("calc-btn").onclick = async () => {
    const profile = {
      weightKg: Number(document.getElementById("weightKg").value),
      heightCm: Number(document.getElementById("heightCm").value),
      age: Number(document.getElementById("age").value),
      sex: document.getElementById("sex").value,
      activityLevel: document.getElementById("activityLevel").value,
      goal: document.getElementById("goal").value,
    };
    const allergies = document
      .getElementById("allergies")
      .value.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const diet = document.getElementById("diet").value;
    const budgetRaw = document.getElementById("budgetUAH").value;
    state.budgetUAH = budgetRaw ? Number(budgetRaw) : null;

    state.profile = profile;
    state.restrictions = { allergies, diet };

    try {
      state.nutrition = await api("/api/nutrition", {
        method: "POST",
        body: JSON.stringify(profile),
      });
      goTo(2);
    } catch (err) {
      alert(err.message);
    }
  };
}

// --- Крок 2: результат КБЖУ ---
function renderNutritionStep() {
  const n = state.nutrition;
  const flagsHtml = n.redFlags
    .map((f) => `<div class="flag ${f.level}">⚠️ ${f.message}</div>`)
    .join("");

  root.innerHTML = `
    <div class="card">
      <h2>Крок 2. Твоя добова норма</h2>
      ${flagsHtml}
      <div class="macro-grid">
        <div><div class="macro-value">${n.targetCalories}</div><div class="macro-label">ккал/день</div></div>
        <div><div class="macro-value">${n.proteinG} г</div><div class="macro-label">білки</div></div>
        <div><div class="macro-value">${n.fatG} г</div><div class="macro-label">жири</div></div>
        <div><div class="macro-value">${n.carbsG} г</div><div class="macro-label">вуглеводи</div></div>
      </div>
      <button class="secondary" id="back-btn">← Назад</button>
      <button class="primary" id="next-btn">Обрати магазин →</button>

      <div class="info-toggle-row">
        <span>Як провівся обрахунок?</span>
        <span class="qmark" tabindex="0">?</span>
        <div class="info-popover">
          <p><strong>Формула:</strong> ${n.evidence.formula} — базовий обмін речовин (BMR) ${n.bmr} ккал,
          з урахуванням рівня активності — денна витрата (TDEE) ${n.tdee} ккал.</p>
          <p><strong>Норма білка:</strong> ${n.evidence.proteinSource}.</p>
          <p><strong>Розподіл жирів/вуглеводів:</strong> ${n.evidence.fatDistributionSource}.</p>
          <p><em>${n.evidence.disclaimer}</em></p>
        </div>
      </div>
    </div>
  `;
  document.getElementById("back-btn").onclick = () => goTo(1);
  document.getElementById("next-btn").onclick = () => goTo(3);
}

// --- Крок 3: спосіб отримання (самовивіз / доставка додому) ---
let allBranches = [];
let deliveryMode = "pickup"; // "pickup" | "delivery"

function branchLabel(b) {
  return b.name || `Сільпо, ${b.city || ""}`;
}

async function resolveTimeslot(branchId, deliveryType) {
  const { timeslots } = await api(
    `/api/timeslots?branchId=${encodeURIComponent(branchId)}&deliveryType=${encodeURIComponent(deliveryType)}`
  );
  const list = timeslots || [];
  const slot = list.find((t) => t.available) || list[0] || null;
  if (!slot) throw new Error("Немає доступних таймслотів для цього варіанту отримання — спробуй інший.");
  return slot;
}

function renderBranchOptions(query) {
  const list = document.getElementById("branch-list");
  const q = (query || "").trim().toLowerCase();
  const filtered = q
    ? allBranches.filter(
        (b) =>
          (b.address || "").toLowerCase().includes(q) ||
          (b.city || "").toLowerCase().includes(q) ||
          branchLabel(b).toLowerCase().includes(q)
      )
    : allBranches;

  const shown = filtered.slice(0, 30);
  list.innerHTML = "";
  if (shown.length === 0) {
    list.innerHTML = `<p style="color:#667066">Нічого не знайдено. Спробуй іншу назву міста чи вулиці.</p>`;
    return;
  }
  shown.forEach((b) => {
    const el = document.createElement("div");
    el.className = "branch-option";
    if (state.branch?.branchId === b.branchId) el.classList.add("selected");
    el.innerHTML = `<strong>${branchLabel(b)}</strong><br/><span style="color:#667066">${b.address}</span>`;
    el.onclick = () => {
      document.querySelectorAll(".branch-option").forEach((x) => x.classList.remove("selected"));
      el.classList.add("selected");
      state.branch = b;
      document.getElementById("next-btn").disabled = false;
    };
    list.appendChild(el);
  });
  if (filtered.length > shown.length) {
    const more = document.createElement("p");
    more.style.color = "#667066";
    more.textContent = `...і ще ${filtered.length - shown.length}. Уточни пошук, щоб звузити список.`;
    list.appendChild(more);
  }
}

async function renderBranchStep() {
  root.innerHTML = `
    <div class="card">
      <h2>Крок 3. Як отримати замовлення?</h2>
      <div class="row" style="margin-bottom:16px;gap:8px">
        <button class="${deliveryMode === "pickup" ? "primary" : "secondary"}" id="mode-pickup">📍 Самовивіз</button>
        <button class="${deliveryMode === "delivery" ? "primary" : "secondary"}" id="mode-delivery">🚚 Доставка додому</button>
      </div>
      <div id="mode-body"></div>
    </div>
  `;
  document.getElementById("mode-pickup").onclick = () => {
    deliveryMode = "pickup";
    renderBranchStep();
  };
  document.getElementById("mode-delivery").onclick = () => {
    deliveryMode = "delivery";
    renderBranchStep();
  };

  if (deliveryMode === "pickup") {
    await renderPickupMode();
  } else {
    renderDeliveryMode();
  }
}

// Самовивіз: обираєш конкретну філію, кошик там зберуть заздалегідь — приходиш і забираєш готовий.
async function renderPickupMode() {
  const body = document.getElementById("mode-body");
  body.innerHTML = `<p>Завантажуємо філії з hasPickup=true...</p>`;

  try {
    const { branches } = await api("/api/branches");
    allBranches = branches || [];
    body.innerHTML = `
      <p>Меню підбиратиметься під те, що реально є в цій філії (availability-first). Замовлення зберуть заздалегідь у магазині — ти просто приходиш і забираєш.</p>
      <input type="text" id="branch-search" placeholder="Введи місто або вулицю (напр. Київ, Хрещатик)" style="width:100%;margin-bottom:12px;padding:8px" />
      <div id="branch-list"></div>
      <button class="secondary" id="back-btn">← Назад</button>
      <button class="primary" id="next-btn" disabled>Далі →</button>
    `;
    renderBranchOptions("");

    document.getElementById("branch-search").oninput = (e) => renderBranchOptions(e.target.value);
    document.getElementById("back-btn").onclick = () => goTo(2);
    document.getElementById("next-btn").onclick = async () => {
      try {
        state.deliveryType = "SelfPickup";
        state.timeslot = await resolveTimeslot(state.branch.branchId, "SelfPickup");
        goTo(4);
      } catch (err) {
        alert(err.message);
      }
    };
  } catch (err) {
    body.innerHTML = `<p>Помилка завантаження філій: ${err.message}</p>`;
  }
}

// Доставка додому: шукаємо адресу -> перевіряємо, чи Сільпо туди взагалі доставляє
// (silpo_get_available_delivery_types), і яка філія обслуговує цю адресу.
function renderDeliveryMode() {
  const body = document.getElementById("mode-body");
  body.innerHTML = `
    <p>Введи адресу доставки — перевіримо, чи Сільпо туди доставляє, і меню підбереться під асортимент відповідної філії.</p>
    <input type="text" id="address-input" placeholder="напр. Київ, вулиця Хрещатик, 1" style="width:100%;margin-bottom:8px;padding:8px" />
    <button class="secondary" id="find-address-btn">Знайти адресу</button>
    <div id="address-results" style="margin-top:12px"></div>
    <button class="secondary" id="back-btn" style="margin-top:16px">← Назад</button>
  `;
  document.getElementById("back-btn").onclick = () => goTo(2);
  document.getElementById("find-address-btn").onclick = async () => {
    const query = document.getElementById("address-input").value.trim();
    const resultsEl = document.getElementById("address-results");
    if (!query) return;
    resultsEl.innerHTML = "<p>Шукаємо адресу...</p>";
    try {
      const { addresses } = await api("/api/address", {
        method: "POST",
        body: JSON.stringify({ query }),
      });
      if (!addresses || addresses.length === 0) {
        resultsEl.innerHTML = `<p style="color:#667066">Адресу не знайдено. Спробуй точніше — місто, вулиця, номер будинку.</p>`;
        return;
      }
      resultsEl.innerHTML = "";
      addresses.slice(0, 10).forEach((a) => {
        const el = document.createElement("div");
        el.className = "branch-option";
        el.innerHTML = `<strong>${a.address}</strong>`;
        el.onclick = () => selectDeliveryAddress(a);
        resultsEl.appendChild(el);
      });
    } catch (err) {
      resultsEl.innerHTML = `<p style="color:#c0392b">${err.message}</p>`;
    }
  };
}

async function selectDeliveryAddress(address) {
  const resultsEl = document.getElementById("address-results");
  resultsEl.innerHTML = "<p>Перевіряємо, чи доступна доставка на цю адресу...</p>";
  try {
    const { options } = await api(
      `/api/delivery-options?latitude=${address.latitude}&longitude=${address.longitude}`
    );
    const homeDelivery = (options || []).find((o) => o.deliveryType === "DeliveryHome" && o.branchId);
    if (!homeDelivery) {
      resultsEl.innerHTML = `<p style="color:#667066">За цією адресою доставка додому недоступна. Спробуй іншу адресу або обери самовивіз.</p>`;
      return;
    }
    resultsEl.innerHTML = `<p>✅ Доставка на цю адресу доступна.</p><button class="primary" id="confirm-delivery-btn">Далі →</button>`;
    document.getElementById("confirm-delivery-btn").onclick = async () => {
      try {
        state.branch = {
          branchId: homeDelivery.branchId,
          city: address.city,
          address: address.address,
          latitude: address.latitude,
          longitude: address.longitude,
          name: `Доставка на ${address.address}`,
        };
        state.deliveryType = "DeliveryHome";
        state.timeslot = await resolveTimeslot(homeDelivery.branchId, "DeliveryHome");
        goTo(4);
      } catch (err) {
        alert(err.message);
      }
    };
  } catch (err) {
    resultsEl.innerHTML = `<p style="color:#c0392b">${err.message}</p>`;
  }
}

// --- Крок 4: кількість прийомів їжі ---
function recommendMealsPerDay(targetCalories) {
  if (targetCalories > 3200) return 5;
  if (targetCalories > 2600) return 4;
  return 3;
}

function renderMealsCountStep() {
  const recommended = recommendMealsPerDay(state.nutrition.targetCalories);
  root.innerHTML = `
    <div class="card">
      <h2>День ${state.day} · Крок 4. Скільки разів на день їси?</h2>
      <p>Обрано філію: <strong>${branchLabel(state.branch)}</strong></p>
      <label>Кількість прийомів їжі (1-7)</label>
      <input type="number" id="mealsPerDay" min="1" max="7" value="${state.mealsPerDay}" />
      <div class="suggestion-box">
        <span>💡 При ${state.nutrition.targetCalories} ккал/день зазвичай найзручніше тримати режим на <strong>${recommended}</strong> прийомах їжі.</span>
        <button id="use-recommended-btn">Використати ${recommended}</button>
      </div>
      <button class="secondary" id="back-btn">← Назад</button>
      <button class="primary" id="next-btn">Згенерувати меню дня →</button>
    </div>
  `;
  document.getElementById("use-recommended-btn").onclick = () => {
    document.getElementById("mealsPerDay").value = recommended;
  };
  document.getElementById("back-btn").onclick = () => goTo(3);
  document.getElementById("next-btn").onclick = async () => {
    state.mealsPerDay = Number(document.getElementById("mealsPerDay").value);
    try {
      state.dailyPlan = await api("/api/mealplan", {
        method: "POST",
        body: JSON.stringify({
          targetCalories: state.nutrition.targetCalories,
          mealsPerDay: state.mealsPerDay,
          restrictions: state.restrictions,
          excludeIds: state.usedRecipeIds,
          cookingEffort: state.cookingEffort,
        }),
      });
      goTo(5);
    } catch (err) {
      alert(err.message);
    }
  };
}

const MEAL_LABELS = { breakfast: "Сніданок", lunch: "Обід", dinner: "Вечеря", snack: "Перекус" };
const DIFFICULTY_LABELS = { easy: "🟢 легко", medium: "🟡 середньо", hard: "🔴 складно" };

// --- Крок 5: меню дня + pantry ---
function renderMenuStep() {
  const { plan, totals } = state.dailyPlan;

  const recipesHtml = plan
    .map((item, idx) => {
      if (!item.recipe) {
        return `<div class="recipe-card"><em>Не знайшлось рецепту під ${MEAL_LABELS[item.slot]} (${item.targetCalories} ккал)</em></div>`;
      }
      const r = item.recipe;
      const ingredientsHtml = r.ingredients
        .map((ing, i) => {
          const fromLeftover = state.pantryFromLeftovers.some(
            (name) => name.toLowerCase().trim() === ing.name.toLowerCase().trim()
          );
          const checkedAttr = fromLeftover ? "checked" : "";
          const leftoverNote = fromLeftover
            ? ` <span style="color:#2e7d32">(залишок з учора — вже позначено)</span>`
            : "";
          return `
        <div class="ingredient-check">
          <input type="checkbox" data-ingredient="${ing.name}" id="pantry-${idx}-${i}" ${checkedAttr} />
          <label for="pantry-${idx}-${i}" style="margin:0;font-weight:400;">${ing.name} — ${ing.qty} ${ing.unit} <span style="color:#999">(вже є вдома?)</span>${leftoverNote}</label>
        </div>`;
        })
        .join("");

      return `
        <div class="recipe-card">
          <h3>${MEAL_LABELS[item.slot]}: ${r.name}</h3>
          <div class="recipe-meta">${r.calories} ккал · Б${r.proteinG} / Ж${r.fatG} / В${r.carbsG}
            ${r.prepTimeMin ? ` · ⏱ ~${r.prepTimeMin} хв` : ""}
            ${r.difficulty ? ` · ${DIFFICULTY_LABELS[r.difficulty] || r.difficulty}` : ""}
          </div>
          <div class="ingredient-list">${ingredientsHtml}</div>
          <ol class="recipe-steps">${r.steps.map((s) => `<li>${s}</li>`).join("")}</ol>
        </div>`;
    })
    .join("");

  root.innerHTML = `
    <div class="card">
      <h2>День ${state.day} · Крок 5. Меню на сьогодні</h2>
      <p>Разом: <strong>${totals.calories} ккал</strong> · Б${totals.proteinG} / Ж${totals.fatG} / В${totals.carbsG}</p>
      <p>Познач інгредієнти, які вже маєш вдома (pantry) — їх не додамо в кошик.</p>
      ${recipesHtml}
      <button class="secondary" id="back-btn">← Назад</button>
      <button class="primary" id="next-btn">Сформувати список покупок →</button>
    </div>
  `;

  document.getElementById("back-btn").onclick = () => goTo(4);
  document.getElementById("next-btn").onclick = async () => {
    const pantryItems = Array.from(document.querySelectorAll("[data-ingredient]"))
      .filter((el) => el.checked)
      .map((el) => el.dataset.ingredient);

    try {
      const { shoppingList } = await api("/api/shopping-list", {
        method: "POST",
        body: JSON.stringify({ dailyPlan: state.dailyPlan, pantryItems }),
      });
      state.shoppingList = shoppingList;
      goTo(6);
    } catch (err) {
      alert(err.message);
    }
  };
}

// --- Крок 6: підтвердження списку покупок + побудова кошика ---
function renderShoppingListStep() {
  const itemsHtml = state.shoppingList
    .map(
      (i) => `
      <div class="shopping-item">
        <span class="item-name">🛒 ${i.name}</span>
        <span class="item-qty">${i.qty} ${i.unit}</span>
      </div>`
    )
    .join("");

  root.innerHTML = `
    <div class="card">
      <h2>День ${state.day} · Крок 6. Список покупок</h2>
      <p style="color:var(--muted);margin-top:-6px">Філія: <strong>${branchLabel(state.branch)}</strong> · ${state.shoppingList.length} позицій</p>
      ${itemsHtml || "<p>Список порожній — все вже є вдома 🎉</p>"}
      <button class="secondary" id="back-btn">← Назад</button>
      <button class="primary" id="next-btn">Знайти товари й сформувати кошик →</button>
    </div>
  `;

  document.getElementById("back-btn").onclick = () => goTo(5);
  document.getElementById("next-btn").onclick = async () => {
    document.getElementById("next-btn").disabled = true;
    document.getElementById("next-btn").textContent = "Шукаємо товари в філії...";
    try {
      state.cartResult = await api("/api/cart", {
        method: "POST",
        body: JSON.stringify({
          branchId: state.branch.branchId,
          deliveryType: state.deliveryType,
          timeslot: state.timeslot,
          shoppingList: state.shoppingList,
          branch: state.branch,
        }),
      });
      goTo(7);
    } catch (err) {
      alert(err.message);
      document.getElementById("next-btn").disabled = false;
      document.getElementById("next-btn").textContent = "Знайти товари й сформувати кошик →";
    }
  };
}

// --- Крок 7: кошик + checkout ---
function renderCartStep() {
  const { cart, checkoutWebLink, checkoutMobileLink, loyalty, matched, replaced, missing } = state.cartResult;

const lineCost = (p) => p.price * (p.purchaseQuantity || 1);

  const matchedHtml = matched
    .map((p) => {
      const qtyNote = p.purchaseQuantity && p.purchaseQuantity !== 1 ? ` ×${p.purchaseQuantity}` : "";
      const leftoverNote = p.leftoverAmount
        ? `<br/><span style="color:${p.perishable ? "#c0392b" : "#667066"};font-size:0.9em">
            залишиться ~${p.leftoverAmount}${p.leftoverUnit} — ${p.perishable ? "швидко псується, використай найближчим часом" : "можна зберігати довше"}
          </span>`
        : "";
      return `<div class="product-row">${p.requestedName} → ${p.name}${qtyNote} — ${Math.round(lineCost(p))} UAH${leftoverNote}</div>`;
    })
    .join("");
  const replacedHtml = replaced
    .map((r) => `<div class="product-row">🔁 ${r.original} замінено на: ${r.replacement.name} — ${r.replacement.price} UAH</div>`)
    .join("");
  const missingHtml = missing.map((m) => `<span class="missing-tag">${m} — не знайдено</span>`).join("");

  const dailyCost = state.dailyPlan.plan.length
    ? matched.reduce((s, p) => s + lineCost(p), 0) + replaced.reduce((s, r) => s + r.replacement.price, 0)
    : 0;
  const cartTotal = cart?.calculation?.total ?? cart?.calculation?.productsTotal;
  const budget = state.budgetUAH;
  const overBudget = budget && dailyCost > budget;
  const budgetHtml = budget
    ? `<div class="summary-total" style="${overBudget ? "color:#c0392b" : "color:#2e7d32"}">
        <span>Бюджет на день</span>
        <span>${budget} ₴ ${overBudget ? `(перевищено на ${Math.round(dailyCost - budget)} ₴)` : "(укладається)"}</span>
      </div>`
    : "";

  root.innerHTML = `
    <div class="card">
      <h2>День ${state.day} · Крок 7. Кошик готовий 🛒</h2>
      <h3>Знайдені товари</h3>
      ${matchedHtml || "<p>—</p>"}
      ${replaced.length ? `<h3>Заміни</h3>${replacedHtml}` : ""}
      ${missing.length ? `<h3>Не знайдено в цій філії</h3>${missingHtml}` : ""}

      <div class="summary-total"><span>Вартість денного раціону (орієнтовно)</span><span>${dailyCost} ₴</span></div>
      <div class="summary-total"><span>Загальна вартість кошика</span><span>${cartTotal ?? "—"} UAH</span></div>
      ${budgetHtml}

      ${loyalty?.bonusAvailable ? `<p>💰 Доступно ${loyalty.bonusAvailable} балабонусів — можна застосувати на checkout.</p>` : ""}

      <div>
        ${checkoutWebLink ? `<a class="checkout-link" href="${checkoutWebLink}" target="_blank">Оформити на сайті</a>` : ""}
        ${checkoutMobileLink ? `<a class="checkout-link" href="${checkoutMobileLink}">Оформити в застосунку</a>` : ""}
        ${!checkoutWebLink && !checkoutMobileLink ? `<p style="color:#667066">Посилання на checkout з'явиться, коли в кошику будуть товари без помилок наявності.</p>` : ""}
      </div>

      <button class="primary" id="next-day-btn">Спланувати день ${state.day + 1} →</button>
      <button class="secondary" id="restart-btn">Почати заново</button>
    </div>
  `;

  document.getElementById("next-day-btn").onclick = async () => {
    const btn = document.getElementById("next-day-btn");
    btn.disabled = true;
    btn.textContent = "Готуємо наступний день...";
    try {
      // Залишки з учора (з leftoverAmount>0) стають "вже є вдома" на завтра —
      // не купуємо той самий інгредієнт двічі, якщо він ще не з'їдений.
      state.pantryFromLeftovers = matched.filter((p) => p.leftoverAmount > 0).map((p) => p.requestedName);
      // Рецепти, використані сьогодні, виключаємо із завтрашнього підбору для різноманіття.
      state.usedRecipeIds.push(
        ...state.dailyPlan.plan.filter((item) => item.recipe).map((item) => item.recipe.id)
      );
      state.day += 1;
      state.dailyPlan = null;
      state.shoppingList = null;
      state.cartResult = null;
      state.pantryChecked = new Set();
      // Таймслот був на конкретну дату/час учорашнього походу — на новий день
      // потрібен свіжий, тож перезапитуємо його для тієї ж філії/типу отримання.
      state.timeslot = await resolveTimeslot(state.branch.branchId, state.deliveryType);
      goTo(4);
    } catch (err) {
      alert(err.message);
      btn.disabled = false;
      btn.textContent = `Спланувати день ${state.day + 1} →`;
    }
  };

  document.getElementById("restart-btn").onclick = () => {
    Object.assign(state, {
      step: 1,
      profile: null,
      nutrition: null,
      branch: null,
      timeslot: null,
      mealsPerDay: 3,
      dailyPlan: null,
      shoppingList: null,
      cartResult: null,
      day: 1,
      usedRecipeIds: [],
      pantryFromLeftovers: [],
    });
    render();
  };
}

function render() {
  renderStepper();
  if (state.step === 1) renderProfileStep();
  else if (state.step === 2) renderNutritionStep();
  else if (state.step === 3) renderBranchStep();
  else if (state.step === 4) renderMealsCountStep();
  else if (state.step === 5) renderMenuStep();
  else if (state.step === 6) renderShoppingListStep();
  else if (state.step === 7) renderCartStep();
}

loadMode();
render();
