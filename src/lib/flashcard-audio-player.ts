import { FlashcardAudioCache, type EnglishVoiceSlot } from "./flashcard-audio-cache";

/** One media element retains the mobile browser's playback permission across voices. */
export class FlashcardAudioPlayer {
  private playback: AbortController | null = null;

  constructor(
    private readonly audio: HTMLAudioElement,
    private readonly cache: FlashcardAudioCache,
    private readonly unlockUrl: string
  ) {}

  stop(): void {
    this.playback?.abort();
    this.playback = null;
    this.audio.pause();
  }

  async play(phraseId: string, allVoices = false): Promise<void> {
    this.stop();
    const controller = new AbortController();
    this.playback = controller;
    const { signal } = controller;
    try {
      // Call play synchronously in the release/click handler, before any network await.
      const cached = this.cache.peek(phraseId);
      this.audio.src = cached ?? this.unlockUrl;
      const started = this.audio.play();
      await started;
      const primary = cached ?? (await this.cache.get(phraseId));
      if (signal.aborted) return;
      if (!primary) throw new Error("No English audio available");
      if (!cached) {
        this.audio.src = primary;
        await this.audio.play();
      }
      if (!allVoices || signal.aborted) return;

      const slots: EnglishVoiceSlot[] = ["EN1", "EN2", "EN3"];
      const firstSlot = this.cache.primaryVoiceSlot(phraseId) ?? "EN1";
      // Download only on demand, while the first voice is already playing.
      const remaining = slots.slice(slots.indexOf(firstSlot) + 1).map((slot) => this.cache.get(phraseId, slot));
      for (const next of remaining) {
        if (!(await this.waitForEnd(signal))) return;
        const url = await next;
        if (signal.aborted) return;
        if (!url) continue;
        if (!(await this.waitForGap(signal))) return;
        this.audio.src = url;
        await this.audio.play();
      }
    } catch (error) {
      if (!signal.aborted) {
        this.stop();
        throw error;
      }
    }
  }

  private waitForEnd(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    if (this.audio.ended) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this.audio.removeEventListener("ended", ended);
        this.audio.removeEventListener("error", failed);
        signal.removeEventListener("abort", aborted);
      };
      const ended = () => {
        cleanup();
        resolve(true);
      };
      const aborted = () => {
        cleanup();
        resolve(false);
      };
      const failed = () => {
        cleanup();
        reject(new Error("Audio playback failed"));
      };
      this.audio.addEventListener("ended", ended);
      this.audio.addEventListener("error", failed);
      signal.addEventListener("abort", aborted, { once: true });
    });
  }

  private waitForGap(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const finish = (completed: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        resolve(completed);
      };
      const abort = () => finish(false);
      const timer = setTimeout(() => finish(true), 800);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
}
