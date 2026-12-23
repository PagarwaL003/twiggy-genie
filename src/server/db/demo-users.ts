import { createUser, EmailTakenError, type NewProfile } from "../auth/users";
import { addToCart } from "../domain/cart";
import { placeOrder, previewOrder } from "../domain/orders";
import type { Db } from "./client";

// Demo logins for reviewers, listed in the README. The password is public on purpose:
// these accounts hold no real data. Running this again skips accounts that exist.
export const DEMO_PASSWORD = "twiggy-demo-2026";

const DEMO_USERS: { name: string; email: string; profile: NewProfile; firstOrder?: string }[] = [
  { name: "Asha (veg, peanut allergy)", email: "veg@demo.twiggy", profile: { diet: "veg", allergens: ["peanut"], defaultBudget: 500, city: "Bengaluru" } },
  { name: "Jinal (jain, gluten-free)", email: "jain@demo.twiggy", profile: { diet: "jain", allergens: ["gluten"], defaultBudget: 400, city: "Mumbai" } },
  // Has one past order (Chettinad Chicken from R001) so "order again" and tracking have data.
  { name: "Rohan (non-veg)", email: "nonveg@demo.twiggy", profile: { diet: "nonveg", allergens: [], defaultBudget: 800, city: "Bengaluru" }, firstOrder: "D0002" },
];

export async function seedDemoUsers(db: Db): Promise<string[]> {
  const created: string[] = [];
  for (const u of DEMO_USERS) {
    try {
      const { user, profile } = await createUser(db, { name: u.name, email: u.email, password: DEMO_PASSWORD }, u.profile);
      if (u.firstOrder) {
        const shopper = { userId: user.id, profile };
        await addToCart(db, shopper, { dish_id: u.firstOrder });
        const preview = await previewOrder(db, shopper);
        await placeOrder(db, shopper, preview.confirmation_id);
      }
      created.push(u.email);
    } catch (err) {
      if (!(err instanceof EmailTakenError)) throw err;
    }
  }
  return created;
}
