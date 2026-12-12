"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Clip } from "@/components/party/Clip";
import { COLORS, KEYS } from "@/components/answerStyle";
import type { Locale } from "@/i18n/config";
import { fmt } from "@/i18n/format";
import type { Dictionary } from "@/i18n/get-dictionary";
import { api, type EditableQuiz } from "@/lib/client/api";
import { copyText } from "@/lib/client/copyText";
import { resizeImage } from "@/lib/client/resizeImage";
import { editLink, store } from "@/lib/client/store";
import type { GameResult } from "@/lib/game/types";
import { DURATIONS, type Question, questionSchema, SAMPLE_QUESTIONS } from "@/lib/quiz";
import s from "./editor.module.css";

export type EditorT = Pick<Dictionary, "editor" | "quiz" | "results" | "host" | "common">;

type DraftQuestion = Question & { key: string };
// React list keys only need to be unique on this page. (crypto.randomUUID would
// crash on plain-http pages, where browsers don't provide it.)
let nextKey = 0;
const withKey = (q: Question): DraftQuestion => ({ ...q, key: `q${nextKey++}` });
const blank = (): DraftQuestion => withKey({ q: "", a: ["", ""], c: 0, t: 20 });

const SAVE_DELAY = 800;
const RETRY_DELAY = 3000;

/** First problem that blocks saving, as a message, or null. */
function problemOf(questions: DraftQuestion[], t: EditorT["editor"]): string | null {
  if (!questions.length) return t.needOne;
  if (questions.length > 50) return t.tooMany;
  const bad = questions.findIndex((q) => !questionSchema.safeParse(q).success);
  return bad >= 0 ? fmt(t.invalid, { n: bad + 1 }) : null;
}

export function QuizEditor({ lang, quiz, token, t }: { lang: Locale; quiz: EditableQuiz; token: string; t: EditorT }) {
  const router = useRouter();
  const e = t.editor;
  const [title, setTitle] = useState(quiz.title);
  const [questions, setQuestions] = useState<DraftQuestion[]>(() => quiz.questions.map(withKey));
  const [imageUrls, setImageUrls] = useState(quiz.imageUrls);
  /** Bumped on every edit; the save loop runs until savedRev catches up. */
  const [rev, setRev] = useState(0);
  const [savedRev, setSavedRev] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState<string | null>(null);
  const [hosting, setHosting] = useState(false);
  const [copied, setCopied] = useState(false);

  const problem = problemOf(questions, e);
  const dirty = rev !== savedRev;

  const latest = useRef({ title, questions, rev });
  useEffect(() => {
    latest.current = { title, questions, rev };
  }, [title, questions, rev]);

  const save = useCallback(async () => {
    const { title, questions, rev } = latest.current;
    setSaving(true);
    try {
      await api.saveQuiz(quiz.id, token, {
        title: title.trim(),
        locale: quiz.locale,
        questions: questions.map(({ key: _key, ...q }) => q),
      });
      setSavedRev(rev);
      setSaveFailed(false);
      store.rememberQuiz({ id: quiz.id, token, title: title.trim(), savedAt: Date.now() });
      return true;
    } catch {
      setSaveFailed(true);
      setTimeout(() => setRetryTick((n) => n + 1), RETRY_DELAY);
      return false;
    } finally {
      setSaving(false);
    }
  }, [quiz.id, quiz.locale, token]);

  // Autosave shortly after the last edit, whenever the quiz is valid.
  useEffect(() => {
    if (!dirty || problem || saving) return;
    const timer = setTimeout(() => void save(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [dirty, problem, saving, rev, retryTick, save]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = (fn: (qs: DraftQuestion[]) => DraftQuestion[]) => {
    setQuestions(fn);
    setRev((r) => r + 1);
    setNote("");
  };
  const editQ = (i: number, patch: Partial<Question>) =>
    edit((qs) => qs.map((q, k) => (k === i ? { ...q, ...patch } : q)));

  const removeAnswer = (i: number, j: number) =>
    edit((qs) =>
      qs.map((q, k) => {
        if (k !== i || q.a.length <= 2) return q;
        const c = q.c === j ? 0 : q.c > j ? q.c - 1 : q.c;
        return { ...q, a: q.a.filter((_, x) => x !== j), c };
      }),
    );

  const addImage = async (i: number, file: File | undefined) => {
    if (!file) return;
    const key = questions[i].key;
    setUploading(key);
    setNote("");
    try {
      const blob = await resizeImage(file).catch(() => {
        throw new Error(e.imageError);
      });
      const { path, url } = await api.uploadImage(quiz.id, token, blob).catch(() => {
        throw new Error(e.imageUploadError);
      });
      setImageUrls((m) => ({ ...m, [path]: url }));
      edit((qs) => qs.map((q) => (q.key === key ? { ...q, img: path } : q)));
    } catch (err) {
      setNote(err instanceof Error ? err.message : e.imageUploadError);
    } finally {
      setUploading(null);
    }
  };

  const host = async () => {
    if (questions.some((q) => q.kind === "song" && !q.audio))
      return setNote(lang === "en" ? "Add a clip to each song round." : "Ajoute un extrait à chaque manche musicale.");
    if (problem) return setNote(e.fixFirst);
    setHosting(true);
    if (dirty && !(await save())) return setHosting(false);
    try {
      const game = await api.startGame(quiz.id, token);
      store.setHostToken(game.gameId, game.hostToken);
      router.push(`/${lang}/host/${game.gameId}`);
    } catch {
      setHosting(false);
    }
  };

  const status = note || problem || (saveFailed ? e.saveError : saving || dirty ? e.saving : e.saved);

  return (
    <>
      <h2>{e.heading}</h2>
      <p className="mute" style={{ textAlign: "center" }}>
        {e.intro}
      </p>

      <div className="card" style={{ margin: "24px 0 22px" }}>
        <label className="l" htmlFor="quiz-title" style={{ marginTop: 0 }}>
          {e.titleLabel}
        </label>
        <input
          id="quiz-title"
          value={title}
          maxLength={120}
          placeholder={e.titlePlaceholder}
          onChange={(ev) => {
            setTitle(ev.target.value);
            setRev((r) => r + 1);
          }}
        />
      </div>

      {questions.map((q, i) => (
        <section key={q.key} className={`card ${s.question}`} aria-label={fmt(e.questionLabel, { n: i + 1 })}>
          <div className={`row ${s.head}`}>
            <span className={`pill ${s.num}`}>{String(i + 1).padStart(2, "0")}</span>
            <div className="row">
              <select
                aria-label={e.duration}
                value={q.t}
                style={{ width: "auto" }}
                onChange={(ev) => editQ(i, { t: Number(ev.target.value) as Question["t"] })}
              >
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>
                    {fmt(e.seconds, { n: d })}
                  </option>
                ))}
              </select>
              <button
                className="ghost small"
                aria-label={fmt(e.deleteQuestionLabel, { n: i + 1 })}
                onClick={() => edit((qs) => qs.filter((_, k) => k !== i))}
              >
                {e.deleteQuestion}
              </button>
            </div>
          </div>

          <input
            className={s.qinput}
            value={q.q}
            maxLength={300}
            placeholder={e.questionPlaceholder}
            aria-label={fmt(e.questionLabel, { n: i + 1 })}
            onChange={(ev) => editQ(i, { q: ev.target.value })}
          />

          <select
            aria-label={lang === "en" ? "Round type" : "Type de manche"}
            value={q.kind ?? ""}
            onChange={(ev) => editQ(i, { kind: (ev.target.value || undefined) as Question["kind"] })}
          >
            <option value="">{lang === "en" ? "Classic" : "Classique"}</option>
            <option value="person">
              {lang === "en"
                ? "Guess the person · add a photo or fact and names"
                : "Qui est-ce ? · ajoute une photo ou un indice et des noms"}
            </option>
            <option value="song">{lang === "en" ? "Guess the song" : "Devine la chanson"}</option>
          </select>
          {q.kind === "song" && (
            <div className={s.image}>
              {q.audio ? (
                <>
                  <Clip path={q.audio} token={token} lang={lang} />
                  <button className="small ghost" onClick={() => editQ(i, { audio: undefined })}>
                    ×
                  </button>
                </>
              ) : (
                <label className={s.upload}>
                  {uploading === q.key ? e.uploading : "♫ MP3 / WAV / M4A · 3 MB"}
                  <input
                    type="file"
                    accept="audio/mpeg,audio/mp4,audio/wav,audio/x-wav"
                    disabled={!!uploading}
                    onChange={async (ev) => {
                      const file = ev.target.files?.[0];
                      if (!file) return;
                      ev.target.value = "";
                      setUploading(q.key);
                      try {
                        if (file.size > 3000000) throw Error();
                        const { path } = await api.uploadAudio(quiz.id, token, file);
                        edit((qs) => qs.map((item) => (item.key === q.key ? { ...item, audio: path } : item)));
                      } catch {
                        setNote(
                          lang === "en"
                            ? "Clip upload failed. Try an MP3 under 3 MB."
                            : "Échec de l’envoi. Essaie un MP3 de moins de 3 Mo.",
                        );
                      } finally {
                        setUploading(null);
                      }
                    }}
                  />
                </label>
              )}
            </div>
          )}
          <div className={s.image}>
            {q.img ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- Supabase Storage URL */}
                <img src={imageUrls[q.img]} alt="" />
                <button className="ghost small" onClick={() => editQ(i, { img: undefined })}>
                  {e.removeImage}
                </button>
              </>
            ) : uploading === q.key ? (
              <span className={s.hint}>{e.uploading}</span>
            ) : (
              <>
                <label className={s.upload}>
                  {e.addImage}
                  <input type="file" accept="image/*" onChange={(ev) => void addImage(i, ev.target.files?.[0])} />
                </label>
                <span className={s.hint}>{e.optional}</span>
              </>
            )}
          </div>

          <div className={s.answers} role="radiogroup" aria-label={e.tickCorrect}>
            {q.a.map((a, j) => (
              <div key={j} className={s.answer}>
                <span className={s.key} style={{ background: COLORS[j] }} aria-hidden="true">
                  {KEYS[j]}
                </span>
                <input
                  type="radio"
                  name={`correct-${q.key}`}
                  checked={q.c === j}
                  aria-label={fmt(e.correctAnswer, { k: KEYS[j] })}
                  onChange={() => editQ(i, { c: j })}
                />
                <input
                  value={a}
                  maxLength={120}
                  placeholder={fmt(e.answerPlaceholder, { k: KEYS[j] })}
                  aria-label={fmt(e.answerPlaceholder, { k: KEYS[j] })}
                  onChange={(ev) => editQ(i, { a: q.a.map((x, k) => (k === j ? ev.target.value : x)) })}
                />
                {q.a.length > 2 && (
                  <button
                    className={s.remove}
                    aria-label={fmt(e.deleteAnswer, { k: KEYS[j] })}
                    onClick={() => removeAnswer(i, j)}
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className={`row ${s.foot}`}>
            {q.a.length < 4 ? (
              <button className="ghost small" onClick={() => editQ(i, { a: [...q.a, ""] })}>
                {e.addAnswer}
              </button>
            ) : (
              <span />
            )}
            <span className={s.hint}>{e.tickCorrect}</span>
          </div>
        </section>
      ))}

      <div className={s.toolbar}>
        <div className="row center">
          <button className="ghost" onClick={() => edit((qs) => [...qs, blank()])} disabled={questions.length >= 50}>
            {e.addQuestion}
          </button>
          <button
            className="ghost"
            onClick={() => confirm(e.confirmSamples) && edit(() => SAMPLE_QUESTIONS[lang].map(withKey))}
          >
            {e.samples}
          </button>
          <button onClick={host} disabled={hosting}>
            {hosting ? t.quiz.starting : t.quiz.host}
          </button>
        </div>
        <p className={`mute ${s.status}`} role="status" aria-live="polite">
          {status}
        </p>
      </div>

      <div className="row center" style={{ marginTop: 20 }}>
        <button
          className="ghost small"
          onClick={() => copyText(editLink(location.origin, lang, quiz.id, token)).then(setCopied)}
        >
          {copied ? t.host.copied : t.quiz.copyLink}
        </button>
      </div>
      <p className="mute" style={{ fontSize: 14, textAlign: "center" }}>
        {t.quiz.keepLink}
      </p>

      <Results lang={lang} quizId={quiz.id} token={token} t={t} />
    </>
  );
}

function Results({ lang, quizId, token, t }: { lang: Locale; quizId: string; token: string; t: EditorT }) {
  const [games, setGames] = useState<GameResult[] | null>(null);
  useEffect(() => {
    api.results(quizId, token).then(setGames, () => setGames([]));
  }, [quizId, token]);
  if (!games) return null;

  const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  return (
    <section className={s.results} aria-labelledby="results-heading">
      <h2 id="results-heading">{t.results.heading}</h2>
      {games.length === 0 && (
        <p className="mute" style={{ textAlign: "center" }}>
          {t.results.none}
        </p>
      )}
      {games.map((g) => (
        <div key={g.gameId} className={`card ${s.game}`}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>{date.format(new Date(g.endedAt))}</strong>
            <span className="mute">{fmt(t.results.players, { n: g.players.length })}</span>
          </div>
          <ol>
            {g.players.slice(0, 5).map((p, i) => (
              <li key={i} value={p.rank}>
                {p.name} · {p.score} {t.common.pts}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}
