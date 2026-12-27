"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProfileFields, readProfile } from "./profile-fields";
import type { User } from "./types";

export function AuthScreen({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const account = { email: String(form.get("email")), password: String(form.get("password")) };
    setError("");
    setBusy(true);
    try {
      const response = await fetch(signup ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(signup ? { ...account, name: String(form.get("name")), ...readProfile(form) } : account),
      });
      const body = (await response.json().catch(() => ({}))) as { user?: User; error?: string };
      if (!response.ok || !body.user) throw new Error(body.error ?? "Twiggy couldn't sign you in. Try again in a minute.");
      onSignedIn(body.user);
    } catch (problem) {
      setError(problem instanceof TypeError ? "You seem to be offline. Check your connection and try again." : (problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-5xl items-center gap-10 px-4 py-8 lg:grid-cols-[1fr_26rem] lg:gap-16">
      <div>
        <p className="text-lg font-bold tracking-tight text-primary">Twiggy</p>
        <h1 className="mt-3 max-w-lg text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl">Tell Genie what you want to eat</h1>
        <p className="mt-4 max-w-md text-base text-muted-foreground text-pretty sm:text-lg">
          It finds a dish that fits your diet, allergens, and budget, shows you the price, and orders only after you say yes.
        </p>
        <div aria-hidden className="mt-10 hidden max-w-md space-y-3 text-sm lg:block">
          <p className="ml-auto w-fit rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-primary-foreground">Something spicy under ₹300, no peanuts</p>
          <div className="rounded-xl border bg-card p-4">
            <div className="flex justify-between font-medium">
              <span>1 × Mysore Masala Dosa</span>
              <span>₹272</span>
            </div>
            <p className="mt-1 text-muted-foreground">Dosa Express 2, Mumbai</p>
          </div>
          <p className="ml-auto w-fit rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-primary-foreground">haan, order kar do</p>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-4 rounded-2xl border bg-card p-5 sm:p-6">
        <h2 className="text-xl font-semibold">{signup ? "Create your account" : "Welcome back"}</h2>
        {signup && (
          <div className="space-y-1.5">
            <Label htmlFor="name">Name</Label>
            <Input id="name" name="name" required autoComplete="name" placeholder="Asha Rao" />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" required autoComplete="email" placeholder="asha@example.com" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            required
            minLength={6}
            autoComplete={signup ? "new-password" : "current-password"}
            placeholder={signup ? "At least 6 characters" : undefined}
          />
        </div>
        {signup && <ProfileFields />}
        {error && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" className="h-10 w-full" disabled={busy}>
          {signup ? (busy ? "Creating account…" : "Create account") : busy ? "Logging in…" : "Log in"}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          {signup ? "Already have an account?" : "New to Twiggy?"}{" "}
          <button
            type="button"
            className="rounded font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={() => {
              setMode(signup ? "login" : "signup");
              setError("");
            }}
          >
            {signup ? "Log in" : "Create an account"}
          </button>
        </p>
      </form>
    </main>
  );
}
