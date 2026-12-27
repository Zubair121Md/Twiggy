import { rupees, type Order } from "./types";

const STAGES = [
  { status: "PLACED", label: "Placed", now: "Waiting for the restaurant to accept" },
  { status: "ACCEPTED", label: "Accepted", now: "The restaurant accepted your order" },
  { status: "PREPARING", label: "Cooking", now: "Your food is being cooked" },
  { status: "OUT_FOR_DELIVERY", label: "On the way", now: "Your order is on its way" },
  { status: "DELIVERED", label: "Delivered", now: "Delivered. Enjoy your meal" },
];

export function OrderCard({ order }: { order: Order }) {
  const cancelled = order.status === "CANCELLED";
  const stage = STAGES.findIndex(({ status }) => status === order.status);
  const active = !cancelled && order.status !== "DELIVERED";
  return (
    <section aria-label={`Order ${order.order_id}`} className="max-w-md rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold" aria-live="polite">
            {cancelled ? "Order cancelled" : STAGES[stage]?.now}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{order.restaurant.name}</p>
        </div>
        <span className="font-semibold tabular-nums">{rupees(order.total)}</span>
      </div>
      {!cancelled && (
        <ol className="mt-4 grid grid-cols-5 gap-1.5">
          {STAGES.map(({ status, label }, index) => (
            <li key={status} aria-current={index === stage ? "step" : undefined}>
              <span
                className={`block h-1.5 rounded-full transition-colors duration-500 ${index < stage || order.status === "DELIVERED" ? "bg-primary" : index === stage ? "animate-pulse bg-accent" : "bg-muted"}`}
              />
              <span className={`mt-1.5 block text-xs ${index === stage ? "font-medium" : "text-muted-foreground"}`}>{label}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-sm text-muted-foreground">{order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Order {order.order_id}
        {active && `. Estimated ${order.eta_minutes} min; this demo moves faster.`}
      </p>
    </section>
  );
}
