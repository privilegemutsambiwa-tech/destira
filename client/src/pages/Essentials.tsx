import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { LOOKING_FOR_OPTIONS } from "@shared/friends";
import { ArrowLeft, Check } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useProfile } from "@/hooks/use-profiles";
import { useToast } from "@/hooks/use-toast";
import { peekPendingRsvp } from "@/lib/pending-rsvp";
import { useAuth } from "@/hooks/use-auth";
import { trackRegistrationOnce } from "@/lib/pixel";
import {
  GENDER_OPTIONS,
  SEEKING_OPTIONS,
  DATING_INTENT_OPTIONS,
  MIN_AGE,
  MAX_AGE,
  defaultAgeRange,
  ageFromDob,
  ageFieldProblem,
} from "@shared/essentials";
import { FAITH_OPTIONS, MARRIAGE_OPTIONS, WANTS_CHILDREN_OPTIONS } from "@shared/profile-details";
import { FormSkeleton } from "@/components/ui-vf/skeletons";
import { firstSessionNext } from "@/lib/first-session";
import { useT } from "@/lib/i18n";
import { optionLabel } from "@shared/i18n";
import { LanguageSwitch } from "@/components/language-switch";
import { needsAboutYou } from "@shared/signup-test";

const EYEBROW = "font-mono text-[10.5px] uppercase tracking-[0.16em] text-vf-faint";
const YOU_INPUT =
  "w-full rounded-[12px] border border-vf-line bg-vf-text/5 px-3.5 h-12 text-[15px] text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-ember/60";

// "mode": Love, Friends or Both (Part O). Friends-only skips the dating steps.
// "you": first name, date of birth and city, for whoever hasn't given them
// yet (the short sign-up, Google sign-ups). Part H3.
const STEPS = ["you", "gender", "mode", "seeking", "intent", "basics", "age", "area"] as const;
const DATING_ONLY_STEPS: readonly string[] = ["seeking", "intent"];
type Step = (typeof STEPS)[number];

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-vf-ink text-vf-text flex items-center justify-center px-6 py-16">
      <div className="w-full max-w-[520px]">{children}</div>
    </div>
  );
}

function OptionRow({
  label,
  sublabel,
  selected,
  onClick,
  testId,
}: {
  label: string;
  sublabel?: string;
  selected: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      data-testid={testId}
      className={`w-full text-left rounded-[14px] px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 transition-colors ${
        selected
          ? "border-2 border-vf-ember bg-vf-ember/10 text-vf-text"
          : "border border-vf-line text-vf-muted hover:text-vf-text hover:border-vf-text/20"
      }`}
    >
      <span>
        <span className="block text-[15px] text-vf-text">{label}</span>
        {sublabel && <span className="block text-[12.5px] text-vf-faint mt-0.5">{sublabel}</span>}
      </span>
      {selected && <Check className="w-4 h-4 text-vf-ember shrink-0" />}
    </button>
  );
}

export default function Essentials() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: profile, isLoading } = useProfile();
  const { user } = useAuth();
  const { t, lang } = useT();
  const opt = (group: string, o: { value: string; label: string; note?: string }) => ({
    label: optionLabel(lang, group, o.value, o.label),
    note: o.note ? optionLabel(lang, group, o.value, o.note, ".note") : undefined,
  });

  // Every new account passes through here once: the ad campaigns' sign-up signal.
  useEffect(() => {
    if (user?.id) trackRegistrationOnce(user.id);
  }, [user?.id]);

  const [idx, setIdx] = useState(0);
  const step: Step = STEPS[idx];

  const [gender, setGender] = useState<string>("");
  const [selfDescribe, setSelfDescribe] = useState("");
  const [seeking, setSeeking] = useState<string[]>([]);
  const [intent, setIntent] = useState<string>("");
  // Both comes first and is already picked, so new members find Friends
  // without hunting in Settings; Love or Friends is one tap away. Came from
  // a Destira Friends ad (?v=friends): Friends first and picked instead.
  const [modeOptions] = useState(() => {
    let v = "";
    try { v = sessionStorage.getItem("destira.v") ?? ""; } catch { /* storage blocked */ }
    const first = v === "friends" ? "friends" : "both";
    const rank = (x: string) => (x === first ? 0 : x === "both" ? 1 : x === "love" ? 2 : 3);
    return [...LOOKING_FOR_OPTIONS].sort((x, y) => rank(x.value) - rank(y.value));
  });
  const [mode, setMode] = useState<string>(() => modeOptions[0].value);
  const [ageMinText, setAgeMinText] = useState(String(MIN_AGE));
  const [ageMaxText, setAgeMaxText] = useState("35");
  const [ageTouched, setAgeTouched] = useState(false);
  const [area, setArea] = useState("");
  const [areaQuery, setAreaQuery] = useState("");
  const [areaResults, setAreaResults] = useState<{ label: string; lat: number | null; lng: number | null }[]>([]);
  const [saving, setSaving] = useState(false);
  // Faith, children, marriage plans (shared/profile-details.ts): optional.
  const [faith, setFaith] = useState("");
  const [wantsChildren, setWantsChildren] = useState("");
  const [marriage, setMarriage] = useState("");
  const seeded = useRef(false);
  // "you" step (Part H3).
  const [youSkipped, setYouSkipped] = useState(false);
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [city, setCity] = useState("");
  const [cityChoice, setCityChoice] = useState("");
  const [youError, setYouError] = useState<string | null>(null);
  const [youBusy, setYouBusy] = useState(false);

  const ownAge = useMemo(() => {
    if (profile?.dateOfBirth) return ageFromDob(profile.dateOfBirth);
    return profile?.age ?? null;
  }, [profile]);

  // Seed from an existing profile once (resume / back-out).
  useEffect(() => {
    if (seeded.current || !profile) return;
    if (!needsAboutYou(profile)) {
      setYouSkipped(true);
      setIdx((i) => (i === 0 ? 1 : i));
      // Back after a quick seat from an event link: pick up where they left off.
      if (profile.gender) setIdx((i) => (i < 2 ? 2 : i));
    }
    if (profile.displayName) setName(profile.displayName);
    if (profile.dateOfBirth) setDob(profile.dateOfBirth);
    if (profile.location) {
      setCity(profile.location);
      setCityChoice(profile.location === "Harare" || profile.location === "Bulawayo" ? profile.location : "other");
    }
    if (profile.gender) setGender(profile.gender);
    if (profile.genderSelfDescribe) setSelfDescribe(profile.genderSelfDescribe);
    if (Array.isArray(profile.seekingGenders)) setSeeking(profile.seekingGenders);
    if (profile.datingIntent) setIntent(profile.datingIntent);
    if ((profile as any).lookingFor) setMode((profile as any).lookingFor);
    if (profile.ageMinPreference || profile.ageMaxPreference) {
      const min = profile.ageMinPreference ?? MIN_AGE;
      const max = profile.ageMaxPreference ?? 35;
      setAgeMinText(String(min));
      setAgeMaxText(String(max));
      setAgeTouched(true);
    } else if (ownAge) {
      const d = defaultAgeRange(ownAge);
      setAgeMinText(String(d.min));
      setAgeMaxText(String(d.max));
    }
    if (profile.location) setArea(profile.location);
    const det = (profile as any).details ?? {};
    if (det.faith) setFaith(det.faith);
    if (det.wantsChildren) setWantsChildren(det.wantsChildren);
    if (det.marriage) setMarriage(det.marriage);
    seeded.current = true;
  }, [profile, ownAge]);

  // Suburb search.
  useEffect(() => {
    if (step !== "area") return;
    const q = areaQuery.trim();
    if (q.length < 2) {
      setAreaResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/geo/suburbs?q=${encodeURIComponent(q)}`, { credentials: "include" });
        setAreaResults(res.ok ? await res.json() : []);
      } catch {
        setAreaResults([]);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [areaQuery, step]);

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      await apiRequest("POST", "/api/profiles", patch);
      queryClient.invalidateQueries({ queryKey: ["/api/profiles/me"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
    } catch {
      toast({ title: t("ess.saveFailed"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const skips = (i: number, m = mode) => m === "friends" && DATING_ONLY_STEPS.includes(STEPS[i]);
  const next = (m = mode) => {
    // Came from a shared event link (WhatsApp): a name, an 18+ date of birth
    // and gender are all a seat needs. They go straight to the event, and
    // the rest of this comes back before they use anything else.
    const rsvpFirst = peekPendingRsvp();
    if (rsvpFirst && STEPS[idx] === "gender") {
      setLocation(`/events/${rsvpFirst}`, { replace: true });
      return;
    }
    let to = idx + 1;
    while (to < STEPS.length && skips(to, m)) to++;
    if (to >= STEPS.length) {
      // Came in through "Save my seat" on a shared event: land them on that
      // event (where the seat gets saved) before the questions, not after.
      const rsvpEventId = peekPendingRsvp();
      if (rsvpEventId) setLocation(`/events/${rsvpEventId}`, { replace: true });
      // The twin questions, or 3 people first (Part H4, server/first-session.ts).
      else firstSessionNext().then((to) => setLocation(to, { replace: true }));
    } else {
      setIdx(to);
    }
  };
  const back = () => {
    let to = idx - 1;
    while (to > 0 && skips(to)) to--;
    setIdx(Math.max(youSkipped ? 1 : 0, to));
  };

  // First name, date of birth (18+) and city. Same rules as sign-up's
  // basics; the server checks 18+ again and won't save it otherwise.
  const saveYou = async (e: React.FormEvent) => {
    e.preventDefault();
    setYouError(null);
    if (!name.trim()) return setYouError(t("signup.addName"));
    const years = ageFromDob(dob);
    if (years == null) return setYouError(t("signup.addDob"));
    if (years < MIN_AGE) return setYouError(t("signup.under18"));
    if (!city.trim()) return setYouError(t("signup.addCity"));
    setYouBusy(true);
    try {
      await apiRequest("POST", "/api/profiles", { displayName: name.trim(), dateOfBirth: dob, location: city.trim() });
      await queryClient.invalidateQueries({ queryKey: ["/api/profiles/me"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      if (!area) setArea(city.trim());
      const d = defaultAgeRange(years);
      if (!ageTouched) {
        setAgeMinText(String(d.min));
        setAgeMaxText(String(d.max));
      }
      // Someone already set up who only lacked this: on with their day.
      if (profile?.gender && profile?.seekingGenders?.length) setLocation("/", { replace: true });
      else next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setYouError(msg.includes("18") ? t("signup.under18") : t("signup.saveFailed"));
    } finally {
      setYouBusy(false);
    }
  };
  const pickMode = async (v: string) => {
    setMode(v);
    // Friends-only has no dating preferences; "everyone" keeps the rest of
    // the app (which expects a value) happy and never puts them in a
    // dating deck (server/storage.ts leaves friends-only out).
    await save(v === "friends" && !seeking.length ? { lookingFor: v, seekingGenders: ["everyone"] } : { lookingFor: v });
    next(v);
  };

  const pickGender = async (v: string) => {
    setGender(v);
    if (v !== "self-describe") {
      await save({ gender: v, genderSelfDescribe: null });
      next();
    }
  };
  const confirmSelfDescribe = async () => {
    await save({ gender: "self-describe", genderSelfDescribe: selfDescribe.trim() || null });
    next();
  };
  const toggleSeeking = (v: string) =>
    setSeeking((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]));
  const pickIntent = async (v: string) => {
    setIntent(v);
    await save({ datingIntent: v });
    next();
  };

  const ageMinNum = Number(ageMinText);
  const ageMaxNum = Number(ageMaxText);
  const ageProblem = (label: string, text: string) => {
    const p = ageFieldProblem(text);
    if (!p) return null;
    const key = ({ required: "ess.ageRequired", number: "ess.ageNumber", min: "ess.ageMin", max: "ess.ageMax" } as const)[p];
    return t(key, { label, n: p === "min" ? MIN_AGE : MAX_AGE });
  };
  const ageMinFieldError = ageProblem(t("ess.minAge"), ageMinText);
  const ageMaxFieldError = ageProblem(t("ess.maxAge"), ageMaxText);
  const ageRangeInvalid = !ageMinFieldError && !ageMaxFieldError && ageMaxNum < ageMinNum;
  const ageMinInvalid = !!ageMinFieldError;
  const ageMaxInvalid = !!ageMaxFieldError || ageRangeInvalid;
  const ageError = ageMinFieldError || ageMaxFieldError || (ageRangeInvalid ? t("ess.ageOrder") : null);

  if (isLoading) {
    return (
      <Shell>
        <FormSkeleton fields={3} />
      </Shell>
    );
  }

  const pct = Math.round(((idx + 1) / STEPS.length) * 100);

  return (
    <Shell>
      <div className="mb-6 flex items-center gap-3">
        {idx > (youSkipped ? 1 : 0) ? (
          <button onClick={back} className="w-8 h-8 -ml-2 flex items-center justify-center text-vf-muted hover:text-vf-text" aria-label={t("common.back")} data-testid="button-essentials-back">
            <ArrowLeft className="w-5 h-5" />
          </button>
        ) : (
          <div className="w-6" />
        )}
        <div className="flex-1 h-1 rounded-full bg-vf-text/10 overflow-hidden">
          <div className="h-full bg-vf-ember transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <span className="font-mono text-[10.5px] text-vf-faint tabular-nums">
          {String(idx + 1).padStart(2, "0")} / {String(STEPS.length).padStart(2, "0")}
        </span>
        <LanguageSwitch className="ml-1" />
      </div>

      {step === "you" && (
        <form onSubmit={saveYou} className="flex flex-col gap-4" noValidate data-testid="essentials-you">
          <div>
            <div className={EYEBROW}>{t("ess.youEyebrow")}</div>
            <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-1">{t("ess.youTitle")}</h1>
            <p className="text-[13px] text-vf-faint">{t("signup.basicsSub")}</p>
          </div>
          <label className="block">
            <span className={`${EYEBROW} block mb-1.5`}>{t("signup.firstName")}</span>
            <input
              autoComplete="given-name"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 40))}
              className={YOU_INPUT}
              data-testid="input-you-name"
            />
          </label>
          <label className="block">
            <span className={`${EYEBROW} block mb-1.5`}>{t("signup.dob")}</span>
            <input
              type="date"
              value={dob}
              max={new Date(Date.now() - MIN_AGE * 365.25 * 864e5).toISOString().slice(0, 10)}
              onChange={(e) => setDob(e.target.value)}
              className={YOU_INPUT}
              data-testid="input-you-dob"
            />
            <span className="mt-1.5 block text-[12px] text-vf-faint">{t("signup.dobNote")}</span>
          </label>
          <label className="block">
            <span className={`${EYEBROW} block mb-1.5`}>{t("signup.city")}</span>
            <select
              value={cityChoice}
              onChange={(e) => {
                const v = e.target.value;
                setCityChoice(v);
                setCity(v === "other" ? "" : v);
              }}
              className={YOU_INPUT}
              data-testid="select-you-city"
            >
              <option value="" disabled>{t("signup.pickOne")}</option>
              <option value="Harare">Harare</option>
              <option value="Bulawayo">Bulawayo</option>
              <option value="other">{t("signup.elsewhere")}</option>
            </select>
          </label>
          {cityChoice === "other" && (
            <div>
              <input
                autoComplete="address-level2"
                value={city}
                onChange={(e) => setCity(e.target.value.slice(0, 60))}
                placeholder={t("signup.yourCity")}
                aria-label={t("signup.yourCity")}
                className={YOU_INPUT}
                data-testid="input-you-city-other"
              />
              {city.trim() && <p className="mt-2 text-[13px] text-vf-muted leading-[1.5]">{t("signup.waitlist")}</p>}
            </div>
          )}
          {youError && <p className="text-[13px] text-vf-ember" role="alert" data-testid="essentials-you-error">{youError}</p>}
          <button
            type="submit"
            disabled={youBusy}
            className="mt-1 h-12 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50"
            data-testid="button-you-continue"
          >
            {t("common.continue")}
          </button>
        </form>
      )}

      {step === "gender" && (
        <div>
          <div className={EYEBROW}>{t("ess.aboutYou")}</div>
          <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-6">
            {t("ess.gender")}
          </h1>
          <div className="flex flex-col gap-2.5">
            {GENDER_OPTIONS.map((o) => (
              <OptionRow
                key={o.value}
                label={opt("gender", o).label}
                selected={gender === o.value}
                onClick={() => pickGender(o.value)}
                testId={`essentials-gender-${o.value}`}
              />
            ))}
          </div>
          {gender === "self-describe" && (
            <div className="mt-4 flex flex-col gap-3">
              <input
                autoFocus
                value={selfDescribe}
                onChange={(e) => setSelfDescribe(e.target.value.slice(0, 60))}
                placeholder={t("ess.inYourWords")}
                className="w-full rounded-[12px] border border-vf-line bg-vf-text/5 px-3.5 h-11 text-[15px] text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-ember/60"
                data-testid="input-gender-self-describe"
              />
              <button
                onClick={confirmSelfDescribe}
                disabled={saving}
                className="h-11 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50"
                data-testid="button-gender-continue"
              >
                {t("common.continue")}
              </button>
            </div>
          )}
        </div>
      )}

      {step === "mode" && (
        <div>
          <div className={EYEBROW}>{t("ess.forBoth")}</div>
          <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-1">
            {t("ess.hereFor")}
          </h1>
          <p className="text-[13px] text-vf-faint mb-6">{t("ess.modeNote")}</p>
          <div className="flex flex-col gap-2.5">
            {modeOptions.map((o) => (
              <OptionRow
                key={o.value}
                label={opt("mode", o).label}
                sublabel={opt("mode", o).note}
                selected={mode === o.value}
                onClick={() => pickMode(o.value)}
                testId={`essentials-mode-${o.value}`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => pickMode(mode)}
            disabled={!mode || saving}
            className="mt-6 w-full h-12 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50"
            data-testid="button-mode-continue"
          >
            {t("common.continue")}
          </button>
        </div>
      )}

      {step === "seeking" && (
        <div>
          <div className={EYEBROW}>{t("ess.whoMeet")}</div>
          <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-1">
            {t("ess.showMe")}
          </h1>
          <p className="text-[13px] text-vf-faint mb-6">{t("ess.pickMany")}</p>
          <div className="flex flex-col gap-2.5">
            {SEEKING_OPTIONS.map((o) => (
              <OptionRow
                key={o.value}
                label={opt("seeking", o).label}
                selected={seeking.includes(o.value)}
                onClick={() => toggleSeeking(o.value)}
                testId={`essentials-seeking-${o.value}`}
              />
            ))}
          </div>
          <div className="mt-6 flex items-center gap-4">
            <button
              onClick={async () => {
                if (!seeking.length) return;
                await save({ seekingGenders: seeking });
                next();
              }}
              disabled={!seeking.length || saving}
              className="flex-1 h-12 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50"
              data-testid="button-seeking-continue"
            >
              {t("common.continue")}
            </button>
          </div>
        </div>
      )}

      {step === "intent" && (
        <div>
          <div className={EYEBROW}>{t("ess.whatFor")}</div>
          <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-6">
            {t("ess.rightNow")}
          </h1>
          <div className="flex flex-col gap-2.5">
            {DATING_INTENT_OPTIONS.map((o) => (
              <OptionRow
                key={o.value}
                label={opt("intent", o).label}
                sublabel={opt("intent", o).note}
                selected={intent === o.value}
                onClick={() => pickIntent(o.value)}
                testId={`essentials-intent-${o.value}`}
              />
            ))}
          </div>
          <button onClick={() => next()} className="mt-5 text-[13px] text-vf-faint hover:text-vf-text" data-testid="button-intent-skip">
            {t("common.skip")}
          </button>
        </div>
      )}

      {step === "basics" && (
        <div>
          <div className={EYEBROW}>{t("ess.optional")}</div>
          <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-1">
            {t("ess.basicsTitle")}
          </h1>
          <p className="text-[13px] text-vf-faint mb-5">
            {t("ess.basicsNote")}
          </p>
          {(
            [
              [t("ess.faith"), FAITH_OPTIONS, faith, setFaith, "faith"],
              [t("ess.children"), WANTS_CHILDREN_OPTIONS, wantsChildren, setWantsChildren, "children"],
              [t("ess.marriage"), MARRIAGE_OPTIONS, marriage, setMarriage, "marriage"],
            ] as const
          ).map(([title, options, value, set, key]) => (
            <div key={key} className="mb-5">
              <div className="text-[14px] text-vf-text mb-2">{title}</div>
              <div className="flex flex-wrap gap-2">
                {options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => set(value === o.value ? "" : o.value)}
                    aria-pressed={value === o.value}
                    className={`min-h-[40px] px-3.5 rounded-full text-[14px] transition-colors ${
                      value === o.value ? "border-2 border-vf-ember bg-vf-ember/10 text-vf-text" : "border border-vf-line text-vf-muted hover:text-vf-text"
                    }`}
                    data-testid={`essentials-${key}-${o.value}`}
                  >
                    {opt(key, o).label}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="mt-2 flex items-center gap-4">
            <button
              onClick={async () => {
                const details: Record<string, string> = {};
                if (faith) details.faith = faith;
                if (wantsChildren) details.wantsChildren = wantsChildren;
                if (marriage) details.marriage = marriage;
                if (Object.keys(details).length) await save({ details });
                next();
              }}
              disabled={saving}
              className="flex-1 h-12 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50"
              data-testid="button-basics-continue"
            >
              {t("common.continue")}
            </button>
            <button onClick={() => next()} className="text-[13px] text-vf-faint hover:text-vf-text" data-testid="button-basics-skip">
              {t("common.skip")}
            </button>
          </div>
        </div>
      )}

      {step === "age" && (
        <div>
          <div className={EYEBROW}>{t("ess.ageRange")}</div>
          <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-6">
            {t("ess.openTo")}
          </h1>
          <div className="flex items-center justify-center gap-4 mb-3">
            <input
              type="number"
              inputMode="numeric"
              value={ageMinText}
              min={MIN_AGE}
              max={MAX_AGE}
              onChange={(e) => {
                setAgeTouched(true);
                setAgeMinText(e.target.value);
              }}
              className={`w-20 rounded-[12px] border bg-vf-text/5 px-3 h-12 text-center text-[20px] font-serif text-vf-text outline-none focus:border-vf-ember/60 ${
                ageMinInvalid ? "border-red-500/70" : "border-vf-line"
              }`}
              data-testid="input-age-min"
            />
            <span className="text-vf-faint">{t("ess.to")}</span>
            <input
              type="number"
              inputMode="numeric"
              value={ageMaxText}
              min={MIN_AGE}
              max={MAX_AGE}
              onChange={(e) => {
                setAgeTouched(true);
                setAgeMaxText(e.target.value);
              }}
              className={`w-20 rounded-[12px] border bg-vf-text/5 px-3 h-12 text-center text-[20px] font-serif text-vf-text outline-none focus:border-vf-ember/60 ${
                ageMaxInvalid || ageRangeInvalid ? "border-red-500/70" : "border-vf-line"
              }`}
              data-testid="input-age-max"
            />
          </div>
          {ageError ? (
            <p className="text-[12.5px] text-red-500 text-center mb-6" data-testid="age-range-error">
              {ageError}
            </p>
          ) : (
            ownAge &&
            !ageTouched && (
              <p className="text-[12.5px] text-vf-faint text-center mb-6">{t("ess.fromYourAge")}</p>
            )
          )}
          <div className="flex items-center gap-4">
            <button
              onClick={async () => {
                if (ageError) return;
                await save({ ageMinPreference: ageMinNum, ageMaxPreference: ageMaxNum });
                next();
              }}
              disabled={!!ageError || saving}
              className="flex-1 h-12 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50 disabled:cursor-not-allowed"
              data-testid="button-age-continue"
            >
              {t("common.continue")}
            </button>
          </div>
        </div>
      )}

      {step === "area" && (
        <div>
          <div className={EYEBROW}>{t("ess.where")}</div>
          <h1 className="font-serif font-normal text-[28px] leading-[1.15] text-vf-text mt-3 mb-6">
            {t("ess.area")}
          </h1>
          {area && !areaQuery && (
            <div className="mb-3 rounded-[12px] border border-vf-line bg-vf-surface2 px-3.5 py-3 flex items-center justify-between">
              <span className="text-[14px] text-vf-text">{area}</span>
              <button onClick={() => setArea("")} className="text-[12px] text-vf-faint hover:text-vf-text" data-testid="button-area-clear">
                {t("common.change")}
              </button>
            </div>
          )}
          <input
            value={areaQuery}
            onChange={(e) => setAreaQuery(e.target.value)}
            autoComplete="address-level2"
            placeholder={t("ess.areaPlaceholder")}
            className="w-full rounded-[12px] border border-vf-line bg-vf-text/5 px-3.5 h-11 text-[15px] text-vf-text placeholder:text-vf-faint outline-none focus:border-vf-ember/60"
            data-testid="input-area-search"
          />
          {areaResults.length > 0 && (
            <div className="mt-2 rounded-[12px] border border-vf-line bg-vf-surface2 divide-y divide-vf-line overflow-hidden">
              {areaResults.map((r) => (
                <button
                  key={r.label}
                  onClick={() => {
                    setArea(r.label);
                    setAreaQuery("");
                    setAreaResults([]);
                  }}
                  className="w-full text-left px-3.5 py-3 text-[14px] text-vf-text hover:bg-vf-text/[0.04]"
                  data-testid={`area-result-${r.label}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => {
              if (!navigator.geolocation) return;
              navigator.geolocation.getCurrentPosition(
                async (pos) => {
                  try {
                    const res = await fetch(`/api/geo/suburbs?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}`, { credentials: "include" });
                    const hits = res.ok ? await res.json() : [];
                    if (hits[0]) {
                      setArea(hits[0].label);
                      setAreaQuery("");
                    }
                  } catch {
                    /* ignore */
                  }
                },
                () => toast({ title: t("ess.noLocation") }),
                { timeout: 8000 },
              );
            }}
            className="mt-3 text-[13px] text-vf-ember hover:text-vf-text"
            data-testid="button-area-use-location"
          >
            {t("ess.useLocation")}
          </button>

          <div className="mt-6 flex items-center gap-4">
            <button
              onClick={async () => {
                if (area) await save({ location: area });
                next();
              }}
              disabled={saving}
              className="flex-1 h-12 rounded-full bg-vf-ember text-vf-ink font-medium text-[14px] disabled:opacity-50"
              data-testid="button-area-continue"
            >
              {idx + 1 >= STEPS.length ? t("common.done") : t("common.continue")}
            </button>
            <button onClick={() => next()} className="text-[13px] text-vf-faint hover:text-vf-text" data-testid="button-area-skip">
              {t("common.skip")}
            </button>
          </div>
        </div>
      )}
    </Shell>
  );
}
