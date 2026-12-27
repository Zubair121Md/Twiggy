import { readFile } from "node:fs/promises";
import path from "node:path";
import { sqlDuringBoot } from "./db";
import type { DishRow, RestaurantRow } from "./types";

export async function seedIfEmpty() {
  const existing = await sqlDuringBoot<{ n: string }>("select count(*)::text as n from restaurants");
  if (Number(existing[0]?.n ?? 0) > 0) return;

  const restaurants = JSON.parse(
    await readFile(path.join(process.cwd(), "data", "restaurants.json"), "utf8"),
  ) as RestaurantRow[];
  const dishes = JSON.parse(
    await readFile(path.join(process.cwd(), "data", "dishes.json"), "utf8"),
  ) as Array<Omit<DishRow, "allergens"> & { allergens: string[] }>;

  for (const chunk of chunks(restaurants, 40)) {
    const values: unknown[] = [];
    const rows = chunk.map((r, index) => {
      const o = index * 11;
      values.push(r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band);
      return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8},$${o + 9},$${o + 10},$${o + 11})`;
    });
    await sqlDuringBoot(
      `insert into restaurants
        (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
       values ${rows.join(",")}
       on conflict (id) do nothing`,
      values,
    );
  }

  for (const chunk of chunks(dishes, 40)) {
    const values: unknown[] = [];
    const rows = chunk.map((d, index) => {
      const o = index * 10;
      values.push(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly,
        d.spice_level,
        JSON.stringify(d.allergens ?? []),
        d.price,
        d.prep_minutes,
        d.rating,
      );
      return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7}::jsonb,$${o + 8},$${o + 9},$${o + 10})`;
    });
    await sqlDuringBoot(
      `insert into dishes
        (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
       values ${rows.join(",")}
       on conflict (id) do nothing`,
      values,
    );
  }
}

function chunks<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
