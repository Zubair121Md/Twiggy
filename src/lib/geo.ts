export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type City = (typeof CITIES)[number];

export const CITY_CENTERS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export function isCity(value: string): value is City {
  return (CITIES as readonly string[]).includes(value);
}

export function canonicalCity(value: string): City | null {
  const needle = value.trim().toLowerCase();
  return CITIES.find((city) => city.toLowerCase() === needle) ?? null;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const toRad = (n: number) => (n * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** City travel: 22 km/h plus a 4 minute handoff, never under 8 minutes. */
export function travelMinutes(distanceKm: number) {
  return Math.max(8, Math.round((distanceKm / 22) * 60) + 4);
}

export function deliveryEta(prepMinutes: number, distanceKm: number) {
  return prepMinutes + travelMinutes(distanceKm);
}
