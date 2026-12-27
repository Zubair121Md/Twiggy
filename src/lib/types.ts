export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export type UserProfile = {
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
  addressLine: string;
  lat: number;
  lng: number;
};

export type RestaurantRow = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

export type DishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export const DIETS: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];

export function normalizeDiet(value: string): Diet | null {
  const v = value.trim().toLowerCase().replace(/[_\s-]/g, "");
  if (v === "veg" || v === "vegetarian") return "veg";
  if (v === "jain") return "jain";
  if (v === "eggetarian" || v === "egg") return "eggetarian";
  if (v === "nonveg" || v === "nonvegetarian") return "nonveg";
  return null;
}

export function normalizeAllergen(value: string) {
  const v = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (v === "peanuts") return "peanut";
  if (v === "nuts" || v === "tree_nuts" || v === "treenut") return "tree_nut";
  if (v === "milk") return "dairy";
  if (v === "soya") return "soy";
  return v;
}
