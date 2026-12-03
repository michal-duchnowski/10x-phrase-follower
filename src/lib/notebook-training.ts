import type { LearnDirection, LearnManifestDTO } from "../types";

export type TrainingDirection = LearnDirection | "both";

export function parseTrainingDirection(value: string | null): TrainingDirection {
  return value === "en_to_pl" || value === "pl_to_en" ? value : "both";
}

export interface TrainingCard {
  direction_id: string;
  phrase_id: string;
  direction: "en_to_pl" | "pl_to_en";
  prompt_text: string;
  expected_answer: string;
  en_text: string;
  pl_text: string;
  learning_hint_markdown: string | null;
  image_url?: string | null;
}

/** Selected directions enter one shuffled queue, without creating saved flashcards. */
export function createNotebookTrainingCards(
  phrases: LearnManifestDTO["phrases"],
  trainingDirection: TrainingDirection = "both"
): TrainingCard[] {
  const directions = trainingDirection === "both" ? (["en_to_pl", "pl_to_en"] as const) : [trainingDirection];
  const cards = phrases.flatMap((phrase) =>
    directions.map((direction) => ({
      direction_id: `${phrase.id}:${direction}`,
      phrase_id: phrase.id,
      direction,
      prompt_text: direction === "en_to_pl" ? phrase.en_text : phrase.pl_text,
      expected_answer: direction === "en_to_pl" ? phrase.pl_text : phrase.en_text,
      en_text: phrase.en_text,
      pl_text: phrase.pl_text,
      learning_hint_markdown: phrase.learning_hint_markdown,
      image_url: phrase.image_url ?? null,
    }))
  );
  for (let index = cards.length - 1; index > 0; index--) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [cards[index], cards[randomIndex]] = [cards[randomIndex], cards[index]];
  }
  return cards;
}
