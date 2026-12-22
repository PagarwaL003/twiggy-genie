import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CITIES, CITY_CENTROIDS, etaMinutes, haversineKm, normalizeCity, travelMinutes } from "@/server/domain/geo";

describe("normalizeCity", () => {
  it.each([
    ["Bengaluru", "Bengaluru"],
    ["bangalore", "Bengaluru"],
    [" Bombay ", "Mumbai"],
    ["New Delhi", "Delhi"],
    ["madras", "Chennai"],
    ["POONA", "Pune"],
    ["hyderabad", "Hyderabad"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeCity(input)).toBe(expected);
  });

  it("returns null for cities Twiggy does not serve", () => {
    expect(normalizeCity("Kolkata")).toBeNull();
  });
});

describe("distance and ETA", () => {
  it("haversine gives the known Bengaluru-Mumbai distance (~845 km)", () => {
    const km = haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: 19.076, lng: 72.8777 });
    expect(km).toBeGreaterThan(835);
    expect(km).toBeLessThan(855);
  });

  it("travel is 3 minutes per km, rounded up", () => {
    expect(travelMinutes(0)).toBe(0);
    expect(travelMinutes(2)).toBe(6);
    expect(travelMinutes(2.1)).toBe(7);
  });

  it("ETA is prep time plus travel time", () => {
    expect(etaMinutes(10, 2)).toBe(16);
  });
});

describe("city centroids", () => {
  it("match the mean restaurant position per city in the dataset", () => {
    const rows: { city: string; lat: number; lng: number }[] = JSON.parse(
      readFileSync("data/restaurants.json", "utf8"),
    );
    for (const city of CITIES) {
      const inCity = rows.filter((r) => r.city === city);
      expect(inCity).toHaveLength(20);
      const lat = inCity.reduce((s, r) => s + r.lat, 0) / inCity.length;
      const lng = inCity.reduce((s, r) => s + r.lng, 0) / inCity.length;
      expect(CITY_CENTROIDS[city].lat).toBeCloseTo(lat, 3);
      expect(CITY_CENTROIDS[city].lng).toBeCloseTo(lng, 3);
    }
  });
});
