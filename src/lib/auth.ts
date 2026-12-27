import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { sql } from "./db";
import { CITY_CENTERS, canonicalCity, isCity } from "./geo";
import { now } from "./clock";
import {
  type Diet,
  type UserProfile,
  normalizeAllergens,
  normalizeDiet,
} from "./types";

const scrypt = promisify(scryptCb);
const COOKIE = "twiggy_session";

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  diet: Diet;
  allergens: string[] | string;
  city: string;
  budget: number;
  address_line: string;
  lat: number;
  lng: number;
};

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newId(prefix: string) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export function newToken() {
  return randomBytes(24).toString("base64url");
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 32)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

async function verifyPassword(password: string, stored: string) {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const derived = (await scrypt(password, salt, 32)) as Buffer;
  const expected = Buffer.from(hex, "hex");
  if (expected.length !== derived.length) return false;
  return timingSafeEqual(expected, derived);
}

function parseAllergens(value: string[] | string) {
  if (Array.isArray(value)) return normalizeAllergens(value);
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? normalizeAllergens(parsed.map(String)) : [];
  } catch {
    return [];
  }
}

function toProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    diet: row.diet,
    allergens: parseAllergens(row.allergens),
    city: row.city,
    budget: Number(row.budget),
    addressLine: row.address_line,
    lat: Number(row.lat),
    lng: Number(row.lng),
  };
}

export async function createUser(input: {
  email: string;
  password: string;
  name: string;
  diet: string;
  allergens: string[];
  city: string;
  budget?: number;
  addressLine?: string;
}) {
  const diet = normalizeDiet(input.diet);
  if (!diet) throw new Error("Diet must be veg, vegan, jain, eggetarian, or nonveg");
  if (!isCity(input.city)) throw new Error("City must be one of the six Twiggy cities");
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("Enter a valid email");
  if (input.password.length < 6) throw new Error("Password must be at least 6 characters");
  const center = CITY_CENTERS[input.city];
  const id = newId("usr");
  const allergens = normalizeAllergens(input.allergens);
  const taken = await sql("select 1 from users where email = $1", [email]);
  if (taken.length) throw new Error("An account with this email already exists. Log in instead.");
  await sql(
    `insert into users
      (id, email, password_hash, name, diet, allergens, city, budget, address_line, lat, lng)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)`,
    [
      id,
      email,
      await hashPassword(input.password),
      input.name.trim() || "Twiggy diner",
      diet,
      JSON.stringify(allergens),
      input.city,
      input.budget && input.budget > 0 ? Math.round(input.budget) : 500,
      input.addressLine?.trim() || `${input.city} city centre`,
      center.lat,
      center.lng,
    ],
  );
  await sql("insert into carts (user_id) values ($1) on conflict do nothing", [id]);
  await sql("insert into chat_state (user_id) values ($1) on conflict do nothing", [id]);
  return getUserById(id);
}

export async function login(email: string, password: string) {
  const rows = await sql<UserRow>("select * from users where email = $1", [
    email.trim().toLowerCase(),
  ]);
  const row = rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new Error("Email or password is incorrect");
  }
  return toProfile(row);
}

export async function getUserById(id: string) {
  const rows = await sql<UserRow>("select * from users where id = $1", [id]);
  return rows[0] ? toProfile(rows[0]) : null;
}

export async function updateProfile(
  userId: string,
  patch: Partial<{
    name: string;
    diet: string;
    allergens: string[];
    city: string;
    budget: number;
    addressLine: string;
  }>,
) {
  const current = await getUserById(userId);
  if (!current) throw new Error("User not found");
  const diet = patch.diet ? normalizeDiet(patch.diet) : current.diet;
  if (!diet) throw new Error("Diet must be veg, vegan, jain, eggetarian, or nonveg");
  const city = patch.city ?? current.city;
  if (!isCity(city)) throw new Error("City must be one of the six Twiggy cities");
  const center = CITY_CENTERS[city];
  const allergens = patch.allergens ? normalizeAllergens(patch.allergens) : current.allergens;
  const moved = city !== current.city;
  await sql(
    `update users set name=$2, diet=$3, allergens=$4::jsonb, city=$5, budget=$6,
      address_line=$7, lat=$8, lng=$9 where id=$1`,
    [
      userId,
      patch.name?.trim() || current.name,
      diet,
      JSON.stringify(allergens),
      city,
      patch.budget && patch.budget > 0 ? Math.round(patch.budget) : current.budget,
      patch.addressLine?.trim() || current.addressLine,
      moved ? center.lat : current.lat,
      moved ? center.lng : current.lng,
    ],
  );
  return getUserById(userId);
}

export async function issueSession(userId: string, kind: "web" | "mcp" | "eval", days = 14) {
  const token = newToken();
  const expires = new Date(now().getTime() + days * 24 * 60 * 60 * 1000);
  await sql(
    "insert into sessions (token_hash, user_id, kind, expires_at) values ($1,$2,$3,$4)",
    [hashToken(token), userId, kind, expires.toISOString()],
  );
  return token;
}

export async function userFromToken(token: string | null | undefined) {
  if (!token) return null;
  const rows = await sql<{ user_id: string; expires_at: string }>(
    "select user_id, expires_at from sessions where token_hash = $1",
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < now().getTime()) return null;
  return getUserById(row.user_id);
}

export function bearerFrom(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export async function userFromRequest(request: Request) {
  const bearer = bearerFrom(request);
  if (bearer) return userFromToken(bearer);
  const cookie = request.headers.get("cookie") ?? "";
  const found = cookie
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${COOKIE}=`));
  if (!found) return null;
  return userFromToken(decodeURIComponent(found.slice(COOKIE.length + 1)));
}

export async function setSessionCookie(token: string) {
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 14 * 24 * 60 * 60,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(COOKIE);
}

export async function createEvalUser(profile: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
}) {
  const diet = normalizeDiet(profile.diet ?? "veg");
  if (!diet) throw new Error("Diet must be veg, vegan, jain, eggetarian, or nonveg");
  const cityInput = profile.city?.trim() || "Bengaluru";
  const city = canonicalCity(cityInput);
  if (!city) throw new Error("City must be one of the six Twiggy cities");
  const email = `eval-${randomBytes(6).toString("hex")}@twiggy.test`;
  const user = await createUser({
    email,
    password: newToken(),
    name: "Eval diner",
    diet,
    allergens: profile.allergens ?? [],
    city,
    budget: profile.budget ?? 500,
    addressLine: `${city} city centre`,
  });
  if (!user) throw new Error("Could not create eval user");
  const token = await issueSession(user.id, "eval", 2);
  return { user, token };
}
