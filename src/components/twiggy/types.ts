export type User = {
  name: string;
  email: string;
  diet: string;
  allergens: string[];
  city: string;
  budget: number;
  addressLine: string;
};

export type Cart = {
  restaurant: { name: string } | null;
  items: { dish_id: string; name: string; quantity: number; line_total: number; veg_type: string }[];
  subtotal: number;
  budget?: number;
  eta_minutes: number | null;
  over_budget: boolean;
  over_high_value: boolean;
};

export type Order = {
  order_id: string;
  status: string;
  total: number;
  eta_minutes: number;
  restaurant: { name: string };
  items: { dish_id: string; name: string; quantity: number }[];
};

export type Step = { tool: string; summary: string; isError: boolean; ms: number };

export type Preview = {
  restaurant: string;
  items: { name: string; quantity: number; line_total: number; veg_type: string }[];
  subtotal: number;
  eta_minutes: number;
  address_line: string;
  second_ask: string | null;
};

export type Message = {
  role: "user" | "assistant";
  content: string;
  steps?: Step[];
  preview?: Preview | null;
  orderId?: string | null;
  choices?: string[];
  /** Genie is waiting for a yes on this message. */
  waiting?: boolean;
  failed?: boolean;
};

export { rupees } from "@/lib/money";

export const DIETS = [
  { value: "veg", label: "Vegetarian" },
  { value: "vegan", label: "Vegan" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" },
];

export const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];

export const ALLERGENS = [
  { value: "peanut", label: "Peanut" },
  { value: "tree_nut", label: "Tree nut" },
  { value: "dairy", label: "Dairy" },
  { value: "gluten", label: "Gluten" },
  { value: "soy", label: "Soy" },
  { value: "egg", label: "Egg" },
  { value: "shellfish", label: "Shellfish" },
];
