"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { rupees } from "./types";

type Group = { code: string; status: "open" | "locked"; members: unknown[]; items: unknown[]; subtotal: number };

/** Start a group order, or see the one in progress. Friends add dishes from the shared link. */
export function GroupCard({ refreshKey, onChanged }: { refreshKey: string; onChanged: () => void }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/groups");
    if (response.ok) setGroup(((await response.json()) as { group: Group | null }).group);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the group is only known after a request
    void load();
  }, [load, refreshKey]);

  async function act(body?: object) {
    setError("");
    const response = await fetch(group && body ? `/api/groups/${group.code}` : "/api/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const data = (await response.json().catch(() => ({}))) as Group & { error?: string };
    if (!response.ok) return setError(data.error ?? "That didn't work. Try again.");
    await load();
    onChanged();
  }

  const link = group && typeof window !== "undefined" ? `${window.location.origin}/group/${group.code}` : "";
  return (
    <section className="mb-5 rounded-xl border bg-background p-3 text-sm">
      {!group ? (
        <div className="flex items-center justify-between gap-3">
          <span>Ordering with friends?</span>
          <Button variant="outline" size="sm" className="bg-card" onClick={() => void act()}>
            Start a group order
          </Button>
        </div>
      ) : (
        <>
          <p className="font-medium">{group.status === "open" ? "Group order open" : "Group order closed"}</p>
          <p className="text-muted-foreground">
            {group.members.length} joined, {group.items.length} {group.items.length === 1 ? "dish" : "dishes"}, {rupees(group.subtotal)}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {group.status === "open" && (
              <Button
                variant="outline"
                size="sm"
                className="bg-card"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    setCopied(true);
                  } catch {
                    setError(link);
                  }
                }}
              >
                {copied ? "Link copied" : "Copy invite link"}
              </Button>
            )}
            <Link href={`/group/${group.code}`} className="inline-flex h-7 items-center rounded-md border bg-card px-2.5 text-[0.8rem] font-medium">
              Open
            </Link>
            {group.status === "open" ? (
              <Button variant="outline" size="sm" className="bg-card" disabled={!group.items.length} onClick={() => void act({ action: "close" })}>
                Close
              </Button>
            ) : (
              <Button variant="outline" size="sm" className="bg-card" onClick={() => void act({ action: "reopen" })}>
                Reopen
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => void act({ action: "cancel" })}>
              Cancel
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="mt-2 break-all text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
