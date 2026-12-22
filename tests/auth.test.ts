import { describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as signup } from "@/app/api/auth/signup/route";
import { PUT as putProfile } from "@/app/api/me/profile/route";
import { GET as me } from "@/app/api/me/route";
import * as tokens from "@/app/api/me/tokens/route";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { CITY_CENTROIDS } from "@/server/domain/geo";

const BASE = "http://localhost:3000";

function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** "twiggy_session=tgs_...; Path=/; HttpOnly" → "twiggy_session=tgs_..." */
const sessionCookie = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];

let n = 0;
const newAccount = () => ({
  name: "Asha",
  email: `asha${++n}@example.com`,
  password: "correct horse battery",
  city: "bangalore",
  diet: "Vegetarian",
  allergens: ["Peanuts", "milk"],
  default_budget: 400,
});

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const hash = await hashPassword("s3cret-pass");
    expect(hash).not.toContain("s3cret-pass");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("s3cret-pass", hash)).toBe(true);
    expect(await verifyPassword("wrong-pass", hash)).toBe(false);
    expect(await hashPassword("s3cret-pass")).not.toBe(hash); // random salt
  });
});

describe("signup, login, me, logout", () => {
  it("signs up with normalised profile values and a secure session cookie", async () => {
    const res = await signup(request("POST", "/api/auth/signup", newAccount()));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.profile).toMatchObject({
      city: "Bengaluru",
      diet: "veg",
      allergens: ["dairy", "peanut"],
      default_budget: 400,
      lat: CITY_CENTROIDS.Bengaluru.lat,
    });
    expect(body.user).not.toHaveProperty("password_hash");
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(res.headers.get("set-cookie")).toMatch(/SameSite=lax/i);

    const who = await me(request("GET", "/api/me", undefined, { cookie: sessionCookie(res) }));
    expect(who.status).toBe(200);
    expect((await who.json()).user.email).toBe(body.user.email);
  });

  it("rejects a duplicate email and bad input with clear errors", async () => {
    const account = newAccount();
    await signup(request("POST", "/api/auth/signup", account));
    const dup = await signup(request("POST", "/api/auth/signup", { ...account, email: account.email.toUpperCase() }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.code).toBe("EMAIL_TAKEN");

    const bad = await signup(request("POST", "/api/auth/signup", { ...newAccount(), city: "Kolkata", password: "short" }));
    expect(bad.status).toBe(400);
    const err = (await bad.json()).error;
    expect(err.code).toBe("INVALID_INPUT");
    expect(err.issues.map((i: { field: string }) => i.field).sort()).toEqual(["city", "password"]);
  });

  it("logs in only with the right password, with the same error for unknown emails", async () => {
    const account = newAccount();
    await signup(request("POST", "/api/auth/signup", account));

    const wrong = await login(request("POST", "/api/auth/login", { email: account.email, password: "nope-nope" }));
    const unknown = await login(request("POST", "/api/auth/login", { email: "ghost@example.com", password: "nope-nope" }));
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect((await wrong.json()).error).toEqual((await unknown.json()).error);

    const ok = await login(request("POST", "/api/auth/login", { email: account.email, password: account.password }));
    expect(ok.status).toBe(200);
    expect(sessionCookie(ok)).toMatch(/^twiggy_session=tgs_/);
  });

  it("logout revokes the session, so the old cookie stops working", async () => {
    const res = await signup(request("POST", "/api/auth/signup", newAccount()));
    const cookie = sessionCookie(res);
    expect((await me(request("GET", "/api/me", undefined, { cookie }))).status).toBe(200);
    await logout(request("POST", "/api/auth/logout", undefined, { cookie }));
    expect((await me(request("GET", "/api/me", undefined, { cookie }))).status).toBe(401);
  });

  it("returns 401 without credentials or with a made-up token", async () => {
    expect((await me(request("GET", "/api/me"))).status).toBe(401);
    expect((await me(request("GET", "/api/me", undefined, { authorization: "Bearer tgm_fake" }))).status).toBe(401);
  });
});

describe("profile updates", () => {
  it("moves the address to the new city's centre when only the city changes", async () => {
    const res = await signup(request("POST", "/api/auth/signup", newAccount()));
    const cookie = sessionCookie(res);
    const upd = await putProfile(request("PUT", "/api/me/profile", { city: "Pune", allergens: ["nuts"] }, { cookie }));
    expect(upd.status).toBe(200);
    expect((await upd.json()).profile).toMatchObject({
      city: "Pune",
      allergens: ["peanut", "tree_nut"],
      lat: CITY_CENTROIDS.Pune.lat,
      lng: CITY_CENTROIDS.Pune.lng,
      diet: "veg", // untouched fields stay
    });
  });

  it("accepts the eval contract's 'budget' as an alias for default_budget", async () => {
    const res = await signup(request("POST", "/api/auth/signup", newAccount()));
    const upd = await putProfile(request("PUT", "/api/me/profile", { budget: 800 }, { cookie: sessionCookie(res) }));
    expect(upd.status).toBe(200);
    expect((await upd.json()).profile.default_budget).toBe(800);
  });

  it("refuses an address far outside the user's city", async () => {
    const res = await signup(request("POST", "/api/auth/signup", newAccount()));
    const upd = await putProfile(
      request("PUT", "/api/me/profile", { lat: 19.07, lng: 72.87 }, { cookie: sessionCookie(res) }), // Mumbai
    );
    expect(upd.status).toBe(400);
    expect((await upd.json()).error.code).toBe("ADDRESS_OUTSIDE_CITY");
  });
});

describe("personal MCP tokens (/api/me/tokens)", () => {
  it("only a browser session can mint them; a minted token works and can be revoked", async () => {
    const cookie = sessionCookie(await signup(request("POST", "/api/auth/signup", newAccount())));
    const created = await tokens.POST(request("POST", "/api/me/tokens", { label: "Cursor" }, { cookie }));
    expect(created.status).toBe(201);
    const { token } = await created.json();
    expect(token.startsWith("tgm_")).toBe(true);

    // The MCP token authenticates API calls but cannot mint more tokens.
    const bearer = { authorization: `Bearer ${token}` };
    expect((await me(request("GET", "/api/me", undefined, bearer))).status).toBe(200);
    const denied = await tokens.POST(request("POST", "/api/me/tokens", {}, bearer));
    expect(denied.status).toBe(403);
    expect((await denied.json()).error.code).toBe("SESSION_REQUIRED");

    const list = await (await tokens.GET(request("GET", "/api/me/tokens", undefined, { cookie }))).json();
    expect(list.tokens).toHaveLength(1);
    expect(list.tokens[0]).toMatchObject({ label: "Cursor", revoked: false });
    expect(JSON.stringify(list)).not.toContain(token); // secret never listed

    const revoked = await tokens.DELETE(request("DELETE", `/api/me/tokens?id=${list.tokens[0].id}`, undefined, { cookie }));
    expect(revoked.status).toBe(200);
    expect((await me(request("GET", "/api/me", undefined, bearer))).status).toBe(401);
  });
});
