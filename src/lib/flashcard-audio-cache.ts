export type EnglishVoiceSlot = "EN1" | "EN2" | "EN3";
export interface FlashcardAudioSource {
  url: string;
  voice_slot: EnglishVoiceSlot;
}
type AudioVariant = "primary" | EnglishVoiceSlot;
export interface FlashcardAudioCacheDependencies {
  resolveAudioUrl: (phraseId: string, variant: AudioVariant) => Promise<FlashcardAudioSource | null>;
  fetchAudio: (url: string) => Promise<Blob>;
  createObjectUrl: (audio: Blob) => string;
  revokeObjectUrl: (url: string) => void;
}

const browserDependencies: Pick<FlashcardAudioCacheDependencies, "fetchAudio" | "createObjectUrl" | "revokeObjectUrl"> =
  {
    fetchAudio: async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Could not prefetch audio: HTTP ${response.status}`);
      return response.blob();
    },
    createObjectUrl: (audio) => URL.createObjectURL(audio),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
  };

/**
 * Keeps only a small, sliding window of compressed audio files in browser memory.
 * A request in flight is shared by prefetch and an immediate user click.
 */
export class FlashcardAudioCache {
  private readonly entries = new Map<string, { phraseId: string; url: string; voiceSlot: EnglishVoiceSlot }>();
  private readonly pending = new Map<string, Promise<string | null>>();
  private windowPhraseIds: Set<string> | null = null;
  private disposed = false;

  constructor(private readonly dependencies: FlashcardAudioCacheDependencies) {}

  static forBrowser(resolveAudioUrl: FlashcardAudioCacheDependencies["resolveAudioUrl"]): FlashcardAudioCache {
    return new FlashcardAudioCache({ resolveAudioUrl, ...browserDependencies });
  }

  peek(phraseId: string, variant: AudioVariant = "primary"): string | null {
    return this.entries.get(`${phraseId}:${variant}`)?.url ?? null;
  }

  primaryVoiceSlot(phraseId: string): EnglishVoiceSlot | undefined {
    return this.entries.get(`${phraseId}:primary`)?.voiceSlot;
  }

  async get(phraseId: string, variant: AudioVariant = "primary"): Promise<string | null> {
    if (this.disposed) return null;
    const key = `${phraseId}:${variant}`;
    const cached = this.entries.get(key);
    if (cached) {
      // Refresh the insertion order so this entry is retained when the window moves.
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached.url;
    }

    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;

    const request = this.load(phraseId, variant);
    this.pending.set(key, request);
    try {
      return await request;
    } finally {
      this.pending.delete(key);
    }
  }

  /** Prefetches the supplied sliding window and releases every older audio blob. */
  async prefetchWindow(phraseIds: string[]): Promise<void> {
    const uniquePhraseIds = [...new Set(phraseIds)];
    const keep = new Set(uniquePhraseIds);
    this.windowPhraseIds = keep;

    for (const [key, entry] of this.entries) {
      if (!keep.has(entry.phraseId)) {
        this.entries.delete(key);
        this.dependencies.revokeObjectUrl(entry.url);
      }
    }

    await Promise.all(uniquePhraseIds.map((phraseId) => this.get(phraseId)));
  }

  dispose(): void {
    this.disposed = true;
    this.windowPhraseIds = new Set();
    for (const entry of this.entries.values()) this.dependencies.revokeObjectUrl(entry.url);
    this.entries.clear();
    this.pending.clear();
  }

  private async load(phraseId: string, variant: AudioVariant): Promise<string | null> {
    try {
      const source = await this.dependencies.resolveAudioUrl(phraseId, variant);
      if (!source) return null;
      const audio = await this.dependencies.fetchAudio(source.url);
      const objectUrl = this.dependencies.createObjectUrl(audio);
      if (this.disposed || (this.windowPhraseIds && !this.windowPhraseIds.has(phraseId))) {
        this.dependencies.revokeObjectUrl(objectUrl);
        return null;
      }
      this.entries.set(`${phraseId}:${variant}`, { phraseId, url: objectUrl, voiceSlot: source.voice_slot });
      return objectUrl;
    } catch {
      // Audio is optional. Playback can retry on a later click or window update.
      return null;
    }
  }
}
