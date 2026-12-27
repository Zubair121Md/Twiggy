import { mealPeriod } from "./clock";
import { CITY_CENTERS, type City } from "./geo";

export type Weather = { temperature: number; raining: boolean; summary: string };

const cache = new Map<string, { at: number; weather: Weather | null }>();
const RAIN_CODES = new Set([176, 263, 266, 281, 284, 293, 296, 299, 302, 305, 308, 311, 314, 317, 320, 353, 356, 359, 362, 365, 374, 377, 386, 389, 392, 395]);

/** Current weather at the city centre. Open-Meteo is tried first. wttr.in is the fallback when Open-Meteo refuses. Null if neither answers. */
export async function currentWeather(city: string): Promise<Weather | null> {
  const centre = CITY_CENTERS[city as City];
  if (!centre) return null;
  const hit = cache.get(city);
  const freshFor = hit?.weather ? 15 * 60_000 : 30_000;
  if (hit && Date.now() - hit.at < freshFor) return hit.weather;
  const weather = (await fromOpenMeteo(centre)) ?? (await fromWttr(city));
  cache.set(city, { at: Date.now(), weather });
  return weather;
}

async function fromOpenMeteo(centre: { lat: number; lng: number }): Promise<Weather | null> {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${centre.lat}&longitude=${centre.lng}&current=temperature_2m,precipitation,weather_code`;
    const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) return null;
    const { current } = (await response.json()) as { current: { temperature_2m: number; precipitation: number; weather_code: number } };
    const raining = current.precipitation > 0 || [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99].includes(current.weather_code);
    return { temperature: Math.round(current.temperature_2m), raining, summary: describeMeteo(current.weather_code) };
  } catch {
    return null;
  }
}

async function fromWttr(city: string): Promise<Weather | null> {
  try {
    const response = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {
      signal: AbortSignal.timeout(4000),
      headers: { "User-Agent": "Twiggy/1.0" },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      current_condition?: { temp_C?: string; precipMM?: string; weatherCode?: string; weatherDesc?: { value?: string }[] }[];
    };
    const now = body.current_condition?.[0];
    const temperature = Number(now?.temp_C);
    if (!now || !Number.isFinite(temperature)) return null;
    const code = Number(now.weatherCode);
    const raining = Number(now.precipMM) > 0 || RAIN_CODES.has(code);
    const summary = (now.weatherDesc?.[0]?.value ?? (raining ? "raining" : "cloudy")).trim().toLowerCase();
    return { temperature: Math.round(temperature), raining, summary };
  } catch {
    return null;
  }
}

function describeMeteo(code: number) {
  if (code === 0) return "clear";
  if (code <= 3) return "cloudy";
  if (code <= 48) return "foggy";
  if (code <= 67 || (code >= 80 && code <= 82)) return "raining";
  if (code >= 95) return "stormy";
  return "overcast";
}

export type Pick = { queries: string[]; why: string };

/** Dishes are tried in order. The last name in each list is sold in every city in the dataset. */
export function weatherPick(weather: Weather | null, meal = mealPeriod()): Pick | null {
  if (!weather) return null;
  if (weather.raining) {
    return meal === "breakfast"
      ? { queries: ["upma", "idli", "paneer"], why: `it's raining and ${weather.temperature}°C` }
      : { queries: ["vada pav", "pav bhaji", "upma", "paneer"], why: `it's raining and ${weather.temperature}°C` };
  }
  if (weather.temperature >= 32) return { queries: ["lemon rice", "quinoa salad", "paneer"], why: `it's ${weather.temperature}°C` };
  if (weather.temperature <= 18) return { queries: ["dal makhani", "aloo paratha", "paneer"], why: `it's a cool ${weather.temperature}°C` };
  if (meal === "breakfast") return { queries: ["idli", "upma", "paneer"], why: `it's ${weather.temperature}°C and ${weather.summary}` };
  if (meal === "lunch") return { queries: ["thali", "dal makhani", "paneer"], why: `it's ${weather.temperature}°C and ${weather.summary}` };
  return { queries: ["dal makhani", "paneer tikka", "paneer"], why: `it's ${weather.temperature}°C and ${weather.summary}` };
}
