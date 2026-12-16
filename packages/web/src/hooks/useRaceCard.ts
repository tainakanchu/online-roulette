import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { prepareOdds, type OddsInput } from "./raceOddsWorker";
import {
  COLORS,
  MAX_HORSES,
  activityScore,
  clampDistance,
  computeRating,
  parseDistance,
  estimateWinProbabilities,
  formScore,
  marksFromProbabilities,
  nameHash,
  oddsFromProbability,
  popularityRanks,
  raceTarget,
  recentFinishes,
  runningStyleFor,
  strengthFromRating,
  type Finish,
  type GitHubActivity,
  type RaceRecord,
  type RunningStyle,
} from "@tainakanchu/roulette-core";
import {
  getOwnValue,
  loadActivityCache,
  loadDistance,
  loadGitHubLogins,
  loadRaceHistory,
  loadRaceGrade,
  loadRaceName,
  normalizeRaceName,
  raceGradeFromQuery,
  raceGradeToQuery,
  saveActivityCache,
  saveDistance,
  saveGitHubLogins,
  saveRaceHistory,
  saveRaceGrade,
  saveRaceName,
  type CachedActivity,
  type RaceGrade,
} from "../utils/horseRaceStorage";
import {
  loadGoing,
  loadSurface,
  parseGoing,
  parseSurface,
  saveGoing,
  saveSurface,
  type TrackGoing,
  type TrackSurface,
} from "../utils/raceCourse";
import { changeWindForGoing, createRaceWind, parseWindPreset, resolveRaceWind } from "../utils/raceWind";
import {
  fetchGitHubActivity,
  GitHubFetchError,
  isValidLogin,
  normalizeLogin,
} from "../utils/githubActivity";
import { QUERY_KEYS, readQueryParam, writeQueryParams } from "../utils/urlQuery";

const ACTIVITY_TTL_MS = 60 * 60 * 1000;

type Forecast = { key: string; values: number[] };
type PredictionJob = { key: string; values?: number[]; cancel?: () => void };

export type GitHubStatus = "idle" | "loading" | "notFound" | "rateLimited" | "network" | "invalid";

export interface RaceEntry {
  index: number;
  number: number;
  name: string;
  color: string;
  seed: number;
  finishes: Finish[];
  style: RunningStyle;
  login: string;
  activity: GitHubActivity | null;
  rating: number;
  strength: number;
  probability: number;
  odds: number;
  mark: string;
  popularity: number;
}

/** 出走表（競馬新聞）に必要なデータをまとめて管理する */
export const useRaceCard = (options: string[]) => {
  // URL クエリがあればそれを優先し、なければ前回の設定を使う
  const [distance, setDistanceState] = useState<number>(
    () => parseDistance(readQueryParam(QUERY_KEYS.distance)) ?? loadDistance()
  );
  const [raceName, setRaceNameState] = useState<string>(() => {
    const value = readQueryParam(QUERY_KEYS.raceName);
    return value !== null ? normalizeRaceName(value) : loadRaceName();
  });
  const [raceGrade, setRaceGradeState] = useState<RaceGrade>(
    () => raceGradeFromQuery(readQueryParam(QUERY_KEYS.raceGrade)) ?? loadRaceGrade()
  );
  const [surface, setSurfaceState] = useState<TrackSurface>(
    () => parseSurface(readQueryParam(QUERY_KEYS.surface)) ?? loadSurface()
  );
  const [going, setGoingState] = useState<TrackGoing>(
    () => parseGoing(readQueryParam(QUERY_KEYS.going)) ?? loadGoing()
  );
  // 会場の風。開いたときに決め、馬場状態を変えたら強さだけ決め直す（同じ日の同じ競馬場なので向きは変えない）
  const [automaticWind, setAutomaticWind] = useState(() => createRaceWind(going));
  const [windPreset, setWindPreset] = useState(() => parseWindPreset(readQueryParam(QUERY_KEYS.wind)));
  const wind = resolveRaceWind(windPreset, automaticWind);
  const [history, setHistory] = useState<RaceRecord[]>(loadRaceHistory);
  const [logins, setLogins] = useState<Record<string, string>>(loadGitHubLogins);
  const [activityCache, setActivityCache] =
    useState<Record<string, CachedActivity>>(loadActivityCache);
  const [githubStatus, setGithubStatus] = useState<Record<string, GitHubStatus>>({});

  const names = useMemo(() => options.slice(0, MAX_HORSES), [options]);

  // レース名・格付け・距離・コース・馬場状態を URL クエリに反映する（競馬モードを離れたら取り除く）
  // レース名は空でも書く（共有先で、その人が保存しているレース名に置き換わらないようにする）
  useEffect(() => {
    saveDistance(distance);
    saveRaceName(raceName);
    saveRaceGrade(raceGrade);
    saveSurface(surface);
    saveGoing(going);
    writeQueryParams({
      [QUERY_KEYS.raceName]: raceName,
      [QUERY_KEYS.raceGrade]: raceGradeToQuery(raceGrade),
      [QUERY_KEYS.distance]: String(distance),
      [QUERY_KEYS.surface]: surface,
      [QUERY_KEYS.going]: going,
      [QUERY_KEYS.wind]: windPreset === "auto" ? null : windPreset,
    });
  }, [raceName, raceGrade, distance, surface, going, windPreset]);

  useEffect(
    () => () =>
      writeQueryParams({
        [QUERY_KEYS.raceName]: null,
        [QUERY_KEYS.raceGrade]: null,
        [QUERY_KEYS.distance]: null,
        [QUERY_KEYS.surface]: null,
        [QUERY_KEYS.going]: null,
        [QUERY_KEYS.wind]: null,
      }),
    []
  );

  const setDistance = useCallback((meters: number) => {
    const value = clampDistance(meters);
    setDistanceState(value);
  }, []);

  const setRaceName = useCallback((value: string) => {
    const name = normalizeRaceName(value);
    setRaceNameState(name);
  }, []);

  const setRaceGrade = useCallback((grade: RaceGrade) => {
    setRaceGradeState(grade);
  }, []);

  const setSurface = useCallback((value: TrackSurface) => {
    setSurfaceState(value);
  }, []);

  const setGoing = useCallback((value: TrackGoing) => {
    setGoingState(value);
    setAutomaticWind((current) => changeWindForGoing(current, value));
  }, []);

  const buildField = useCallback(
    (records: RaceRecord[]) =>
      names.map((name, index) => {
        const finishes = recentFinishes(name, records);
        const login = getOwnValue(logins, name) ?? "";
        const activity = login
          ? (getOwnValue(activityCache, login.toLowerCase())?.activity ?? null)
          : null;
        const rating = computeRating(
          formScore(finishes),
          activity ? activityScore(activity) : null
        );
        return {
          index,
          number: index + 1,
          name,
          color: COLORS[index % COLORS.length],
          seed: nameHash(name),
          finishes,
          style: runningStyleFor(name),
          login,
          activity,
          rating,
          strength: strengthFromRating(rating),
        };
      }),
    [names, logins, activityCache]
  );

  const base = useMemo(() => buildField(history), [buildField, history]);
  const target = raceTarget(distance);
  const inputFor = useCallback((field: typeof base): OddsInput => [
    field.map((b) => b.strength),
    field.map((b) => b.style),
    target,
    field.length > 10 ? 500 : 900,
  ], [target]);
  const input = useMemo(() => inputFor(base), [inputFor, base]);
  const key = useMemo(() => JSON.stringify(input), [input]);
  const pending = useRef<PredictionJob | undefined>(undefined);
  const cancelPrediction = useCallback(() => {
    pending.current?.cancel?.();
    pending.current = undefined;
  }, []);
  useEffect(() => cancelPrediction, [cancelPrediction]);

  // 発走時には着順が決まっている。履歴や表示中の印は確定まで変えない。
  const prepareNextRace = useCallback((order: string[]) => {
    cancelPrediction();
    const next = inputFor(buildField([{ distance, order, timestamp: 0 }, ...history]));
    const nextKey = JSON.stringify(next);
    if (nextKey === key) return;
    const job: PredictionJob = { key: nextKey };
    pending.current = job;
    job.cancel = prepareOdds(next, (values) => { job.values = values; });
  }, [buildField, cancelPrediction, distance, history, inputFor, key]);

  const [forecast, setForecast] = useState<Forecast>();
  const probabilities = useMemo(
    () => forecast?.key === key ? forecast.values : estimateWinProbabilities(...input),
    // 同じ条件のまま抽選をやり直さない。key は全引数を含む。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key]
  );

  const entries: RaceEntry[] = useMemo(() => {
    const marks = marksFromProbabilities(probabilities);
    const ranks = popularityRanks(probabilities);
    return base.map((b, i) => ({
      ...b,
      probability: probabilities[i] ?? 0,
      odds: oddsFromProbability(probabilities[i] ?? 0),
      mark: marks[i] ?? "",
      popularity: ranks[i] ?? 0,
    }));
  }, [base, probabilities]);

  const recordRace = useCallback((record: RaceRecord) => {
    const job = pending.current;
    setForecast(job?.values ? { key: job.key, values: job.values } : undefined);
    cancelPrediction();
    setHistory((prev) => {
      const next = [record, ...prev];
      saveRaceHistory(next);
      return next;
    });
  }, [cancelPrediction]);

  const clearHistory = useCallback(() => {
    cancelPrediction();
    setForecast(undefined);
    setHistory([]);
    saveRaceHistory([]);
  }, [cancelPrediction]);

  const setLogin = useCallback((name: string, value: string) => {
    setLogins((prev) => {
      const login = normalizeLogin(value);
      const next = { ...prev, [name]: login };
      if (!login) delete next[name];
      saveGitHubLogins(next);
      return next;
    });
  }, []);

  const fetchActivities = useCallback(async () => {
    const now = Date.now();
    const targets = Array.from(
      new Set(
        names.map((name) => getOwnValue(logins, name)).filter((login): login is string => !!login)
      )
    );
    for (const login of targets) {
      const key = login.toLowerCase();
      if (!isValidLogin(login)) {
        setGithubStatus((prev) => ({ ...prev, [key]: "invalid" }));
        continue;
      }
      const cached = getOwnValue(activityCache, key);
      if (cached && now - cached.fetchedAt < ACTIVITY_TTL_MS) continue;
      setGithubStatus((prev) => ({ ...prev, [key]: "loading" }));
      try {
        const activity = await fetchGitHubActivity(login, now);
        setActivityCache((prev) => {
          const next = { ...prev, [key]: { activity, fetchedAt: now } };
          saveActivityCache(next);
          return next;
        });
        setGithubStatus((prev) => ({ ...prev, [key]: "idle" }));
      } catch (error) {
        const kind = error instanceof GitHubFetchError ? error.kind : "network";
        setGithubStatus((prev) => ({ ...prev, [key]: kind }));
        if (kind === "rateLimited") break;
      }
    }
  }, [names, logins, activityCache]);

  return {
    distance,
    setDistance,
    raceName,
    setRaceName,
    raceGrade,
    setRaceGrade,
    surface,
    setSurface,
    going,
    setGoing,
    wind,
    windPreset,
    setWindPreset,
    entries,
    history,
    prepareNextRace,
    recordRace,
    clearHistory,
    logins,
    setLogin,
    githubStatus,
    fetchActivities,
    overflow: Math.max(0, options.length - MAX_HORSES),
  };
};
