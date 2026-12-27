import { Minus, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DietMark } from "./diet-mark";
import { rupees, type Cart } from "./types";

type Props = {
  cart: Cart | null;
  busy: boolean;
  onQuantity: (dishId: string, quantity: number) => void;
  onClear: () => void;
  onReview: () => void;
};

export function CartPanel({ cart, busy, onQuantity, onClear, onReview }: Props) {
  if (!cart?.items.length) {
    return <p className="text-sm text-muted-foreground">Nothing here yet. Dishes Genie picks will show up in this cart.</p>;
  }
  const note = cart.over_high_value ? "Above ₹2,000" : cart.over_budget ? "Above your usual budget" : null;
  return (
    <div>
      <p className="font-medium">{cart.restaurant?.name}</p>
      {cart.eta_minutes != null && <p className="text-sm text-muted-foreground">About {cart.eta_minutes} minutes</p>}
      <ul className="mt-3 divide-y border-y">
        {cart.items.map((item) => (
          <li key={item.dish_id} className="py-3">
            <div className="flex gap-2.5">
              <DietMark type={item.veg_type} />
              <span className="min-w-0 flex-1">{item.name}</span>
              <span className="tabular-nums">{rupees(item.line_total)}</span>
            </div>
            <div className="mt-2 flex items-center gap-1 pl-6">
              <Button type="button" variant="outline" size="icon" disabled={busy} aria-label={`One less ${item.name}`} onClick={() => onQuantity(item.dish_id, item.quantity - 1)}>
                {item.quantity === 1 ? <Trash2 /> : <Minus />}
              </Button>
              <span className="w-8 text-center tabular-nums" aria-label="Quantity">
                {item.quantity}
              </span>
              <Button type="button" variant="outline" size="icon" disabled={busy || item.quantity >= 20} aria-label={`One more ${item.name}`} onClick={() => onQuantity(item.dish_id, item.quantity + 1)}>
                <Plus />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-between text-base font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{rupees(cart.subtotal)}</span>
      </div>
      {note && <p className="mt-1 text-sm text-muted-foreground">{note}. Genie will ask twice before ordering.</p>}
      <div className="mt-4 flex gap-2">
        <Button type="button" className="h-10 flex-1" disabled={busy} onClick={onReview}>
          Review order
        </Button>
        <Button type="button" variant="ghost" className="h-10" disabled={busy} onClick={onClear}>
          Clear
        </Button>
      </div>
    </div>
  );
}
