import { Clock, MapPin } from "lucide-react";
import { DietMark } from "./diet-mark";
import { rupees, type Preview } from "./types";

export function PreviewCard({ preview }: { preview: Preview }) {
  return (
    <section aria-label="Order preview" className="max-w-md rounded-xl border bg-card">
      <h3 className="border-b px-4 py-3 font-semibold">{preview.restaurant}</h3>
      <ul className="space-y-2 px-4 py-3">
        {preview.items.map((item) => (
          <li key={item.name} className="flex gap-2.5">
            <DietMark type={item.veg_type} />
            <span className="flex-1">
              {item.quantity} × {item.name}
            </span>
            <span className="tabular-nums">{rupees(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t px-4 py-3 font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{rupees(preview.subtotal)}</span>
      </div>
      <div className="space-y-1 rounded-b-xl bg-background px-4 py-3 text-sm text-muted-foreground">
        <p className="flex gap-2">
          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden /> About {preview.eta_minutes} minutes
        </p>
        <p className="flex gap-2">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden /> <span className="min-w-0 break-words">{preview.address_line}</span>
        </p>
        {preview.second_ask && <p className="pt-1 text-foreground">{preview.second_ask}</p>}
      </div>
    </section>
  );
}
