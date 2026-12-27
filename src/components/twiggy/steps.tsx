import { ChevronRight, CircleAlert, Check } from "lucide-react";
import type { Step } from "./types";

/** What Genie did to reach a reply: one plain line per tool call, closed until opened. */
export function Steps({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  const seconds = steps.reduce((sum, step) => sum + step.ms, 0) / 1000;
  return (
    <details className="group text-sm">
      <summary className="-ml-1 flex w-fit cursor-pointer list-none items-center gap-1 rounded-md py-1 pr-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
        How Genie got here: {steps.length} {steps.length === 1 ? "step" : "steps"}, {seconds < 0.1 ? "under 0.1" : seconds.toFixed(1)} s
      </summary>
      <ol className="mt-1 space-y-2 rounded-lg border bg-background px-3 py-2.5">
        {steps.map((step, index) => (
          <li key={index} className="flex gap-2.5">
            {step.isError ? (
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Failed" />
            ) : (
              <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Done" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block">{step.summary}</span>
              <span className="block text-xs text-muted-foreground">
                {step.tool}, {step.ms} ms
              </span>
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}
