import { describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as evalToken } from "@/app/api/eval/token/route";
import { GET as me } from "@/app/api/me/route";
import { CITY_CENTROIDS } from "@/server/domain/geo";

// The graders' contract: POST /api/eval/token {diet, allergens, city, budget} → {"token": "..."},
// and that token must work as an MCP bearer token for a fresh user with that profile.

const post = (body: unknown) =>
  evalToken(
    new Request("http://localhost:3000/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const whoAmI = (token: string) =>
  me(new Request("http://localhost:3000/api/me", { headers: { authorization: `Bearer ${token}` } }));

describe("POST /api/eval/token", () => {
  it("accepts the exact contract body and returns a working bearer token", async () => {
    const res = await post({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.token).toBe("string");
    expect(body.token).toMatch(/^tgm_/);
    expect(body.mcp_url).toBe("http://localhost:3000/mcp");

    const who = await whoAmI(body.token);
    expect(who.status).toBe(200);
    const { user, profile } = await who.json();
    expect(user.is_eval).toBe(true);
    expect(profile).toEqual({
      diet: "veg",
      allergens: ["peanut"],
      default_budget: 500,
      city: "Bengaluru",
      address_line: "Bengaluru city centre",
      lat: CITY_CENTROIDS.Bengaluru.lat,
      lng: CITY_CENTROIDS.Bengaluru.lng,
    });
  });

  it.each(["veg", "jain", "eggetarian", "nonveg"])("accepts diet %s", async (diet) => {
    const res = await post({ diet, allergens: [], city: "Mumbai", budget: 300 });
    expect(res.status).toBe(200);
    expect((await res.json()).profile.diet).toBe(diet);
  });

  it("is lenient: aliases are normalised and allergens/budget are optional", async () => {
    const res = await post({ diet: "non-veg", allergens: ["Peanuts", "nuts", "prawns"], city: "bangalore" });
    expect(res.status).toBe(200);
    expect((await res.json()).profile).toMatchObject({
      diet: "nonveg",
      allergens: ["peanut", "shellfish", "tree_nut"],
      city: "Bengaluru",
      default_budget: 500,
    });

    const minimal = await post({ diet: "jain", city: "Delhi" });
    expect(minimal.status).toBe(200);
  });

  it("creates a fresh user on every call", async () => {
    const body = { diet: "veg", allergens: [], city: "Pune", budget: 500 };
    const a = await (await post(body)).json();
    const b = await (await post(body)).json();
    expect(a.user_id).not.toBe(b.user_id);
    expect(a.token).not.toBe(b.token);
  });

  it("explains bad input instead of failing silently", async () => {
    const badCity = await post({ diet: "veg", city: "Atlantis" });
    expect(badCity.status).toBe(400);
    expect((await badCity.json()).error.message).toMatch(/Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune/);

    expect((await post({ city: "Pune" })).status).toBe(400); // diet missing
    const notJson = await post("{oops");
    expect(notJson.status).toBe(400);
    expect((await notJson.json()).error.code).toBe("INVALID_JSON");
  });

  it("eval users have no password, so they can never log in through the web form", async () => {
    const { profile, user_id } = await (await post({ diet: "veg", city: "Chennai" })).json();
    expect(profile.city).toBe("Chennai");
    expect(user_id).toBeTruthy();
    const res = await login(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "eval+x@eval.twiggy.local", password: "anything-at-all" }),
      }),
    );
    expect(res.status).toBe(401);
  });
});
