"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

type User = {
  name: string;
  email: string;
  diet: string;
  allergens: string[];
  city: string;
  budget: number;
  addressLine: string;
};

type Cart = {
  restaurant: { name: string } | null;
  items: { dish_id: string; name: string; quantity: number; line_total: number }[];
  subtotal: number;
  eta_minutes: number | null;
  over_budget: boolean;
  over_high_value: boolean;
};

type OrderSummary = {
  order_id: string;
  status: string;
  total: number;
  eta_minutes: number;
  restaurant: { name: string };
};

type Trace = { tool: string; args: Record<string, unknown>; result: unknown; isError: boolean; ms: number };

type Message = {
  role: "user" | "assistant";
  content: string;
  trace?: Trace[];
};

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "dairy", "gluten", "soy", "egg", "shellfish", "tree_nut"];

export function GenieApp() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [error, setError] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderStatus, setOrderStatus] = useState<string | null>(null);
  const [orderDetail, setOrderDetail] = useState<OrderSummary | null>(null);
  const [listening, setListening] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/me")
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { user: User };
        setUser(body.user);
        await loadAccountState();
      })
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshCart();
  }, [user]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  useEffect(() => {
    if (!orderId) return;
    const source = new EventSource(`/api/orders/${orderId}/events`);
    source.onmessage = (event) => {
      const data = JSON.parse(event.data) as OrderSummary & { error?: string };
      if (data.status) setOrderStatus(data.status);
      if (data.order_id) setOrderDetail(data);
      if (data.status === "DELIVERED" || data.status === "CANCELLED") source.close();
    };
    return () => source.close();
  }, [orderId]);

  async function refreshCart() {
    const res = await fetch("/api/cart");
    if (res.ok) setCart((await res.json()) as Cart);
  }

  async function onAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const allergens = ALLERGENS.filter((a) => form.get(a) === "on");
    const payload = {
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
      name: String(form.get("name") ?? ""),
      diet: String(form.get("diet") ?? "veg"),
      city: String(form.get("city") ?? "Bengaluru"),
      budget: Number(form.get("budget") ?? 500),
      addressLine: String(form.get("addressLine") ?? ""),
      allergens,
    };
    if (mode === "signup" && !payload.addressLine.trim()) {
      setError("Add a delivery address so orders don't go to the city centre.");
      return;
    }
    const res = await fetch(mode === "signup" ? "/api/auth/signup" : "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json()) as { user?: User; error?: string };
    if (!res.ok || !body.user) {
      setError(body.error ?? "Could not sign in");
      return;
    }
    setUser(body.user);
    await loadAccountState();
    setMessages((prev) =>
      prev.length
        ? prev
        : [
            {
              role: "assistant",
              content: `Hi ${body.user!.name.split(" ")[0]}. Tell me what you want, in English or Hinglish. I'll keep ${body.user!.diet} rules and your allergens, show the cart, and wait for yes.`,
            },
          ],
    );
  }

  async function loadAccountState() {
    const [orders, history] = await Promise.all([fetch("/api/orders"), fetch("/api/genie/history")]);
    if (orders.ok) {
      const payload = (await orders.json()) as { orders?: OrderSummary[] };
      const latest = payload.orders?.[0];
      if (latest) {
        setOrderId(latest.order_id);
        setOrderStatus(latest.status);
        setOrderDetail(latest);
      }
    }
    if (history.ok) {
      const payload = (await history.json()) as { messages?: Message[] };
      if (payload.messages?.length) setMessages(payload.messages);
    }
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setDraft("");
    setBusy(true);
    setMessages((prev) => [...prev, { role: "user", content: message }]);
    try {
      const res = await fetch("/api/genie/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ message }),
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Genie could not answer");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let assistant = "";
      const trace: Trace[] = [];
      setMessages((prev) => [...prev, { role: "assistant", content: "", trace: [] }]);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const event = part.match(/^event: (.+)$/m)?.[1];
          const dataLine = part.match(/^data: (.+)$/m)?.[1];
          if (!event || !dataLine) continue;
          const data = JSON.parse(dataLine) as Record<string, unknown>;
          if (event === "tool") {
            trace.push(data as unknown as Trace);
            setMessages((prev) => updateLast(prev, assistant, trace));
          }
          if (event === "token") {
            assistant += String(data.text ?? "");
            setMessages((prev) => updateLast(prev, assistant, trace));
          }
          if (event === "done") {
            if (data.cart) setCart(data.cart as Cart);
            if (typeof data.orderId === "string") {
              setOrderId(data.orderId);
              setOrderStatus("PLACED");
              void fetch(`/api/orders?id=${data.orderId}`).then(async (orderRes) => {
                if (!orderRes.ok) return;
                const order = (await orderRes.json()) as OrderSummary;
                setOrderDetail(order);
                setOrderStatus(order.status);
              });
            }
            if (listening && typeof window !== "undefined" && "speechSynthesis" in window && assistant) {
              const utter = new SpeechSynthesisUtterance(assistant);
              utter.rate = 1.02;
              window.speechSynthesis.cancel();
              window.speechSynthesis.speak(utter);
            }
          }
          if (event === "error") throw new Error(String(data.error ?? "Genie failed"));
        }
      }
      await refreshCart();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: err instanceof Error ? err.message : "Something went wrong" },
      ]);
    } finally {
      setBusy(false);
    }
  }

  function listen() {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) {
      setError("Voice input needs Chrome or Edge.");
      return;
    }
    const recognition = new Speech();
    recognition.lang = "en-IN";
    recognition.onresult = (event: SpeechRecognitionEvent) => {
      const said = event.results[0]?.[0]?.transcript ?? "";
      setDraft(said);
      void send(said);
    };
    recognition.onend = () => setListening(false);
    setListening(true);
    recognition.start();
  }

  const suggestions = useMemo(
    () => [
      "order something spicy under 300 that arrives in 30 minutes",
      "a light jain lunch",
      "chicken biryani for two",
      "make it two",
    ],
    [],
  );

  if (booting) {
    return <main className="grid min-h-screen place-items-center text-muted-foreground">Loading Twiggy…</main>;
  }

  if (!user) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-4 py-10">
        <p className="text-sm tracking-[0.2em] text-primary uppercase">Twiggy</p>
        <h1 className="mt-2 font-heading text-4xl">Genie orders for you</h1>
        <p className="mt-3 text-muted-foreground">
          Sign up with your city, diet, allergens, and budget. Every cart stays on your account.
        </p>
        <form onSubmit={onAuth} className="mt-8 space-y-4 rounded-2xl border bg-card p-5 shadow-sm">
          {mode === "signup" && (
            <>
              <Field label="Name" name="name" placeholder="Asha Rao" />
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm">
                  Diet
                  <select name="diet" className="mt-1 h-8 w-full rounded-lg border bg-background px-2">
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </label>
                <label className="text-sm">
                  City
                  <select name="city" className="mt-1 h-8 w-full rounded-lg border bg-background px-2">
                    {CITIES.map((city) => (
                      <option key={city}>{city}</option>
                    ))}
                  </select>
                </label>
              </div>
              <Field label="Delivery address" name="addressLine" placeholder="12, 5th Cross, Indiranagar" required />
              <Field label="Default budget (₹)" name="budget" type="number" placeholder="500" />
              <fieldset>
                <legend className="text-sm">Allergens</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {ALLERGENS.map((allergen) => (
                    <label key={allergen} className="flex items-center gap-1 rounded-full border px-2 py-1 text-xs">
                      <input type="checkbox" name={allergen} />
                      {allergen.replace("_", " ")}
                    </label>
                  ))}
                </div>
              </fieldset>
            </>
          )}
          <Field label="Email" name="email" type="email" placeholder="asha@example.com" />
          <Field label="Password" name="password" type="password" placeholder="At least 6 characters" />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full">
            {mode === "signup" ? "Create account" : "Log in"}
          </Button>
          <button
            type="button"
            className="w-full text-sm text-muted-foreground"
            onClick={() => setMode(mode === "signup" ? "login" : "signup")}
          >
            {mode === "signup" ? "Already have an account? Log in" : "New here? Create an account"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto grid min-h-screen w-full max-w-6xl gap-4 overflow-x-hidden px-3 py-4 lg:grid-cols-[1fr_320px]">
      <section className="flex min-h-[80vh] flex-col rounded-2xl border bg-card shadow-sm">
        <header className="flex items-center justify-between border-b px-4 py-3">
          <div>
            <p className="text-xs tracking-[0.18em] text-primary uppercase">Twiggy Genie</p>
            <h1 className="font-heading text-2xl">What are we eating?</h1>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            <div>{user.city}</div>
            <div>
              {user.diet}
              {user.allergens.length ? ` · no ${user.allergens.join(", ")}` : ""}
            </div>
            <button
              className="underline"
              onClick={async () => {
                await fetch("/api/auth/logout", { method: "POST" });
                setUser(null);
              }}
            >
              Log out
            </button>
          </div>
        </header>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {messages.length === 0 && (
            <div className="rounded-xl bg-secondary p-4 text-sm">
              Try “order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian”.
            </div>
          )}
          {messages.map((message, index) => (
            <article
              key={index}
              className={`max-w-[92%] rounded-2xl px-3 py-2 text-sm leading-6 ${
                message.role === "user" ? "ml-auto bg-primary text-primary-foreground" : "bg-secondary"
              }`}
            >
              <p className="whitespace-pre-wrap">{message.content || (busy ? "…" : "")}</p>
              {message.trace && message.trace.length > 0 && (
                <ol className="mt-2 space-y-1 border-t border-black/10 pt-2 text-xs">
                  {message.trace.map((item, i) => (
                    <li key={i}>
                      <span className="font-medium">{item.tool}</span>
                      {item.isError ? " failed" : ""} · {item.ms} ms
                      <div className="break-all opacity-70">{JSON.stringify(item.args)}</div>
                    </li>
                  ))}
                </ol>
              )}
            </article>
          ))}
          {busy && <p className="text-xs text-muted-foreground">Genie is checking the menu…</p>}
          <div ref={bottom} />
        </div>
        <div className="border-t p-3">
          <div className="mb-2 flex flex-wrap gap-2">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                className="rounded-full border px-2 py-1 text-xs"
                onClick={() => void send(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void send(draft);
            }}
          >
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Ask in English or Hinglish"
              className="min-h-12"
            />
            <div className="flex flex-col gap-2">
              <Button type="submit" disabled={busy}>
                Send
              </Button>
              <Button type="button" variant="outline" onClick={listen}>
                {listening ? "Listening" : "Voice"}
              </Button>
            </div>
          </form>
        </div>
      </section>
      <aside className="space-y-3">
        <section className="rounded-2xl border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-xl">Live cart</h2>
            {cart?.over_high_value && <Badge variant="destructive">Above ₹2,000</Badge>}
          </div>
          {!cart?.items.length ? (
            <p className="mt-3 text-sm text-muted-foreground">Cart is empty. Genie will fill it, then wait for yes.</p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="flex justify-between gap-2">
                  <span>
                    {item.quantity} × {item.name}
                  </span>
                  <span>₹{item.line_total}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex justify-between text-sm font-medium">
            <span>{cart?.restaurant?.name ?? "No restaurant"}</span>
            <span>₹{cart?.subtotal ?? 0}</span>
          </div>
            {cart?.eta_minutes ? <p className="text-xs text-muted-foreground">ETA about {cart.eta_minutes} min</p> : null}
            {cart?.items.length ? (
              <Button
                type="button"
                variant="outline"
                className="mt-3"
                onClick={async () => {
                  await fetch("/api/cart", { method: "DELETE" });
                  await refreshCart();
                }}
              >
                Clear cart
              </Button>
            ) : null}
        </section>
        <section className="rounded-2xl border bg-card p-4 shadow-sm">
          <h2 className="font-heading text-xl">Order</h2>
          {orderId ? (
            <div className="mt-2 text-sm">
              <p>
                {orderId} · {(orderStatus ?? "PLACED").replaceAll("_", " ").toLowerCase()}
              </p>
              {orderDetail ? (
                <p className="text-muted-foreground">
                  {orderDetail.restaurant.name} · ₹{orderDetail.total} · about {orderDetail.eta_minutes} min
                </p>
              ) : null}
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">No order yet. Genie places one only after you say yes.</p>
          )}
        </section>
        <section className="rounded-2xl border bg-card p-4 text-sm shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-xl">Profile</h2>
            <button className="text-xs underline" type="button" onClick={() => setEditingProfile((v) => !v)}>
              {editingProfile ? "Close" : "Edit"}
            </button>
          </div>
          {editingProfile ? (
            <form
              className="mt-3 space-y-2"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const res = await fetch("/api/me", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    addressLine: String(form.get("addressLine") ?? ""),
                    budget: Number(form.get("budget") ?? user.budget),
                    diet: String(form.get("diet") ?? user.diet),
                    city: String(form.get("city") ?? user.city),
                    allergens: ALLERGENS.filter((allergen) => form.get(`edit-${allergen}`) === "on"),
                  }),
                });
                const body = (await res.json()) as { user?: User; error?: string };
                if (!res.ok || !body.user) {
                  setError(body.error ?? "Could not save profile");
                  return;
                }
                setUser(body.user);
                setEditingProfile(false);
              }}
            >
              <Input name="addressLine" defaultValue={user.addressLine} placeholder="Delivery address" />
              <Input name="budget" type="number" defaultValue={user.budget} />
              <select name="diet" defaultValue={user.diet} className="h-8 w-full rounded-lg border bg-background px-2">
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-veg</option>
              </select>
              <select name="city" defaultValue={user.city} className="h-8 w-full rounded-lg border bg-background px-2">
                {CITIES.map((city) => (
                  <option key={city}>{city}</option>
                ))}
              </select>
              <div className="flex flex-wrap gap-2">
                {ALLERGENS.map((allergen) => (
                  <label key={allergen} className="flex items-center gap-1 text-xs">
                    <input type="checkbox" name={`edit-${allergen}`} defaultChecked={user.allergens.includes(allergen)} />
                    {allergen.replace("_", " ")}
                  </label>
                ))}
              </div>
              <Button type="submit" size="sm">
                Save profile
              </Button>
            </form>
          ) : (
            <>
              <p className="mt-2 break-words">{user.addressLine}</p>
              <p>
                {user.city} · {user.diet} · budget ₹{user.budget}
              </p>
              <p>{user.allergens.length ? `No ${user.allergens.join(", ")}` : "No allergen blocks"}</p>
            </>
          )}
          {error ? <p className="mt-2 text-destructive">{error}</p> : null}
        </section>
      </aside>
    </main>
  );
}

function Field(props: { label: string; name: string; type?: string; placeholder?: string; required?: boolean }) {
  return (
    <div>
      <Label htmlFor={props.name}>{props.label}</Label>
      <Input
        id={props.name}
        name={props.name}
        type={props.type ?? "text"}
        placeholder={props.placeholder}
        required={props.required}
        autoComplete={props.type === "password" ? "current-password" : props.name === "email" ? "email" : "on"}
        className="mt-1"
      />
    </div>
  );
}

function updateLast(messages: Message[], content: string, trace: Trace[]) {
  const copy = [...messages];
  const last = copy[copy.length - 1];
  if (last?.role === "assistant") copy[copy.length - 1] = { ...last, content, trace: [...trace] };
  return copy;
}

type SpeechRecognitionEvent = { results: { [index: number]: { [index: number]: { transcript: string } } } };
type SpeechRecognitionLike = {
  lang: string;
  start: () => void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onend: (() => void) | null;
};
declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}
