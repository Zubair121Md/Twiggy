"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DietMark } from "./diet-mark";
import { rupees } from "./types";

type Group = {
  code: string;
  status: "open" | "locked" | "placed" | "cancelled";
  is_host: boolean;
  host: { name: string; city: string };
  restaurant: { name: string } | null;
  eta_minutes: number | null;
  members: { name: string; is_you: boolean; is_host: boolean }[];
  items: { dish_id: string; name: string; quantity: number; line_total: number; veg_type: string; added_by: string; yours: boolean }[];
  subtotal: number;
};

type Menu = { restaurant_locked: boolean; places: { id: string; name: string; cuisine: string; dishes: { id: string; name: string; price: number; veg_type: string }[] }[] };

const STATUS: Record<Group["status"], string> = {
  open: "Friends can add dishes",
  locked: "Closed. The host is ordering",
  placed: "Ordered",
  cancelled: "Cancelled",
};

export function GroupPage({ code }: { code: string }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(`/api/groups/${code}`);
    if (response.status === 401) return setSignedOut(true);
    const body = await response.json();
    if (!response.ok) return setError(body.error);
    setGroup(body);
  }, [code]);

  const loadMenu = useCallback(async () => {
    const response = await fetch(`/api/groups/${code}/items?q=${encodeURIComponent(query)}`);
    if (response.ok) setMenu(await response.json());
  }, [code, query]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the group is only known after a request
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the menu is only known after a request
    if (group?.status === "open") void loadMenu();
  }, [group?.status, group?.restaurant?.name, loadMenu]);

  async function send(url: string, init: RequestInit) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) return setSignedOut(true);
      if (!response.ok) throw new Error(body.error);
      if (body.status) setGroup(body);
      else await load();
      await loadMenu();
    } catch (problem) {
      setError((problem as Error).message || "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (signedOut) {
    return (
      <Shell>
        <h1 className="text-2xl font-semibold">You&apos;re invited to a group order</h1>
        <p className="mt-2 text-muted-foreground">Sign in or create an account with your own diet and allergies, then open this link again.</p>
        <Link href="/" className="mt-5 inline-block rounded-lg bg-primary px-4 py-2.5 font-medium text-primary-foreground">
          Go to Twiggy
        </Link>
      </Shell>
    );
  }
  if (!group) {
    return (
      <Shell>
        {error ? (
          <>
            <h1 className="text-2xl font-semibold">This group order isn&apos;t open to you</h1>
            <p className="mt-2 text-muted-foreground">{error}</p>
            {/Join/.test(error) && (
              <Button className="mt-5 h-10 px-4" disabled={busy} onClick={() => void send(`/api/groups/${code}`, { method: "POST", body: "{}" })}>
                Join group order
              </Button>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">Loading the group order…</p>
        )}
      </Shell>
    );
  }

  return (
    <Shell>
      <p className="text-sm text-muted-foreground">{group.host.name}&apos;s group order in {group.host.city}</p>
      <h1 className="mt-1 text-2xl font-semibold">{STATUS[group.status]}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {group.members.length} {group.members.length === 1 ? "person" : "people"}: {group.members.map((member) => (member.is_you ? "you" : member.name.split(" ")[0])).join(", ")}
      </p>

      <section className="mt-6 rounded-xl border bg-card">
        <h2 className="border-b px-4 py-3 font-semibold">{group.restaurant ? group.restaurant.name : "No dishes yet"}</h2>
        {group.items.length ? (
          <ul className="divide-y px-4">
            {group.items.map((item) => (
              <li key={item.dish_id} className="flex items-center gap-2.5 py-3">
                <DietMark type={item.veg_type} />
                <span className="min-w-0 flex-1">
                  {item.quantity} × {item.name}
                  <span className="block text-xs text-muted-foreground">Added by {item.yours ? "you" : item.added_by.split(" ")[0]}</span>
                </span>
                <span className="tabular-nums">{rupees(item.line_total)}</span>
                {group.status === "open" && (item.yours || group.is_host) && (
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void send(`/api/groups/${code}/items?dish_id=${item.dish_id}`, { method: "DELETE" })}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">Pick a dish below. Everyone&apos;s dishes go into one order.</p>
        )}
        <div className="flex justify-between border-t px-4 py-3 font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{rupees(group.subtotal)}</span>
        </div>
      </section>

      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {group.is_host && group.status !== "placed" && group.status !== "cancelled" && (
        <div className="mt-4 flex flex-wrap gap-2">
          {group.status === "open" ? (
            <Button className="h-10 px-4" disabled={busy || !group.items.length} onClick={() => void send(`/api/groups/${code}`, { method: "POST", body: JSON.stringify({ action: "close" }) })}>
              Close and review
            </Button>
          ) : (
            <>
              <Link href="/" className="rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground">
                Review and order in the chat
              </Link>
              <Button variant="outline" className="h-10 bg-card px-4" disabled={busy} onClick={() => void send(`/api/groups/${code}`, { method: "POST", body: JSON.stringify({ action: "reopen" }) })}>
                Let friends add more
              </Button>
            </>
          )}
          <Button variant="ghost" className="h-10" disabled={busy} onClick={() => void send(`/api/groups/${code}`, { method: "POST", body: JSON.stringify({ action: "cancel" }) })}>
            Cancel group order
          </Button>
        </div>
      )}
      {group.is_host && group.status === "locked" && (
        <p className="mt-3 text-sm text-muted-foreground">Friends can&apos;t add more dishes. In the chat, say &quot;check out&quot;. Genie shows the price and waits for your yes.</p>
      )}

      {group.status === "open" && menu && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold">{menu.restaurant_locked ? "Add from this restaurant" : "Pick a restaurant"}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Only dishes that fit your diet and allergies, and the host&apos;s allergies, are shown.</p>
          <Input className="mt-3 bg-card" placeholder="Search dishes" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search dishes" />
          {menu.places.map((place) => (
            <div key={place.id} className="mt-4">
              <h3 className="font-medium">
                {place.name} <span className="font-normal text-muted-foreground">{place.cuisine}</span>
              </h3>
              <ul className="mt-1 divide-y rounded-xl border bg-card px-4">
                {place.dishes.map((dish) => (
                  <li key={dish.id} className="flex items-center gap-2.5 py-2.5">
                    <DietMark type={dish.veg_type} />
                    <span className="min-w-0 flex-1">{dish.name}</span>
                    <span className="tabular-nums">{rupees(dish.price)}</span>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void send(`/api/groups/${code}/items`, { method: "POST", body: JSON.stringify({ dish_id: dish.id }) })}>
                      Add
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {!menu.places.length && <p className="mt-3 text-sm text-muted-foreground">No dishes match.</p>}
        </section>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-8">
      <Link href="/" className="text-lg font-bold tracking-tight text-primary">
        Twiggy
      </Link>
      <div className="mt-6">{children}</div>
    </main>
  );
}
