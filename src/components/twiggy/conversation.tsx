import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { OrderCard } from "./order-card";
import { PreviewCard } from "./preview-card";
import { Steps } from "./steps";
import { rupees, type Message, type Order, type User } from "./types";

type Props = {
  user: User;
  messages: Message[];
  orders: Record<string, Order>;
  busy: boolean;
  onSend: (text: string) => void;
};

export function Conversation({ user, messages, orders, busy, onSend }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  // An order can come up in several replies. Its live card belongs to the latest one.
  const cardAt = new Map(messages.map((message, index) => [message.orderId, index]));

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4" role="log" aria-label="Conversation with Genie">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-5 py-6">
        {!messages.length && <Welcome user={user} onSend={onSend} />}
        {messages.map((message, index) => {
          if (message.role === "user") {
            return (
              <p key={index} className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 break-words whitespace-pre-wrap text-primary-foreground">
                {message.content}
              </p>
            );
          }
          const last = index === messages.length - 1;
          const order = message.orderId && cardAt.get(message.orderId) === index ? orders[message.orderId] : null;
          return (
            <div key={index} className="space-y-3">
              {message.content ? (
                <p className={`max-w-prose break-words whitespace-pre-wrap ${message.failed ? "text-destructive" : ""}`} role={message.failed ? "alert" : undefined}>
                  {message.content}
                </p>
              ) : (
                last && busy && <Working step={message.steps?.at(-1)?.summary} />
              )}
              {message.preview && <PreviewCard preview={message.preview} />}
              {order && <OrderCard order={order} />}
              {last && !busy && <Answers message={message} onSend={onSend} />}
              {!(last && busy) && <Steps steps={message.steps ?? []} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Working({ step }: { step?: string }) {
  return (
    <p role="status" className="flex items-center gap-2.5 text-muted-foreground">
      <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden />
      {step ?? "Working on it"}
    </p>
  );
}

function Answers({ message, onSend }: { message: Message; onSend: (text: string) => void }) {
  if (message.waiting) {
    const { preview } = message;
    return (
      <div className="flex flex-wrap gap-2">
        <Button className="h-10 px-4" onClick={() => onSend("yes")}>
          {!preview ? "Yes, place the order" : preview.second_ask ? "Continue" : `Place order for ${rupees(preview.subtotal)}`}
        </Button>
        <Button variant="outline" className="h-10 bg-card px-4" onClick={() => onSend("no")}>
          Not now
        </Button>
      </div>
    );
  }
  if (!message.choices?.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {message.choices.map((choice) => (
        <Button key={choice} variant="outline" className="h-auto min-h-10 bg-card px-4 py-2 text-left whitespace-normal" onClick={() => onSend(choice)}>
          {choice}
        </Button>
      ))}
    </div>
  );
}

/** Openers that find a dish in all six cities. */
const IDEAS: Record<string, string[]> = {
  veg: ["Something spicy under ₹300 that arrives in 45 minutes", "A light meal for two", "Jaldi kuch chahiye, ₹250 ke andar"],
  jain: ["A light Jain meal", "Something for two that arrives in 45 minutes", "Jain khana, jaldi chahiye"],
  eggetarian: ["Something spicy under ₹300", "A light meal for two", "Jaldi kuch chahiye, ₹250 ke andar"],
  nonveg: ["Spicy chicken under ₹450", "A light meal for two", "Jaldi kuch chahiye, ₹250 ke andar"],
};

function Welcome({ user, onSend }: { user: User; onSend: (text: string) => void }) {
  return (
    <div className="my-auto">
      <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">What would you like to eat, {user.name.split(" ")[0]}?</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">
        Write in English or Hinglish. Genie shows you the dish, price, and delivery time first, and orders only after you say yes.
      </p>
      <div className="mt-5 flex flex-col items-start gap-2">
        {(IDEAS[user.diet] ?? IDEAS.veg).map((idea) => (
          <Button key={idea} variant="outline" className="h-auto min-h-10 bg-card px-4 py-2 text-left text-base font-normal whitespace-normal" onClick={() => onSend(idea)}>
            {idea}
          </Button>
        ))}
      </div>
    </div>
  );
}
