"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AuthScreen } from "./auth-screen";
import type { User } from "./types";
import { Workspace } from "./workspace";

type Session = { state: "loading" } | { state: "failed" } | { state: "out" } | { state: "in"; user: User };

export function GenieApp() {
  const [session, setSession] = useState<Session>({ state: "loading" });

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/me");
      if (response.status === 401) return setSession({ state: "out" });
      if (!response.ok) throw new Error();
      setSession({ state: "in", user: ((await response.json()) as { user: User }).user });
    } catch {
      setSession({ state: "failed" });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the session is only known after a request
    void load();
  }, [load]);

  if (session.state === "loading") {
    return (
      <main className="grid min-h-dvh place-items-center text-muted-foreground" role="status">
        Loading Twiggy…
      </main>
    );
  }
  if (session.state === "failed") {
    return (
      <main className="grid min-h-dvh place-items-center px-4 text-center">
        <div>
          <h1 className="text-xl font-semibold">Twiggy isn&apos;t responding</h1>
          <p className="mt-2 max-w-sm text-muted-foreground">Check your connection, then try again. Your cart and orders are saved.</p>
          <Button
            className="mt-4 h-10 px-4"
            onClick={() => {
              setSession({ state: "loading" });
              void load();
            }}
          >
            Try again
          </Button>
        </div>
      </main>
    );
  }
  if (session.state === "out") return <AuthScreen onSignedIn={(user) => setSession({ state: "in", user })} />;
  return (
    <Workspace
      key={session.user.email}
      user={session.user}
      onUser={(user) => setSession({ state: "in", user })}
      onSignedOut={() => setSession({ state: "out" })}
    />
  );
}
