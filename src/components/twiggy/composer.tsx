import { ArrowUp, Mic, Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useVoice } from "./use-voice";

type Props = { busy: boolean; onSend: (text: string, spoken?: boolean) => void };

export function Composer({ busy, onSend }: Props) {
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState("");
  const voice = useVoice((heard) => onSend(heard, true), setProblem);

  function submit() {
    if (busy || !draft.trim()) return;
    onSend(draft);
    setDraft("");
    setProblem("");
  }

  return (
    <form
      className="mx-auto w-full max-w-3xl"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {problem && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {problem}
        </p>
      )}
      <div className="flex items-end gap-1.5 rounded-2xl border border-input bg-card p-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/40">
        <Textarea
          aria-label="Message Genie"
          rows={1}
          maxLength={500}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
          placeholder={voice.listening ? "Listening…" : "What would you like to eat?"}
          className="max-h-32 min-h-10 flex-1 resize-none border-0 bg-transparent px-2.5 py-2 text-base shadow-none focus-visible:ring-0 md:text-base"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={`size-10 rounded-xl ${voice.listening ? "bg-accent text-accent-foreground hover:bg-accent" : ""}`}
          aria-label={voice.listening ? "Stop listening" : "Speak your order"}
          aria-pressed={voice.listening}
          disabled={busy}
          onClick={() => {
            setProblem("");
            voice.toggle();
          }}
        >
          {voice.listening ? <Square /> : <Mic />}
        </Button>
        <Button type="submit" size="icon" className="size-10 rounded-xl" aria-label="Send" disabled={busy || !draft.trim()}>
          <ArrowUp />
        </Button>
      </div>
    </form>
  );
}
