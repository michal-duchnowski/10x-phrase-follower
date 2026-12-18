import { afterEach, describe, expect, it, vi } from "vitest";
import { FlashcardAudioPlayer } from "./flashcard-audio-player";
import { FlashcardAudioCache, type EnglishVoiceSlot } from "./flashcard-audio-cache";

class AudioStub extends EventTarget {
  src = "";
  ended = false;
  sources: string[] = [];
  play = vi.fn(async () => {
    this.ended = false;
    this.sources.push(this.src);
  });
  pause = vi.fn();
  end() {
    this.ended = true;
    this.dispatchEvent(new Event("ended"));
  }
}

async function setup(firstSlot: EnglishVoiceSlot = "EN1") {
  const resolveAudioUrl = vi.fn(async (_id: string, variant: string) => ({
    url: variant === "primary" ? firstSlot : variant,
    voice_slot: (variant === "primary" ? firstSlot : variant) as EnglishVoiceSlot,
  }));
  let blobNumber = 0;
  const cache = new FlashcardAudioCache({
    resolveAudioUrl,
    fetchAudio: async () => new Blob(),
    createObjectUrl: () => `blob:${++blobNumber}`,
    revokeObjectUrl: vi.fn(),
  });
  await cache.prefetchWindow(["one"]);
  const audio = new AudioStub();
  const player = new FlashcardAudioPlayer(audio as unknown as HTMLAudioElement, cache, "silence");
  return { player, audio, cache, resolveAudioUrl };
}

afterEach(() => vi.useRealTimers());

describe("flashcard audio playback", () => {
  it("starts cached audio synchronously and never fetches other voices on a short click", async () => {
    const { player, audio, resolveAudioUrl } = await setup();
    const playing = player.play("one");
    expect(audio.play).toHaveBeenCalledOnce();
    await playing;
    expect(resolveAudioUrl).toHaveBeenCalledTimes(1);
  });

  it("plays all voices on the same element with 800ms gaps and downloads extras during EN1", async () => {
    vi.useFakeTimers();
    const { player, audio, resolveAudioUrl } = await setup();
    const playing = player.play("one", true);
    await vi.advanceTimersByTimeAsync(0);
    expect(resolveAudioUrl.mock.calls.map((call) => call[1])).toEqual(["primary", "EN2", "EN3"]);
    audio.end();
    await vi.advanceTimersByTimeAsync(799);
    expect(audio.sources).toEqual(["blob:1"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(audio.sources).toEqual(["blob:1", "blob:2"]);
    audio.end();
    await vi.advanceTimersByTimeAsync(800);
    await playing;
    expect(audio.sources).toEqual(["blob:1", "blob:2", "blob:3"]);
  });

  it("cancels the queue during a gap, and a new click supersedes it", async () => {
    vi.useFakeTimers();
    const { player, audio } = await setup();
    const playing = player.play("one", true);
    await vi.advanceTimersByTimeAsync(0);
    audio.end();
    await vi.advanceTimersByTimeAsync(400);
    await player.play("one");
    await vi.advanceTimersByTimeAsync(1000);
    await playing;
    expect(audio.sources).toEqual(["blob:1", "blob:1"]);
  });

  it("stops a pending download from starting playback after the card changes", async () => {
    const { player, audio, cache } = await setup();
    let finish!: (value: string | null) => void;
    vi.spyOn(cache, "peek").mockReturnValue(null);
    vi.spyOn(cache, "get").mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const playing = player.play("one", true);
    await Promise.resolve();
    player.stop();
    finish("late-audio");
    await playing;
    expect(audio.sources).toEqual(["silence"]);
  });

  it("does not repeat EN2 when it is the first available voice", async () => {
    vi.useFakeTimers();
    const { player, audio, resolveAudioUrl } = await setup("EN2");
    const playing = player.play("one", true);
    await vi.advanceTimersByTimeAsync(0);
    expect(resolveAudioUrl.mock.calls.map((call) => call[1])).toEqual(["primary", "EN3"]);
    audio.end();
    await vi.advanceTimersByTimeAsync(800);
    await playing;
    expect(audio.sources).toEqual(["blob:1", "blob:2"]);
  });
});
