export type Diet = "veg" | "jain" | "vegan" | "eggetarian" | "nonveg";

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
  /** False when the catalogue row has no readable allergen list. */
  allergens_known?: boolean;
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

export const DIETS: Diet[] = ["veg", "vegan", "jain", "eggetarian", "nonveg"];

export function normalizeDiet(value: string): Diet | null {
  const v = value.trim().toLowerCase().replace(/[_\s-]/g, "");
  if (v === "veg" || v === "vegetarian") return "veg";
  if (v === "vegan") return "vegan";
  if (v === "jain") return "jain";
  if (v === "eggetarian" || v === "egg") return "eggetarian";
  if (v === "nonveg" || v === "nonvegetarian") return "nonveg";
  return null;
}

export const DIET_LABEL: Record<Diet, string> = {
  veg: "vegetarian",
  vegan: "vegan",
  jain: "Jain",
  eggetarian: "eggetarian",
  nonveg: "non-vegetarian",
};

export function allergenLabel(value: string) {
  return value.replaceAll("_", " ");
}

const ALLERGEN_ALIASES: Record<string, string[]> = {
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  // "Nuts" on its own is unclear, so it blocks both kinds.
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  tree_nuts: ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  pistachio: ["tree_nut"],
  milk: ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  ghee: ["dairy"],
  wheat: ["gluten"],
  soya: ["soy"],
  eggs: ["egg"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  shrimps: ["shellfish"],
  crab: ["shellfish"],
  crabs: ["shellfish"],
};

export function normalizeAllergens(values: string[]) {
  const found = values.flatMap((value) => {
    const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
    return ALLERGEN_ALIASES[key] ?? (key ? [key] : []);
  });
  return [...new Set(found)];
}
