import {
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// ---------- enums ----------

export const dietEnum = pgEnum("diet", ["veg", "eggetarian", "jain", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
// One table holds both kinds of credentials: browser sessions (cookie) and
// MCP / API bearer tokens. Both are random strings stored only as a SHA-256 hash.
export const tokenKindEnum = pgEnum("token_kind", ["session", "mcp"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------- users and auth ----------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(), // stored lower-cased
  passwordHash: text("password_hash"), // null for eval users created by /api/eval/token
  name: text("name").notNull(),
  isEval: boolean("is_eval").notNull().default(false),
  createdAt: createdAt(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  diet: dietEnum("diet").notNull(),
  allergens: text("allergens").array().notNull().default([]),
  defaultBudget: integer("default_budget").notNull().default(500),
  city: text("city").notNull(),
  addressLine: text("address_line").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: tokenKindEnum("kind").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label"),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId)],
);

// ---------- catalogue (seeded from data/*.json, ids kept as-is) ----------

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // "R001"
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    descriptionRaw: text("description_raw").notNull(), // exactly as in the dataset, for audit
    descriptionSafe: text("description_safe").notNull(), // instruction-like sentences removed
    injectionFlag: boolean("injection_flag").notNull().default(false),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(), // "10:00-23:00" or "18:00-02:00"
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurants_city_idx").on(t.city)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // "D0001"
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(), // "Rava Upma (Large)"
    baseName: text("base_name").notNull(), // "Rava Upma"
    variant: text("variant"), // "Large" | "Combo" | "Regular" | "Special" | null
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(), // 0-5 in the data (README says 1-5)
    allergens: text("allergens").array().notNull().default([]),
    price: integer("price").notNull(), // rupees
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
    course: text("course").notNull(), // from data/dish_tags.json
    tags: text("tags").array().notNull().default([]),
  },
  (t) => [index("dishes_restaurant_idx").on(t.restaurantId)],
);

// ---------- carts and orders (used from Day 2) ----------

export const carts = pgTable("carts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .unique() // one active cart per user
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  version: integer("version").notNull().default(0), // bumped on every change
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.cartId, t.dishId] })],
);

export type OrderLine = { dishId: string; name: string; quantity: number; unitPrice: number };

// A preview is what preview_order returns. Its id is the confirmation id that
// place_order must present: single use, short-lived, tied to this user and cart.
export const orderPreviews = pgTable(
  "order_previews",
  {
    id: text("id").primaryKey(), // "cf_..." confirmation id
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    cartHash: text("cart_hash").notNull(),
    items: jsonb("items").$type<OrderLine[]>().notNull(),
    subtotal: integer("subtotal").notNull(),
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    highValue: boolean("high_value").notNull(),
    reconfirmState: text("reconfirm_state").notNull().default("none"), // none | required | acknowledged
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("order_previews_user_idx").on(t.userId)],
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(), // "ord_..."
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    confirmationId: text("confirmation_id").notNull().unique(),
    items: jsonb("items").$type<OrderLine[]>().notNull(),
    subtotal: integer("subtotal").notNull(),
    total: integer("total").notNull(),
    deliveryAddress: text("delivery_address").notNull(), // snapshot of the profile address
    deliveryLat: doublePrecision("delivery_lat").notNull(),
    deliveryLng: doublePrecision("delivery_lng").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    travelMinutes: integer("travel_minutes").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
  },
  (t) => [index("orders_user_idx").on(t.userId)],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId)],
);

// Every tool call (MCP, Genie or eval) is logged here: traces, metrics, debugging.
export const toolCalls = pgTable(
  "tool_calls",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    source: text("source").notNull(), // mcp | genie | eval
    tool: text("tool").notNull(),
    args: jsonb("args"),
    resultCode: text("result_code").notNull(), // ok | ERROR_CODE
    latencyMs: integer("latency_ms").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("tool_calls_user_idx").on(t.userId)],
);

// ---------- Genie chat ----------

// One row per conversation. `state` is Genie's working memory (pending
// confirmation, constraints the user stated in chat, last dish talked about,
// clarifying questions used); `messages` is the short text history sent to the LLM.
export const genieSessions = pgTable(
  "genie_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
    messages: jsonb("messages").$type<{ role: "user" | "assistant"; content: string }[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("genie_sessions_user_idx").on(t.userId)],
);

export type User = typeof users.$inferSelect;
export type Profile = typeof profiles.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
