/**
 * Cities, distances and delivery time.
 *
 * ETA rule (documented in ARCHITECTURE.md):
 *   travel minutes = ceil(distance_km x 3)   i.e. 20 km/h average city speed
 *   ETA            = prep minutes + travel minutes
 * For a cart, prep minutes is the longest prep time among its items.
 */

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

// Mean lat/lng of the 20 restaurants per city in data/restaurants.json
// (a test recomputes these from the data). Used as the default address for
// users who only give a city, such as users created by /api/eval/token.
export const CITY_CENTROIDS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
  Pune: { lat: 18.5116, lng: 73.8745 },
};

const CITY_ALIASES: Record<string, City> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  blr: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  "delhi ncr": "Delhi",
  hyderabad: "Hyderabad",
  hyd: "Hyderabad",
  chennai: "Chennai",
  madras: "Chennai",
  pune: "Pune",
  poona: "Pune",
};

/** "bangalore " → "Bengaluru"; unknown cities → null. */
export function normalizeCity(input: string): City | null {
  return CITY_ALIASES[input.trim().toLowerCase().replace(/\s+/g, " ")] ?? null;
}

const MINUTES_PER_KM = 3; // 20 km/h

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(distanceKm: number): number {
  return Math.ceil(distanceKm * MINUTES_PER_KM);
}

export function etaMinutes(prepMinutes: number, distanceKm: number): number {
  return prepMinutes + travelMinutes(distanceKm);
}
