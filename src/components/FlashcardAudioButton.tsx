import { useEffect, useRef, useState } from "react";
import { Volume2 } from "lucide-react";
import { Button } from "./ui/button";

export default function FlashcardAudioButton({ onPlay }: { onPlay: (allVoices: boolean) => void }) {
  const press = useRef<{ id: number; x: number; y: number; started: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClick = useRef(false);
  const [holding, setHolding] = useState(false);
  const [ready, setReady] = useState(false);
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    press.current = null;
    setHolding(false);
    setReady(false);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  return (
    <Button
      type="button"
      variant="secondary"
      size="icon"
      className={`relative size-11 select-none sm:size-9 ${ready ? "ring-2 ring-primary" : ""}`}
      style={{ touchAction: "pan-y", WebkitTouchCallout: "none" }}
      title="Play English (0). Hold, or press Shift+Enter, to hear all voices."
      aria-label="Play English audio. Hold for all voices, then release. Keyboard: Shift+Enter."
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        cancel();
        suppressClick.current = false;
        press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, started: Date.now() };
        setHolding(true);
        timer.current = setTimeout(() => setReady(true), 900);
      }}
      onPointerMove={(event) => {
        const start = press.current;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
          suppressClick.current = true;
          cancel();
        }
      }}
      onPointerUp={(event) => {
        const start = press.current;
        if (!start || start.id !== event.pointerId) return;
        const allVoices = Date.now() - start.started >= 900;
        suppressClick.current = true;
        cancel();
        onPlay(allVoices);
      }}
      onPointerCancel={() => {
        suppressClick.current = true;
        cancel();
      }}
      onPointerLeave={() => {
        if (press.current) {
          suppressClick.current = true;
          cancel();
        }
      }}
      onBlur={cancel}
      onClick={(event) => {
        if (suppressClick.current && event.detail !== 0) return;
        onPlay(event.shiftKey);
      }}
    >
      <Volume2 />
      {holding && (
        <>
          <span
            aria-hidden="true"
            className={`absolute inset-x-1 bottom-1 h-0.5 rounded bg-primary ${ready ? "" : "animate-pulse"}`}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-full right-0 z-10 mb-2 rounded bg-popover px-2 py-1 text-xs text-popover-foreground shadow"
          >
            {ready ? "Release for all voices" : "Hold for all voices"}
          </span>
        </>
      )}
      <span className="sr-only" role="status">
        {ready ? "Release to play all voices" : ""}
      </span>
    </Button>
  );
}
