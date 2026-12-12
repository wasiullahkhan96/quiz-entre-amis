import { z } from "zod";
import type { Locale } from "@/i18n/config";

/** Answer time choices offered in the editor (seconds), same as the original app. */
export const DURATIONS = [10, 15, 20, 30, 45, 60] as const;

/** Storage path of an uploaded question image: `<quiz id>/<random>.<ext>`. */
const IMAGE_PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{8,64}\.(jpg|png|webp)$/;

export const questionSchema = z
  .object({
    q: z.string().trim().min(1).max(300),
    a: z.array(z.string().trim().min(1).max(120)).min(2).max(4),
    c: z.number().int().min(0),
    t: z.union(DURATIONS.map((d) => z.literal(d))),
    kind: z.enum(["person","song"]).optional(),
    audio: z.string().regex(/^[0-9a-f-]{36}\/[A-Za-z0-9_-]{8,64}\.(mp3|wav|m4a)$/).optional(),
    img: z.string().regex(IMAGE_PATH).optional(),
  })
  .refine((q) => q.c < q.a.length, { message: "Correct answer must be one of the answers", path: ["c"] });

export type Question = z.infer<typeof questionSchema>;

export const quizSchema = z.object({
  title: z.string().trim().max(120),
  locale: z.enum(["fr", "en"]),
  questions: z.array(questionSchema).min(1).max(50),
});

export type QuizInput = z.infer<typeof quizSchema>;

/** What a player's phone may know about the current question: never the answer. */
export type PublicQuestion = Omit<Question, "c">;
export const toPublicQuestion = ({ c: _hidden, ...rest }: Question): PublicQuestion => rest;

/** Starter questions shown in a brand-new quiz (the original app's sample set). */
export const SAMPLE_QUESTIONS: Record<Locale, Question[]> = {
  fr: [
    { q: "Quelle est la capitale de l'Australie ?", a: ["Sydney", "Canberra", "Melbourne", "Perth"], c: 1, t: 20 },
    { q: "Combien de cœurs possède une pieuvre ?", a: ["1", "3", "8"], c: 1, t: 20 },
    { q: "Mars est surnommée la planète bleue.", a: ["Vrai", "Faux"], c: 1, t: 10 },
    { q: "En quelle année l'homme a-t-il marché sur la Lune ?", a: ["1965", "1969", "1972", "1959"], c: 1, t: 20 },
    { q: "Quel est le plus long fleuve de France ?", a: ["La Seine", "Le Rhône", "La Loire"], c: 2, t: 20 },
    { q: "Quel animal est le plus rapide sur terre ?", a: ["Le guépard", "Le lion", "L'antilope", "Le cheval"], c: 0, t: 15 },
    { q: "Un hexagone a 6 côtés.", a: ["Vrai", "Faux"], c: 0, t: 10 },
    { q: "Qui a peint « La Nuit étoilée » ?", a: ["Monet", "Picasso", "Van Gogh", "Dalí"], c: 2, t: 20 },
  ],
  en: [
    { q: "What is the capital of Australia?", a: ["Sydney", "Canberra", "Melbourne", "Perth"], c: 1, t: 20 },
    { q: "How many hearts does an octopus have?", a: ["1", "3", "8"], c: 1, t: 20 },
    { q: "Mars is nicknamed the blue planet.", a: ["True", "False"], c: 1, t: 10 },
    { q: "In which year did humans first walk on the Moon?", a: ["1965", "1969", "1972", "1959"], c: 1, t: 20 },
    { q: "What is the longest river in France?", a: ["The Seine", "The Rhône", "The Loire"], c: 2, t: 20 },
    { q: "Which is the fastest land animal?", a: ["The cheetah", "The lion", "The antelope", "The horse"], c: 0, t: 15 },
    { q: "A hexagon has 6 sides.", a: ["True", "False"], c: 0, t: 10 },
    { q: "Who painted “The Starry Night”?", a: ["Monet", "Picasso", "Van Gogh", "Dalí"], c: 2, t: 20 },
  ],
};
