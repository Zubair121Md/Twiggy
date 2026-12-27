"use client";

import { ChevronDown, MapPin, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CartPanel } from "./cart-panel";
import { GroupCard } from "./group-card";
import { SignedOutError, streamTurn } from "./chat-stream";
import { Composer } from "./composer";
import { Conversation } from "./conversation";
import { ProfileSheet } from "./profile-sheet";
import { rupees, type Cart, type Message, type Order, type User } from "./types";
import { speak } from "./use-voice";

type Props = { user: User; onUser: (user: User) => void; onSignedOut: () => void };

const FINISHED = new Set(["DELIVERED", "CANCELLED"]);
const UPDATES: Record<string, (order: Order) => string> = {
  OUT_FOR_DELIVERY: (order) => `Your order from ${order.restaurant.name} is on its way.`,
  DELIVERED: (order) => `Your order from ${order.restaurant.name} has been delivered.`,
};

export function Workspace({ user, onUser, onSignedOut }: Props) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartError, setCartError] = useState("");
  const [orders, setOrders] = useState<Record<string, Order>>({});
  const [busy, setBusy] = useState(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mode, setMode] = useState<"rules" | "model" | null>(null);

  const load = useCallback(async () => {
    try {
      const [history, cartResponse, orderList] = await Promise.all([fetch("/api/genie/history"), fetch("/api/cart"), fetch("/api/orders")]);
      if (!history.ok || !cartResponse.ok || !orderList.ok) throw new Error();
      const past = ((await orderList.json()) as { orders: Order[] }).orders;
      setOrders(Object.fromEntries(past.map((order) => [order.order_id, order])));
      setCart((await cartResponse.json()) as Cart);
      setMessages(((await history.json()) as { messages: Message[] }).messages);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the account is only known after a request
    void load();
  }, [load]);

  const latest = Object.values(orders);
  const live = latest
    .filter((order) => !FINISHED.has(order.status))
    .map((order) => order.order_id)
    .join(",");

  useEffect(() => {
    const sources = live
      .split(",")
      .filter(Boolean)
      .map((id) => {
        const source = new EventSource(`/api/orders/${id}/events`);
        let seen: string | null = null;
        source.onmessage = ({ data }) => {
          const order = JSON.parse(data) as Order & { error?: string };
          if (order.error) return source.close();
          setOrders((current) => ({ ...current, [id]: order }));
          const update = UPDATES[order.status];
          if (seen && seen !== order.status && update) {
            // Kept ahead of a turn in progress, whose reply is always the last message.
            setMessages((current) => insertUpdate(current ?? [], update(order)));
          }
          seen = order.status;
        };
        return source;
      });
    return () => sources.forEach((source) => source.close());
  }, [live]);

  async function send(raw: string, spoken = false) {
    const text = raw.trim();
    if (!text || busy) return;
    setBusy(true);
    setCartOpen(false);
    setMessages((current) => [...(current ?? []), { role: "user", content: text }, { role: "assistant", content: "", steps: [] }]);
    const patch = (change: (message: Message) => Partial<Message>) =>
      setMessages((current) => current?.map((message, index) => (index === current.length - 1 ? { ...message, ...change(message) } : message)) ?? null);

    try {
      const turn = await streamTurn(text, {
        onStep: (step) => patch((message) => ({ steps: [...(message.steps ?? []), step] })),
        onText: (piece) => patch((message) => ({ content: message.content + piece })),
      });
      setCart(turn.cart);
      if (turn.user) onUser(turn.user);
      if (turn.orderId) {
        const response = await fetch(`/api/orders?id=${encodeURIComponent(turn.orderId)}`);
        if (response.ok) {
          const order = (await response.json()) as Order;
          // Written first so a new order leads the list.
          setOrders((current) => ({ [order.order_id]: order, ...current, [order.order_id]: order }));
        }
      }
      patch(() => ({ content: turn.lead, preview: turn.preview, orderId: turn.orderId, choices: turn.choices, waiting: turn.awaitingConfirmation }));
      if (turn.mode === "llm" || turn.mode === "planner") setMode(turn.mode === "llm" ? "model" : "rules");
      if (spoken) speak(turn.reply);
    } catch (problem) {
      if (problem instanceof SignedOutError) return onSignedOut();
      const content = problem instanceof TypeError ? "You seem to be offline. Check your connection and send that again." : (problem as Error).message;
      patch(() => ({ content, failed: true }));
    } finally {
      setBusy(false);
    }
  }

  async function changeCart(init: RequestInit) {
    setCartBusy(true);
    setCartError("");
    try {
      const response = await fetch("/api/cart", { headers: { "Content-Type": "application/json" }, ...init });
      const body = (await response.json().catch(() => ({}))) as Cart & { error?: string };
      if (!response.ok) throw new Error(body.error);
      setCart(body);
      // The last preview priced a different cart, so its button must not stay.
      setMessages((current) => current?.map((message) => ({ ...message, waiting: false })) ?? null);
    } catch (problem) {
      setCartError((problem as Error).message || "The cart didn't change. Try again.");
    } finally {
      setCartBusy(false);
    }
  }

  async function reloadCart() {
    const response = await fetch("/api/cart");
    if (response.ok) setCart((await response.json()) as Cart);
  }

  async function logOut() {
    const response = await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    if (response?.ok) onSignedOut();
  }

  if (!messages) {
    return (
      <main className="grid min-h-dvh place-items-center px-4 text-center text-muted-foreground" role="status">
        {loadFailed ? (
          <div>
            <p>Your cart and messages didn&apos;t load.</p>
            <Button
              className="mt-4 h-10 px-4"
              onClick={() => {
                setLoadFailed(false);
                void load();
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          "Loading your cart…"
        )}
      </main>
    );
  }

  const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
  const panel = (
    <>
      <CartPanel
        cart={cart}
        busy={busy || cartBusy}
        onQuantity={(dish_id, quantity) => void changeCart({ method: "POST", body: JSON.stringify({ dish_id, quantity, set: true }) })}
        onClear={() => void changeCart({ method: "DELETE" })}
        onReview={() => void send("Check out")}
      />
      {cartError && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {cartError}
        </p>
      )}
    </>
  );

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4">
        <span className="text-lg font-bold tracking-tight text-primary">Twiggy</span>
        <Button variant="ghost" className="h-10 min-w-0 flex-1 justify-start gap-1.5 px-2 font-normal sm:flex-none" onClick={() => setProfileOpen(true)} aria-label={`Deliver to ${user.addressLine}, ${user.city}. Change`}>
          <MapPin className="text-muted-foreground" />
          <span className="truncate sm:max-w-80">
            {user.addressLine}, {user.city}
          </span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
        <Button variant="ghost" className="ml-auto h-10 px-2.5" onClick={() => setProfileOpen(true)} aria-label="Your profile">
          <UserRound />
          <span className="hidden sm:inline">{user.name.split(" ")[0]}</span>
        </Button>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <Conversation user={user} messages={messages} orders={orders} busy={busy} onSend={(text) => void send(text)} />
          <div className="shrink-0 space-y-2 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
            {count > 0 && (
              <Button variant="secondary" className="h-11 w-full justify-between rounded-xl px-4 lg:hidden" onClick={() => setCartOpen(true)}>
                <span>
                  {count} {count === 1 ? "item" : "items"}, {rupees(cart!.subtotal)}
                </span>
                <span>View cart</span>
              </Button>
            )}
            {mode && <p className="px-1 text-xs text-muted-foreground">{mode === "model" ? "This reply used the language model." : "This reply used the built-in rules."}</p>}
            <Composer busy={busy} onSend={(text, spoken) => void send(text, spoken)} />
          </div>
        </main>
        <aside className="hidden w-80 shrink-0 overflow-y-auto border-l bg-card p-5 lg:block xl:w-96">
          <h2 className="mb-3 text-lg font-semibold">Cart</h2>
          <GroupCard refreshKey={`${count}-${busy}`} onChanged={() => void reloadCart()} />
          {panel}
          {latest.length > 0 && <PastOrders orders={latest} />}
        </aside>
      </div>

      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl px-4 pb-6">
          <SheetHeader className="px-0">
            <SheetTitle className="text-lg">Cart</SheetTitle>
          </SheetHeader>
          <GroupCard refreshKey={`${count}-${busy}`} onChanged={() => void reloadCart()} />
          {panel}
        </SheetContent>
      </Sheet>
      <ProfileSheet user={user} open={profileOpen} onOpenChange={setProfileOpen} onUser={onUser} onLogOut={() => void logOut()} />
    </div>
  );
}

function PastOrders({ orders }: { orders: Order[] }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">Orders</h2>
      <ul className="mt-2 divide-y text-sm">
        {orders.slice(0, 5).map((order) => (
          <li key={order.order_id} className="flex justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate">{order.restaurant.name}</span>
              <span className="text-muted-foreground">{STATUS[order.status] ?? order.status}</span>
            </span>
            <span className="tabular-nums">{rupees(order.total)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STATUS: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Cooking",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

function insertUpdate(messages: Message[], content: string): Message[] {
  const working = messages.at(-1)?.role === "assistant" && messages.at(-1)?.content === "";
  const at = working ? messages.length - 2 : messages.length;
  return [...messages.slice(0, at), { role: "assistant", content }, ...messages.slice(at)];
}
