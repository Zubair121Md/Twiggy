"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ProfileFields, readProfile } from "./profile-fields";
import type { User } from "./types";

type Props = {
  user: User;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUser: (user: User) => void;
  onLogOut: () => void;
};

export function ProfileSheet({ user, open, onOpenChange, onUser, onLogOut }: Props) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const profile = readProfile(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const body = (await response.json().catch(() => ({}))) as { user?: User; error?: string };
      if (!response.ok || !body.user) throw new Error(body.error);
      onUser(body.user);
      onOpenChange(false);
    } catch (problem) {
      setError((problem as Error).message || "Your changes weren't saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="text-lg">Your profile</SheetTitle>
          <SheetDescription>
            Signed in as {user.name}, {user.email}. Genie follows these rules for every order.
          </SheetDescription>
        </SheetHeader>
        <form onSubmit={save} className="space-y-4 px-4">
          <ProfileFields user={user} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="h-10 w-full" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </form>
        <ConnectAssistant />
        <div className="mt-auto border-t p-4">
          <Button variant="ghost" className="h-10" onClick={onLogOut}>
            Log out
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Issues a personal token so the same cart and rules work from another MCP client. */
function ConnectAssistant() {
  const [access, setAccess] = useState<{ url: string; token: string } | null>(null);
  const [message, setMessage] = useState("");

  async function create() {
    setMessage("");
    try {
      const response = await fetch("/api/me", { method: "POST" });
      if (!response.ok) throw new Error();
      const { token } = (await response.json()) as { token: string };
      setAccess({ token, url: `${window.location.origin}/mcp` });
    } catch {
      setMessage("The token wasn't created. Try again.");
    }
  }

  async function copy(value: string, name: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(`${name} copied.`);
    } catch {
      setMessage(`Select the ${name.toLowerCase()} above and copy it.`);
    }
  }

  return (
    <section className="space-y-3 border-t px-4 pt-4 text-sm">
      <div>
        <h3 className="font-medium">Order from another assistant</h3>
        <p className="mt-1 text-muted-foreground">
          Any MCP client can use your cart and rules with a personal token. A new token replaces the old one, so keep it private.
        </p>
      </div>
      {access &&
        [
          ["Server address", access.url],
          ["Token", access.token],
        ].map(([name, value]) => (
          <div key={name}>
            <p className="text-muted-foreground">{name}</p>
            <div className="mt-1 flex items-center gap-2">
              <code className="min-w-0 flex-1 rounded-md bg-muted px-2 py-1.5 text-xs break-all">{value}</code>
              <Button type="button" variant="outline" size="sm" aria-label={`Copy ${name.toLowerCase()}`} onClick={() => void copy(value, name)}>
                Copy
              </Button>
            </div>
          </div>
        ))}
      <Button type="button" variant="outline" className="h-9" onClick={() => void create()}>
        {access ? "Create a new token" : "Create a token"}
      </Button>
      <p role="status">{message}</p>
    </section>
  );
}
