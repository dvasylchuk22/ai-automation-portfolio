// MCP-клієнт для https://mcp.silpo.ua/mcp
//
// Реалізує OAuth 2.1 + PKCE + Dynamic Client Registration за офіційною специфікацією MCP «Сільпо»:
//   - server_url для Protected Resource Metadata МАЄ включати повний шлях /mcp
//     (інакше RFC 8707 resource не збігається з PRM і сервер відхилить токен).
//   - token_endpoint_auth_method: "none" при DCR (публічний клієнт, PKCE замість client secret).
//
// Режими:
//   MCP_MODE=real  — повний OAuth-флоу проти живого сервера Сільпо (потрібен браузерний логін).
//   MCP_MODE=mock  — локальні фікстури, щоб демо/флоу можна було тестувати без живого акаунта.
//
// Токени зберігаються в tokens.json (у .gitignore, ніколи не комітиться).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const fetch = require("node-fetch");

const TOKENS_PATH = path.join(__dirname, "..", "tokens.json");
const MOCK_DATA_PATH = path.join(__dirname, "..", "data", "mock-silpo.json");

function getMode() {
  return (process.env.MCP_MODE || "mock").toLowerCase();
}

function base64url(buf) {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function generatePkcePair() {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(
    crypto.createHash("sha256").update(verifier).digest()
  );
  return { verifier, challenge };
}

function loadTokens() {
  if (!fs.existsSync(TOKENS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(TOKENS_PATH, "utf-8"));
  } catch {
    return null;
  }
}

function saveTokens(tokens) {
  fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2), "utf-8");
}

// Мок-товари: детерміновано генеруємо "знайдений" товар на кожен запитаний інгредієнт,
// щоб можна було прогнати повний флоу пошук->кошик->checkout без живого MCP-логіну.
const MOCK_DYNAMIC_TOOLS = {
  // Форма відповіді дзеркалить реальний silpo_find_products_batch
  // ({queries:[{query, products:[...]}]}), щоб решта коду не знала різниці mock/real.
  silpo_find_products_batch: (args) => {
    const names = args?.products || [];
    const queries = names.map((name, idx) => {
      const basePrice = 25 + ((name.length * 7) % 180);
      const found = idx % 11 !== 10; // ~90% товарів "знаходяться" у філії
      return {
        query: name,
        totalFound: found ? 1 : 0,
        products: found
          ? [
              {
                id: `mock-product-${idx}-${name.replace(/\s+/g, "-").toLowerCase()}`,
                name,
                slug: name.replace(/\s+/g, "-").toLowerCase(),
                price: basePrice,
                displayPrice: basePrice,
                oldPrice: null,
                stock: 10,
                available: true,
                companyId: "mock-company",
                branchId: args.branchId,
              },
            ]
          : [],
      };
    });
    return { success: true, summary: `Found products for ${queries.length} queries`, queries };
  },

  silpo_add_or_update_cart_products: (args) => ({
    success: true,
    summary: `Додано ${args?.products?.length || 0} товар(ів) у кошик`,
    shoppingCartId: args?.shoppingCartId || "mock-cart-1111-2222-3333",
  }),
};

class SilpoMcpClient {
  constructor({ mcpUrl, appBaseUrl } = {}) {
    this.mcpUrl = mcpUrl || process.env.SILPO_MCP_URL || "https://mcp.silpo.ua/mcp";
    this.appBaseUrl = appBaseUrl || process.env.APP_BASE_URL || "http://localhost:3000";
    this.mode = getMode();
    this._rpcId = 0;
  }

  // --- OAuth: крок 1 — метадані та динамічна реєстрація клієнта ---
  async discoverOAuthServer() {
    // server_url резолвиться відносно повного /mcp шляху, не голого домену.
    const wellKnownUrl = new URL("/.well-known/oauth-authorization-server", this.mcpUrl).toString();
    const res = await fetch(wellKnownUrl);
    if (!res.ok) {
      throw new Error(`Не вдалось отримати OAuth metadata: ${res.status}`);
    }
    return res.json();
  }

  async registerClient(oauthMetadata) {
    const res = await fetch(oauthMetadata.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "silpo-health-assistant",
        redirect_uris: [`${this.appBaseUrl}/auth/callback`],
        token_endpoint_auth_method: "none", // публічний клієнт з PKCE — без client secret
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    });
    if (!res.ok) {
      throw new Error(`Dynamic Client Registration provalilась: ${res.status}`);
    }
    return res.json();
  }

  // Крок 2: побудувати URL авторизації (гість відкриває його в браузері сам).
  buildAuthorizationUrl(oauthMetadata, clientRegistration) {
    const { verifier, challenge } = generatePkcePair();
    const state = base64url(crypto.randomBytes(16));

    const url = new URL(oauthMetadata.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientRegistration.client_id);
    url.searchParams.set("redirect_uri", `${this.appBaseUrl}/auth/callback`);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("state", state);
    // RFC 8707 resource indicator — повний /mcp шлях, не голий домен.
    url.searchParams.set("resource", this.mcpUrl);

    return { authorizationUrl: url.toString(), pkceVerifier: verifier, state };
  }

  // Крок 3: обмін authorization code на токен (викликається у /auth/callback хендлері).
  async exchangeCodeForToken({ oauthMetadata, clientRegistration, code, pkceVerifier }) {
    const res = await fetch(oauthMetadata.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: `${this.appBaseUrl}/auth/callback`,
        client_id: clientRegistration.client_id,
        code_verifier: pkceVerifier,
        resource: this.mcpUrl,
      }),
    });
    if (!res.ok) {
      throw new Error(`Token exchange provalivsya: ${res.status}`);
    }
    const tokens = await res.json();
    saveTokens(tokens);
    return tokens;
  }

  async refreshAccessToken(oauthMetadata, clientRegistration) {
    const current = loadTokens();
    if (!current?.refresh_token) throw new Error("Немає refresh_token");

    const res = await fetch(oauthMetadata.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: current.refresh_token,
        client_id: clientRegistration.client_id,
        resource: this.mcpUrl,
      }),
    });
    if (!res.ok) throw new Error(`Refresh provalivsya: ${res.status}`);
    const tokens = await res.json();
    saveTokens(tokens);
    return tokens;
  }

  // --- Виклик MCP tool через JSON-RPC (Streamable HTTP) ---
  async callTool(name, args) {
    if (this.mode === "mock") {
      return this._callMockTool(name, args);
    }

    const tokens = loadTokens();
    if (!tokens?.access_token) {
      throw new Error(
        "Немає активного MCP-токена. Пройди OAuth-флоу через GET /auth/login, або постав MCP_MODE=mock для тестування без логіну."
      );
    }

    this._rpcId += 1;
    const res = await fetch(this.mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: this._rpcId,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });

    if (res.status === 401) {
      throw new Error("MCP-токен протух (401). Потрібен повторний логін через /auth/login.");
    }
    if (!res.ok) {
      throw new Error(`MCP tool call ${name} повернув ${res.status}`);
    }

    const json = await res.json();
    if (json.error) {
      throw new Error(`MCP error [${name}]: ${json.error.message || JSON.stringify(json.error)}`);
    }
    return this._unwrapToolResult(name, json.result);
  }

  // tools/call повертає результат у стандартному MCP content-конверті
  // ({content:[{type:"text", text:"<JSON-рядок>"}]}), а не сирий JSON —
  // на відміну від mock-режиму, який віддає розпарсений об'єкт напряму.
  // Розпаковуємо тут один раз, щоб решта коду (server.js, cartBuilder.js,
  // public/app.js) не знала про різницю між mock і real.
  _unwrapToolResult(name, result) {
    if (result?.isError) {
      const message = result.content?.[0]?.text || `MCP tool ${name} повернув помилку`;
      throw new Error(`MCP error [${name}]: ${message}`);
    }
    const textPart = result?.content?.find((c) => c.type === "text");
    if (!textPart) return result;
    try {
      return JSON.parse(textPart.text);
    } catch {
      return textPart.text;
    }
  }

  _callMockTool(name, args) {
    const dynamicHandler = MOCK_DYNAMIC_TOOLS[name];
    if (dynamicHandler) return dynamicHandler(args, this);

    const mock = JSON.parse(fs.readFileSync(MOCK_DATA_PATH, "utf-8"));
    const handler = mock[name];
    if (!handler) {
      throw new Error(`Немає mock-фікстури для tool "${name}". Додай її в data/mock-silpo.json.`);
    }
    return handler;
  }
}

module.exports = { SilpoMcpClient, loadTokens, saveTokens, generatePkcePair };
