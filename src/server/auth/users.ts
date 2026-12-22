import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { profiles, users, type Profile, type User } from "../db/schema";
import type { Diet } from "../domain/dietary";
import { CITY_CENTROIDS, haversineKm, type City } from "../domain/geo";
import { hashPassword } from "./password";

export type NewProfile = {
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
  city: City;
  addressLine?: string;
  lat?: number;
  lng?: number;
};

// A delivery address must be in the user's city; 40 km covers every restaurant.
const MAX_KM_FROM_CITY_CENTRE = 40;

export class AddressOutsideCityError extends Error {}
export class EmailTakenError extends Error {}

/** Address fields for a profile. Without coordinates we use the city centre. */
function resolveAddress(p: Pick<NewProfile, "city" | "addressLine" | "lat" | "lng">) {
  const centre = CITY_CENTROIDS[p.city];
  const lat = p.lat ?? centre.lat;
  const lng = p.lng ?? centre.lng;
  if (haversineKm(centre, { lat, lng }) > MAX_KM_FROM_CITY_CENTRE) {
    throw new AddressOutsideCityError(`That location is more than ${MAX_KM_FROM_CITY_CENTRE} km from ${p.city}.`);
  }
  return { addressLine: p.addressLine || `${p.city} city centre`, lat, lng };
}

export async function createUser(
  db: Db,
  account: { name: string; email: string; password: string | null; isEval?: boolean },
  profile: NewProfile,
): Promise<{ user: User; profile: Profile }> {
  const passwordHash = account.password ? await hashPassword(account.password) : null;
  const address = resolveAddress(profile);

  return db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, account.email));
    if (existing) throw new EmailTakenError("An account with this email already exists.");

    const [user] = await tx
      .insert(users)
      .values({ name: account.name, email: account.email, passwordHash, isEval: account.isEval ?? false })
      .returning();
    const [prof] = await tx
      .insert(profiles)
      .values({
        userId: user.id,
        diet: profile.diet,
        allergens: profile.allergens,
        defaultBudget: profile.defaultBudget,
        city: profile.city,
        ...address,
      })
      .returning();
    return { user, profile: prof };
  });
}

/** A throwaway user for automated tests: no password, address at the city centre. */
export async function createEvalUser(db: Db, profile: NewProfile) {
  const id = randomBytes(6).toString("hex");
  return createUser(
    db,
    { name: `Eval user ${id}`, email: `eval+${id}@eval.twiggy.local`, password: null, isEval: true },
    profile,
  );
}

export async function updateProfile(db: Db, current: Profile, patch: Partial<NewProfile>): Promise<Profile> {
  const city = patch.city ?? (current.city as City);
  const cityChanged = city !== current.city;
  // Moving city without new coordinates resets the address to the new city centre.
  const address = resolveAddress({
    city,
    addressLine: patch.addressLine ?? (cityChanged ? undefined : current.addressLine),
    lat: patch.lat ?? (cityChanged ? undefined : current.lat),
    lng: patch.lng ?? (cityChanged ? undefined : current.lng),
  });

  const [updated] = await db
    .update(profiles)
    .set({
      diet: patch.diet ?? current.diet,
      allergens: patch.allergens ?? current.allergens,
      defaultBudget: patch.defaultBudget ?? current.defaultBudget,
      city,
      ...address,
      updatedAt: new Date(),
    })
    .where(eq(profiles.userId, current.userId))
    .returning();
  return updated;
}

/** The JSON shape every endpoint uses for "who am I". Never includes the password hash. */
export function toPublic(user: User, profile: Profile) {
  return {
    user: { id: user.id, name: user.name, email: user.email, is_eval: user.isEval },
    profile: {
      diet: profile.diet,
      allergens: profile.allergens,
      default_budget: profile.defaultBudget,
      city: profile.city,
      address_line: profile.addressLine,
      lat: profile.lat,
      lng: profile.lng,
    },
  };
}
