import { sql } from "../db";
import { now } from "../clock";
import type { Diet } from "../types";
import type { Parsed } from "./parse";

export type Pending = "none" | "confirm" | "high_value" | "clarify";

/** What the last search was for, so "under 200 then" can refine it. */
export type LastRequest = {
  query?: string;
  cuisine?: string;
  maxPrice?: number;
  pricePerItem?: boolean;
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
  light?: boolean;
  quantity?: number;
};

export type Choice = { dish_id: string; name: string; quantity: number };

/** What Genie's own question was about, so a short answer can be understood. */
export type Awaiting =
  | { kind: "offer"; pick: Choice }
  | { kind: "options"; options: Choice[] }
  | { kind: "which"; request: Parsed; message: string };

export type ChatMemory = {
  usual_restaurant?: string;
  usual_dishes?: string[];
  usual_items?: Choice[];
  /** Limits stated in chat for the order being built. They only ever tighten the profile. */
  scope?: { diet?: Diet; avoid?: string[]; unwanted?: string[] };
  last?: LastRequest;
  awaiting?: Awaiting;
};

export type ChatState = {
  pending: Pending;
  confirmationId: string | null;
  highValueAsked: boolean;
  lastOrderId: string | null;
  memory: ChatMemory;
};

export async function loadState(userId: string): Promise<ChatState> {
  await sql("insert into chat_state (user_id) values ($1) on conflict do nothing", [userId]);
  const rows = await sql<{
    pending: Pending;
    confirmation_id: string | null;
    high_value_asked: boolean;
    last_order_id: string | null;
    memory: ChatMemory | string;
  }>("select pending, confirmation_id, high_value_asked, last_order_id, memory from chat_state where user_id = $1", [
    userId,
  ]);
  const row = rows[0];
  const memory =
    typeof row?.memory === "string" ? (JSON.parse(row.memory) as ChatMemory) : (row?.memory ?? {});
  return {
    pending: row?.pending ?? "none",
    confirmationId: row?.confirmation_id ?? null,
    highValueAsked: Boolean(row?.high_value_asked),
    lastOrderId: row?.last_order_id ?? null,
    memory,
  };
}

export async function saveState(userId: string, state: ChatState) {
  await sql(
    `insert into chat_state (user_id, pending, confirmation_id, high_value_asked, last_order_id, memory, updated_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7)
     on conflict (user_id) do update set
       pending = excluded.pending,
       confirmation_id = excluded.confirmation_id,
       high_value_asked = excluded.high_value_asked,
       last_order_id = excluded.last_order_id,
       memory = excluded.memory,
       updated_at = excluded.updated_at`,
    [
      userId,
      state.pending,
      state.confirmationId,
      state.highValueAsked,
      state.lastOrderId,
      JSON.stringify(state.memory ?? {}),
      now().toISOString(),
    ],
  );
}

export async function saveMessage(
  userId: string,
  role: "user" | "assistant",
  content: string,
  toolTrace?: unknown,
) {
  const id = `msg_${crypto.randomUUID()}`;
  await sql(
    "insert into chat_messages (id, user_id, role, content, tool_trace) values ($1,$2,$3,$4,$5::jsonb)",
    [id, userId, role, content, toolTrace ? JSON.stringify(toolTrace) : null],
  );
}

export async function recentMessages(userId: string, limit = 12) {
  const rows = await sql<{ role: string; content: string }>(
    "select role, content from chat_messages where user_id = $1 order by created_at desc limit $2",
    [userId, limit],
  );
  return rows.reverse();
}
