import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  DEFAULT_BANKROLL,
  DEFAULT_FEATURE_WEIGHTS,
  DEFAULT_MODEL_PARAMS,
  DEFAULT_RACES,
  DEFAULT_WEIGHTS,
  MODEL_VERSION,
} from "./data/defaultRaces";
import {
  PAST_CSV_TEMPLATE,
  RACE_CSV_TEMPLATE,
  detectCsvKind,
  mergePastPerformances,
  parsePastPerformanceCsv,
  parseRaceEntryCsv,
  type CsvImportResult,
  type RaceCsvImportResult,
} from "./lib/csv";
import { isHorseDatabaseText, parseHorseDatabaseText } from "./lib/horseDatabase";
import { createId, parseShutubaText } from "./lib/parser";
import { buildPredictions, type HorsePrediction } from "./lib/prediction";
import { kellyAmount, placeCountForField } from "./lib/probability";
import { getMark } from "./lib/scoring";
import {
  addSnapshot,
  deleteSnapshot,
  loadState,
  savePastPerformances,
  saveRaces,
  saveResults,
  saveSnapshots,
  saveSetting,
  saveWeights,
} from "./lib/storage";
import { createBackup, mergeRaces, parseImportData } from "./lib/validation";
import {
  brierScore,
  calibrationBins,
  collectVerifiedRaces,
  estimateParams,
  expectedValueStats,
  logLoss,
  oddsBandStats,
  topPickStats,
  walkForward,
} from "./lib/verification";
import type {
  FeatureWeights,
  Horse,
  ModelParams,
  Page,
  PastPerformance,
  PredictionSnapshot,
  Race,
  RaceMeta,
  RaceResult,
  Weights,
} from "./types";

const NAV_ITEMS: { page: Page; label: string; shortLabel: string }[] = [
  { page: "dashboard", label: "レース一覧", shortLabel: "レース一覧" },
  { page: "detail", label: "詳細・予想", shortLabel: "詳細・予想" },
  { page: "import", label: "出馬表コピペ", shortLabel: "コピペ" },
  { page: "verification", label: "検証", shortLabel: "検証" },
  { page: "settings", label: "重み設定", shortLabel: "重み設定" },
];

function downloadText(filename: string, text: string, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const signedPct = (v: number, digits = 1) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`;
const fmtNum = (v: number | null, digits = 3) => (v === null ? "-" : v.toFixed(digits));

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [races, setRaces] = useState<Race[]>([]);
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS);
  const [pastPerformances, setPastPerformances] = useState<PastPerformance[]>([]);
  const [results, setResults] = useState<RaceResult[]>([]);
  const [snapshots, setSnapshots] = useState<PredictionSnapshot[]>([]);
  const [featureWeights, setFeatureWeights] = useState<FeatureWeights>(DEFAULT_FEATURE_WEIGHTS);
  const [modelParams, setModelParams] = useState<ModelParams>(DEFAULT_MODEL_PARAMS);
  const [bankroll, setBankroll] = useState<number>(DEFAULT_BANKROLL);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedRaceId, setSelectedRaceId] = useState("");
  const [courseFilter, setCourseFilter] = useState("すべて");
  const [surfaceFilter, setSurfaceFilter] = useState("すべて");
  const [breakdownHorseId, setBreakdownHorseId] = useState("");
  const [newHorse, setNewHorse] = useState({
    name: "",
    jockey: "",
    odds: "5.0",
    recentForm: "80",
    distanceFit: "80",
    jockeyScore: "80",
  });
  const [pasteText, setPasteText] = useState("");
  const [pasteMeta, setPasteMeta] = useState<RaceMeta>({
    date: new Date().toISOString().slice(0, 10),
    postTime: "15:45",
    course: "中山",
    raceNo: "11R",
    name: "貼り付けレース",
    distance: 2000,
    surface: "芝",
  });
  const [previewRace, setPreviewRace] = useState<Race | null>(null);
  const [previewPast, setPreviewPast] = useState<PastPerformance[]>([]);
  const [previewWarnings, setPreviewWarnings] = useState<string[]>([]);
  const [pasteError, setPasteError] = useState("");
  const [csvText, setCsvText] = useState("");
  const [csvPreview, setCsvPreview] = useState<CsvImportResult | null>(null);
  const [raceCsvPreview, setRaceCsvPreview] = useState<RaceCsvImportResult | null>(null);
  const [resultForm, setResultForm] = useState<{
    finish: string[];
    winPayout: string;
    placePayouts: string[];
  }>({ finish: ["", "", "", "", ""], winPayout: "", placePayouts: ["", "", ""] });
  const [resultError, setResultError] = useState("");
  const [evThreshold, setEvThreshold] = useState(0.1);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadState()
      .then((state) => {
        if (cancelled) return;
        setRaces(state.races);
        setWeights(state.weights);
        setPastPerformances(state.pastPerformances);
        setResults(state.results);
        setSnapshots(state.snapshots);
        setFeatureWeights(state.featureWeights);
        setModelParams(state.modelParams);
        setBankroll(state.bankroll);
        setSelectedRaceId(state.races[0]?.id || "");
        if (state.migratedFromLocalStorage) {
          setNotice("旧版の保存データをIndexedDBへ移行しました。");
        }
        setLoaded(true);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error(error);
        setLoadError(
          "保存データを読み込めませんでした。ブラウザのプライベートモードや容量制限を確認してください。",
        );
        setRaces(structuredClone(DEFAULT_RACES));
        setWeights({ ...DEFAULT_WEIGHTS });
        setSelectedRaceId(DEFAULT_RACES[0]?.id || "");
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveRaces(races).catch((error: unknown) => console.error(error));
    }, 250);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [races, loaded]);

  useEffect(() => {
    if (!loaded) return;
    saveWeights(weights).catch((error: unknown) => console.error(error));
  }, [weights, loaded]);

  useEffect(() => {
    if (!loaded) return;
    savePastPerformances(pastPerformances).catch((error: unknown) => console.error(error));
  }, [pastPerformances, loaded]);

  useEffect(() => {
    if (!loaded) return;
    saveResults(results).catch((error: unknown) => console.error(error));
  }, [results, loaded]);

  useEffect(() => {
    if (!loaded) return;
    saveSetting("featureWeights", featureWeights).catch((e: unknown) => console.error(e));
  }, [featureWeights, loaded]);

  useEffect(() => {
    if (!loaded) return;
    saveSetting("modelParams", modelParams).catch((e: unknown) => console.error(e));
  }, [modelParams, loaded]);

  useEffect(() => {
    if (!loaded) return;
    saveSetting("bankroll", bankroll).catch((e: unknown) => console.error(e));
  }, [bankroll, loaded]);

  const courses = useMemo(
    () => ["すべて", ...Array.from(new Set(races.map((r) => r.course)))],
    [races],
  );

  const filteredRaces = useMemo(
    () =>
      races.filter((r) => {
        const okCourse = courseFilter === "すべて" || r.course === courseFilter;
        const okSurface = surfaceFilter === "すべて" || r.surface === surfaceFilter;
        return okCourse && okSurface;
      }),
    [races, courseFilter, surfaceFilter],
  );

  const selectedRace = useMemo(
    () => races.find((r) => r.id === selectedRaceId) || races[0] || null,
    [races, selectedRaceId],
  );

  const predictions = useMemo<HorsePrediction[]>(
    () =>
      selectedRace
        ? buildPredictions(selectedRace, weights, featureWeights, modelParams, pastPerformances)
        : [],
    [selectedRace, weights, featureWeights, modelParams, pastPerformances],
  );

  const predictRace = (race: Race) =>
    buildPredictions(race, weights, featureWeights, modelParams, pastPerformances);

  const raceSnapshots = useMemo(
    () =>
      selectedRace
        ? snapshots
            .filter((s) => s.raceId === selectedRace.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [snapshots, selectedRace],
  );

  const selectedResult = useMemo(
    () => (selectedRace ? results.find((r) => r.raceId === selectedRace.id) : undefined),
    [results, selectedRace],
  );

  // レース切替時に結果入力フォームへ既存結果を反映する
  useEffect(() => {
    const existing = results.find((r) => r.raceId === selectedRaceId);
    if (existing) {
      const finish = [...existing.finishOrder, "", "", "", "", ""].slice(0, 5);
      setResultForm({
        finish,
        winPayout: existing.payouts?.win?.[existing.finishOrder[0]]
          ? String(existing.payouts.win[existing.finishOrder[0]])
          : "",
        placePayouts: [0, 1, 2].map((i) => {
          const v = existing.payouts?.place?.[existing.finishOrder[i]];
          return v ? String(v) : "";
        }),
      });
    } else {
      setResultForm({ finish: ["", "", "", "", ""], winPayout: "", placePayouts: ["", "", ""] });
    }
    setResultError("");
    setBreakdownHorseId("");
    // results の変更では再反映しない（入力中の上書き防止）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRaceId]);

  const totalWeight =
    weights.odds + weights.recentForm + weights.distanceFit + weights.jockeyScore;

  const handleOpenRace = (id: string) => {
    setSelectedRaceId(id);
    setPage("detail");
  };

  const handleDeleteRace = (race: Race) => {
    if (!confirm(`「${race.course} ${race.raceNo} ${race.name}」を削除しますか？`)) return;
    const nextRaces = races.filter((r) => r.id !== race.id);
    setRaces(nextRaces);
    if (selectedRaceId === race.id) setSelectedRaceId(nextRaces[0]?.id || "");
  };

  const handleDeleteHorse = (horse: Horse) => {
    if (!selectedRace) return;
    if (!confirm(`「${horse.name}」をこのレースから削除しますか？`)) return;
    setRaces((prev) =>
      prev.map((r) =>
        r.id === selectedRace.id
          ? { ...r, horses: r.horses.filter((h) => h.id !== horse.id) }
          : r,
      ),
    );
  };

  const handleAddHorse = (e: FormEvent) => {
    e.preventDefault();
    if (!newHorse.name.trim() || !selectedRace) return;
    const nextNum =
      selectedRace.horses.length > 0
        ? Math.max(...selectedRace.horses.map((h) => h.num)) + 1
        : 1;
    const horseObj: Horse = {
      id: createId("h"),
      num: nextNum,
      name: newHorse.name.trim(),
      jockey: newHorse.jockey.trim() || "未定",
      odds: Math.max(1.0, parseFloat(newHorse.odds) || 10.0),
      recentForm: Math.min(100, Math.max(0, parseInt(newHorse.recentForm, 10) || 70)),
      distanceFit: Math.min(100, Math.max(0, parseInt(newHorse.distanceFit, 10) || 70)),
      jockeyScore: Math.min(100, Math.max(0, parseInt(newHorse.jockeyScore, 10) || 70)),
    };
    setRaces((prev) =>
      prev.map((r) =>
        r.id === selectedRace.id ? { ...r, horses: [...r.horses, horseObj] } : r,
      ),
    );
    setNewHorse({
      name: "",
      jockey: "",
      odds: "5.0",
      recentForm: "80",
      distanceFit: "80",
      jockeyScore: "80",
    });
  };

  const handleConvertPaste = () => {
    setPasteError("");
    // 「○○のデータベース」形式（馬ごとに過去走が並ぶコピペ）は専用パーサーで読む
    if (isHorseDatabaseText(pasteText)) {
      const result = parseHorseDatabaseText(pasteText, pasteMeta);
      if (!result || result.race.horses.length === 0) {
        setPasteError("馬データを抽出できませんでした。コピペ内容を確認してください。");
        setPreviewRace(null);
        setPreviewPast([]);
        setPreviewWarnings([]);
        return;
      }
      setPreviewRace(result.race);
      setPreviewPast(result.pastPerformances);
      setPreviewWarnings(result.warnings);
      // 推定した今回の条件を入力欄にも反映する
      setPasteMeta((prev) => ({
        ...prev,
        course: result.race.course,
        surface: result.race.surface,
        distance: result.race.distance,
      }));
      return;
    }
    const parsed = parseShutubaText(pasteText, pasteMeta);
    if (parsed.horses.length === 0) {
      setPasteError("馬データを抽出できませんでした。出馬表の行が含まれているか確認してください。");
      setPreviewRace(null);
      setPreviewPast([]);
      setPreviewWarnings([]);
      return;
    }
    setPreviewRace(parsed);
    setPreviewPast([]);
    setPreviewWarnings([]);
  };

  const handleAddPreviewRace = () => {
    if (!previewRace) return;
    setRaces((prev) => [previewRace, ...prev]);
    if (previewPast.length > 0) {
      const { merged, added } = mergePastPerformances(pastPerformances, previewPast);
      setPastPerformances(merged);
      setNotice(
        `レースと過去走${added}件を取り込みました（重複${previewPast.length - added}件は除外）。基礎スコアは過去走から計算されます。`,
      );
    }
    setSelectedRaceId(previewRace.id);
    setPreviewRace(null);
    setPreviewPast([]);
    setPreviewWarnings([]);
    setPasteText("");
    setPage("detail");
  };

  const handleFixSnapshot = async () => {
    if (!selectedRace || predictions.length === 0) return;
    const snapshot: PredictionSnapshot = {
      id: createId("snap"),
      raceId: selectedRace.id,
      raceName: `${selectedRace.course} ${selectedRace.raceNo} ${selectedRace.name}`,
      raceDate: selectedRace.date,
      createdAt: new Date().toISOString(),
      modelVersion: MODEL_VERSION,
      params: { ...modelParams },
      weights: { ...weights },
      featureWeights: { ...featureWeights },
      entries: predictions.map((p) => ({
        horseId: p.horse.id,
        num: p.horse.num,
        name: p.horse.name,
        odds: p.horse.odds,
        score: p.score,
        fundamentalScore: p.fundamental.score,
        marketProb: p.marketProb,
        modelProb: p.modelProb,
        placeProb: p.placeProb,
        expectedValue: p.expectedValue,
        dataCompleteness: p.fundamental.dataCompleteness,
      })),
    };
    try {
      await addSnapshot(snapshot);
      setSnapshots((prev) => [...prev, snapshot]);
      setNotice(
        `予想を固定しました（${new Date(snapshot.createdAt).toLocaleString("ja-JP")}）。固定後の編集はできません。`,
      );
    } catch (error) {
      console.error(error);
      alert("スナップショットの保存に失敗しました。");
    }
  };

  const handleDeleteSnapshot = async (snapshot: PredictionSnapshot) => {
    if (
      !confirm(
        `${new Date(snapshot.createdAt).toLocaleString("ja-JP")} に固定した予想を削除しますか？検証対象からも外れます。`,
      )
    )
      return;
    try {
      await deleteSnapshot(snapshot.id);
      setSnapshots((prev) => prev.filter((s) => s.id !== snapshot.id));
    } catch (error) {
      console.error(error);
      alert("スナップショットの削除に失敗しました。");
    }
  };

  const handleSaveResult = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedRace) return;
    const finishOrder = resultForm.finish.filter((v) => v !== "");
    if (finishOrder.length < 1) {
      setResultError("少なくとも1着馬を選択してください。");
      return;
    }
    if (new Set(finishOrder).size !== finishOrder.length) {
      setResultError("着順に同じ馬が重複しています。");
      return;
    }
    const parsePayout = (v: string): number | null | undefined => {
      if (v.trim() === "") return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 100) return null;
      return n;
    };
    const winPayout = parsePayout(resultForm.winPayout);
    if (winPayout === null) {
      setResultError("単勝払戻は100円以上の数値で入力してください（100円あたり）。");
      return;
    }
    const placePayouts: Record<string, number> = {};
    for (let i = 0; i < 3; i++) {
      const v = parsePayout(resultForm.placePayouts[i]);
      if (v === null) {
        setResultError("複勝払戻は100円以上の数値で入力してください（100円あたり）。");
        return;
      }
      if (v !== undefined && finishOrder[i]) placePayouts[finishOrder[i]] = v;
    }
    const result: RaceResult = {
      raceId: selectedRace.id,
      finishOrder,
      payouts: {
        win: winPayout !== undefined ? { [finishOrder[0]]: winPayout } : undefined,
        place: Object.keys(placePayouts).length > 0 ? placePayouts : undefined,
      },
      recordedAt: new Date().toISOString(),
    };
    setResults((prev) => [...prev.filter((r) => r.raceId !== result.raceId), result]);
    setResultError("");
    setNotice("結果を保存しました。検証画面に反映されます（スナップショット固定済みのレースが対象）。");
  };

  const handleDeleteResult = () => {
    if (!selectedRace) return;
    if (!confirm("このレースの結果入力を削除しますか？")) return;
    setResults((prev) => prev.filter((r) => r.raceId !== selectedRace.id));
    setResultForm({ finish: ["", "", "", "", ""], winPayout: "", placePayouts: ["", "", ""] });
  };

  const handleParseCsv = (text: string = csvText) => {
    // 出馬表CSV（race_id形式）と過去走CSVを自動判別する
    if (detectCsvKind(text) === "race") {
      setRaceCsvPreview(parseRaceEntryCsv(text));
      setCsvPreview(null);
    } else {
      setCsvPreview(parsePastPerformanceCsv(text));
      setRaceCsvPreview(null);
    }
  };

  const handleImportRaceCsv = () => {
    if (!raceCsvPreview || raceCsvPreview.races.length === 0) return;
    const imported = raceCsvPreview.races;
    setRaces((prev) => mergeRaces(prev, imported));
    setSelectedRaceId(imported[0].id);
    setRaceCsvPreview(null);
    setCsvText("");
    const horseCount = imported.reduce((sum, r) => sum + r.horses.length, 0);
    setNotice(
      `出馬表CSVから${imported.length}レース・${horseCount}頭を取り込みました（同一IDは更新）。詳細画面で推定勝率・期待値を確認できます。`,
    );
    setPage("detail");
  };

  const handleImportCsv = () => {
    if (!csvPreview || csvPreview.records.length === 0) return;
    const { merged, added } = mergePastPerformances(pastPerformances, csvPreview.records);
    setPastPerformances(merged);
    setCsvPreview(null);
    setRaceCsvPreview(null);
    setCsvText("");
    setNotice(
      `過去走を${added}件取り込みました（重複${csvPreview.records.length - added}件は除外、合計${merged.length}件）。`,
    );
  };

  const handleImportJSON = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const imported = parseImportData(parsed);
      if (!imported) {
        alert("JSONの形式が想定と異なります。");
        return;
      }
      setRaces((prev) => mergeRaces(prev, imported.races));
      if (imported.weights) setWeights(imported.weights);
      if (imported.pastPerformances) {
        setPastPerformances((prev) => mergePastPerformances(prev, imported.pastPerformances!).merged);
      }
      if (imported.results) {
        setResults((prev) => {
          const map = new Map(prev.map((r) => [r.raceId, r]));
          imported.results!.forEach((r) => map.set(r.raceId, r));
          return Array.from(map.values());
        });
      }
      if (imported.snapshots) {
        setSnapshots((prev) => {
          const map = new Map(prev.map((s) => [s.id, s]));
          imported.snapshots!.forEach((s) => map.set(s.id, s));
          return Array.from(map.values());
        });
        // 取り込んだスナップショットもIndexedDBへ保存する
        const current = new Map(snapshots.map((s) => [s.id, s]));
        imported.snapshots.forEach((s) => current.set(s.id, s));
        await saveSnapshots(Array.from(current.values()));
      }
      if (imported.featureWeights) setFeatureWeights(imported.featureWeights);
      if (imported.modelParams) setModelParams(imported.modelParams);
      if (imported.bankroll !== null) setBankroll(imported.bankroll);
      setSelectedRaceId(imported.races[0].id);
      alert(`${imported.races.length}件のレースデータを追加（同一IDは更新）しました。`);
    } catch {
      alert("JSONの読み込みに失敗しました。");
    }
  };

  const handleResetData = () => {
    if (!confirm("サンプルデータと重み設定を初期状態に戻しますか？（過去走・結果・スナップショットは残ります）"))
      return;
    setRaces(structuredClone(DEFAULT_RACES));
    setWeights({ ...DEFAULT_WEIGHTS });
    setSelectedRaceId(DEFAULT_RACES[0].id);
    setNotice("");
  };

  if (!loaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <p className="text-sm text-slate-600">保存データを読み込んでいます…</p>
      </div>
    );
  }

  const breakdown =
    predictions.find((p) => p.horse.id === breakdownHorseId) || predictions[0] || null;
  const placeCount = selectedRace ? placeCountForField(selectedRace.horses.length) : 3;

  return (
    <div className="min-h-screen pb-20 md:pb-8">
      <header className="bg-emerald-700 text-white shadow sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg md:text-xl font-bold tracking-tight">競馬予想ダッシュボード</h1>
            <p className="text-xs text-emerald-100">
              無料・個人利用 / データはブラウザ内（IndexedDB）に保存
            </p>
          </div>
          <nav className="hidden md:flex gap-2">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.page}
                onClick={() => setPage(item.page)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                  page === item.page
                    ? "bg-white text-emerald-800"
                    : "bg-emerald-600 hover:bg-emerald-500"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-5">
        {loadError && (
          <p className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {loadError}
          </p>
        )}
        {notice && (
          <p className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </p>
        )}

        {page === "dashboard" && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-3 items-center">
                <label className="text-sm font-medium text-slate-600">
                  競馬場:
                  <select
                    value={courseFilter}
                    onChange={(e) => setCourseFilter(e.target.value)}
                    className="ml-2 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm bg-white"
                  >
                    {courses.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-medium text-slate-600">
                  コース:
                  <select
                    value={surfaceFilter}
                    onChange={(e) => setSurfaceFilter(e.target.value)}
                    className="ml-2 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm bg-white"
                  >
                    <option value="すべて">すべて</option>
                    <option value="芝">芝</option>
                    <option value="ダ">ダ</option>
                  </select>
                </label>
              </div>
              <div className="text-xs text-slate-500">
                表示中: <span className="font-bold text-slate-700">{filteredRaces.length}</span>{" "}
                レース / 過去走 {pastPerformances.length}件
              </div>
            </div>

            {filteredRaces.length === 0 ? (
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8 text-center space-y-3">
                <p className="text-sm text-slate-600">表示できるレースがありません。</p>
                <div className="flex justify-center gap-2">
                  <button
                    onClick={() => setPage("import")}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg"
                  >
                    出馬表コピペで追加
                  </button>
                  <button
                    onClick={handleResetData}
                    className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg"
                  >
                    初期サンプルに戻す
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredRaces.map((race) => {
                  const top = predictRace(race)[0];
                  const fixed = snapshots.some((s) => s.raceId === race.id);
                  const hasResult = results.some((r) => r.raceId === race.id);
                  return (
                    <article
                      key={race.id}
                      onClick={() => handleOpenRace(race.id)}
                      className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 hover:border-emerald-500 hover:shadow-md transition cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {race.course} {race.raceNo}
                          </span>
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            {race.postTime || "--:--"}発走
                          </span>
                          {fixed && (
                            <span className="text-xs font-semibold px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">
                              予想固定済み
                            </span>
                          )}
                          {hasResult && (
                            <span className="text-xs font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                              結果入力済み
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-slate-500">{race.date}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteRace(race);
                            }}
                            className="text-xs text-rose-600 hover:text-rose-800 hover:bg-rose-50 px-2 py-0.5 rounded border border-rose-200 transition"
                          >
                            削除
                          </button>
                        </div>
                      </div>
                      <h2 className="text-base font-bold text-slate-800 mb-1">{race.name}</h2>
                      <p className="text-xs text-slate-500 mb-3">
                        {race.surface}
                        {race.distance}m / 出走 {race.horses.length}頭
                      </p>
                      {top && (
                        <div className="bg-slate-50 rounded-lg p-2.5 flex items-center justify-between border border-slate-100">
                          <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-rose-100 text-rose-700 border border-rose-300 text-xs font-bold flex items-center justify-center">
                              ◎
                            </span>
                            <div>
                              <div className="text-sm font-semibold">{top.horse.name}</div>
                              <div className="text-[11px] text-slate-500">
                                単勝 {Number(top.horse.odds).toFixed(1)}倍 / {top.horse.jockey}
                              </div>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-slate-500">
                              推定勝率 {pct(top.modelProb)} / 期待値 {signedPct(top.expectedValue)}
                            </div>
                            <div className="text-lg font-bold text-emerald-700">{top.score}</div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {page === "detail" && !selectedRace && (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8 text-center space-y-3">
            <p className="text-sm text-slate-600">表示できるレースがありません。</p>
            <button
              onClick={() => setPage("dashboard")}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg"
            >
              レース一覧へ戻る
            </button>
          </div>
        )}

        {page === "detail" && selectedRace && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <div className="text-xs text-emerald-700 font-semibold">
                    {selectedRace.date} {selectedRace.postTime || "--:--"}発走 /{" "}
                    {selectedRace.course} {selectedRace.raceNo}（{selectedRace.surface}
                    {selectedRace.distance}m）
                  </div>
                  <h2 className="text-xl font-bold text-slate-800">{selectedRace.name}</h2>
                </div>
                <select
                  value={selectedRace.id}
                  onChange={(e) => setSelectedRaceId(e.target.value)}
                  className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                >
                  {races.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.course}
                      {r.raceNo}（{r.postTime || "--:--"}）{r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2.5 mt-4">
                <h3 className="text-sm font-bold text-slate-700">
                  推定勝率ランキング（印は推定勝率順）
                </h3>
                {predictions.map((p, idx) => {
                  const mark = getMark(idx);
                  const maxProb = predictions[0]?.modelProb || 1;
                  return (
                    <div key={p.horse.id} className="flex items-center gap-2 text-sm">
                      <span
                        className={`w-6 h-6 rounded-full border text-xs font-bold flex items-center justify-center shrink-0 ${mark.cls}`}
                      >
                        {mark.label}
                      </span>
                      <span className="w-36 truncate font-medium">
                        {p.horse.num}. {p.horse.name}
                      </span>
                      <div className="flex-1 bg-slate-100 rounded-full h-4 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            idx === 0
                              ? "bg-rose-500"
                              : idx === 1
                                ? "bg-amber-500"
                                : idx === 2
                                  ? "bg-sky-500"
                                  : "bg-emerald-500"
                          }`}
                          style={{ width: `${Math.min(100, (p.modelProb / maxProb) * 100)}%` }}
                        />
                      </div>
                      <span className="w-16 text-right font-bold text-slate-700">
                        {pct(p.modelProb)}
                      </span>
                    </div>
                  );
                })}
                <p className="text-[11px] text-slate-500">
                  推定勝率は市場勝率（オッズ由来）を基礎スコアで補正した値です。期待値が正でも勝ちが保証されるわけではなく、モデルが正しい場合の目安です。複勝率は{placeCount}着以内の推定値です。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => void handleFixSnapshot()}
                  className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  予想を固定（スナップショット保存）
                </button>
                <span className="text-xs text-slate-500">
                  固定時刻とその時点のオッズ・推定勝率を保存します。固定後の編集はできません（削除のみ可）。
                </span>
              </div>
              {raceSnapshots.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {raceSnapshots.map((s) => {
                    const topEntry = [...s.entries].sort((a, b) => b.modelProb - a.modelProb)[0];
                    return (
                      <li
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-100 bg-sky-50 px-3 py-2 text-xs text-slate-700"
                      >
                        <span>
                          固定: {new Date(s.createdAt).toLocaleString("ja-JP")} / ◎ {topEntry?.name}
                          （推定勝率 {topEntry ? pct(topEntry.modelProb) : "-"}、オッズ{" "}
                          {topEntry?.odds.toFixed(1)}倍）/ a={s.params.a} b={s.params.b}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSnapshot(s)}
                          className="text-rose-600 hover:text-rose-800 hover:bg-rose-50 px-2 py-0.5 rounded border border-rose-200"
                        >
                          削除
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
              <table className="w-full min-w-[880px] text-sm text-left">
                <thead className="bg-slate-100 text-slate-600 text-xs">
                  <tr>
                    <th className="px-3 py-2.5">印</th>
                    <th className="px-3 py-2.5">馬番</th>
                    <th className="px-3 py-2.5">馬名</th>
                    <th className="px-3 py-2.5">騎手</th>
                    <th className="px-3 py-2.5 text-right">単勝オッズ</th>
                    <th className="px-3 py-2.5 text-right">推定勝率</th>
                    <th className="px-3 py-2.5 text-right">市場勝率</th>
                    <th className="px-3 py-2.5 text-right">差</th>
                    <th className="px-3 py-2.5 text-right">期待値</th>
                    <th className="px-3 py-2.5 text-right">複勝率</th>
                    <th className="px-3 py-2.5 text-right">ケリー目安</th>
                    <th className="px-3 py-2.5 text-right">充足度</th>
                    <th className="px-3 py-2.5 text-right">スコア</th>
                    <th className="px-3 py-2.5 text-center">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {predictions.map((p, idx) => {
                    const mark = getMark(idx);
                    const completeness = p.fundamental.dataCompleteness;
                    return (
                      <tr
                        key={p.horse.id}
                        onClick={() => setBreakdownHorseId(p.horse.id)}
                        className={`hover:bg-slate-50 cursor-pointer ${
                          breakdown?.horse.id === p.horse.id ? "bg-emerald-50" : ""
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex w-6 h-6 rounded-full border text-xs font-bold items-center justify-center ${mark.cls}`}
                          >
                            {mark.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">{p.horse.num}</td>
                        <td className="px-3 py-2.5 font-semibold">
                          {p.horse.name}
                          {p.horse.sexAge && (
                            <span className="ml-1 text-xs font-normal text-slate-500">
                              {p.horse.sexAge}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          {p.horse.jockey}
                          {p.horse.weightCarried !== undefined && (
                            <span className="ml-1 text-xs text-slate-400">
                              {p.horse.weightCarried.toFixed(1)}kg
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">{Number(p.horse.odds).toFixed(1)}</td>
                        <td className="px-3 py-2.5 text-right font-bold">{pct(p.modelProb)}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">
                          {pct(p.marketProb)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right ${
                            p.edge > 0 ? "text-emerald-700" : "text-slate-500"
                          }`}
                        >
                          {signedPct(p.edge)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-semibold ${
                            p.expectedValue > 0 ? "text-emerald-700" : "text-slate-500"
                          }`}
                        >
                          {signedPct(p.expectedValue)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-600">
                          {pct(p.placeProb)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-600">
                          {kellyAmount(p.modelProb, p.horse.odds, bankroll) > 0
                            ? `${kellyAmount(p.modelProb, p.horse.odds, bankroll).toLocaleString()}円`
                            : "-"}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right ${
                            completeness < 0.3
                              ? "text-rose-600 font-semibold"
                              : completeness < 0.7
                                ? "text-amber-600"
                                : "text-emerald-700"
                          }`}
                        >
                          {pct(completeness, 0)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                          {p.score}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteHorse(p.horse);
                            }}
                            className="text-xs text-rose-600 hover:text-rose-800 hover:bg-rose-50 px-2 py-0.5 rounded border border-rose-200 transition"
                          >
                            削除
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="px-3 py-2 text-[11px] text-slate-500 border-t border-slate-100">
                行をクリックすると評価内訳を表示します。ケリー目安は資金{bankroll.toLocaleString()}
                円に対する上限2%キャップ付きの仮想目安で、購入を推奨するものではありません。
              </p>
            </div>

            {breakdown && (
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-700">
                  評価内訳: {breakdown.horse.num}. {breakdown.horse.name}
                  <span className="ml-2 text-xs font-normal text-slate-500">
                    基礎スコア {breakdown.fundamental.score} / 過去走{" "}
                    {breakdown.fundamental.pastCount}件 / 充足度{" "}
                    {pct(breakdown.fundamental.dataCompleteness, 0)}
                  </span>
                </h3>
                <div className="space-y-2">
                  {breakdown.fundamental.elements.map((el) => (
                    <div key={el.key} className="flex items-center gap-2 text-sm">
                      <span className="w-32 shrink-0 text-slate-600">{el.label}</span>
                      <div className="flex-1 bg-slate-100 rounded-full h-3 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${el.hasData ? "bg-emerald-500" : "bg-slate-300"}`}
                          style={{ width: `${Math.min(100, el.score)}%` }}
                        />
                      </div>
                      <span className="w-12 text-right font-semibold">{el.score.toFixed(0)}</span>
                      <span className="w-14 text-right text-xs text-slate-400">
                        重み{el.weight}
                      </span>
                      <span className="hidden md:inline flex-1 text-xs text-slate-500">
                        {el.detail}
                      </span>
                    </div>
                  ))}
                </div>
                {breakdown.fundamental.dataCompleteness < 0.3 && (
                  <p className="text-xs text-rose-600">
                    データ充足度が低いため、推定勝率はほぼ市場勝率に寄っています。過去走CSVを取り込むと基礎スコアが実データで計算されます。
                  </p>
                )}
              </div>
            )}

            <form
              onSubmit={handleSaveResult}
              className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-700">
                結果入力
                {selectedResult && (
                  <span className="ml-2 text-xs font-normal text-amber-700">
                    入力済み（{new Date(selectedResult.recordedAt).toLocaleString("ja-JP")}）
                  </span>
                )}
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                {[0, 1, 2, 3, 4].map((i) => (
                  <label key={i} className="text-xs font-medium text-slate-600">
                    {i + 1}着{i >= 3 ? "（任意）" : ""}
                    <select
                      value={resultForm.finish[i]}
                      onChange={(e) => {
                        const finish = [...resultForm.finish];
                        finish[i] = e.target.value;
                        setResultForm({ ...resultForm, finish });
                      }}
                      className="mt-1 w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white"
                    >
                      <option value="">未選択</option>
                      {selectedRace.horses.map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.num}. {h.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <label className="text-xs font-medium text-slate-600">
                  単勝払戻（100円あたり・任意）
                  <input
                    type="number"
                    min="100"
                    step="10"
                    value={resultForm.winPayout}
                    onChange={(e) => setResultForm({ ...resultForm, winPayout: e.target.value })}
                    placeholder="例: 320"
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
                {[0, 1, 2].map((i) => (
                  <label key={i} className="text-xs font-medium text-slate-600">
                    複勝払戻 {i + 1}着（任意）
                    <input
                      type="number"
                      min="100"
                      step="10"
                      value={resultForm.placePayouts[i]}
                      onChange={(e) => {
                        const placePayouts = [...resultForm.placePayouts];
                        placePayouts[i] = e.target.value;
                        setResultForm({ ...resultForm, placePayouts });
                      }}
                      placeholder="例: 150"
                      className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                    />
                  </label>
                ))}
              </div>
              {resultError && <p className="text-sm text-rose-600">{resultError}</p>}
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  結果を保存
                </button>
                {selectedResult && (
                  <button
                    type="button"
                    onClick={handleDeleteResult}
                    className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
                  >
                    結果入力を削除
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                払戻を入力しない場合、回収率は固定時オッズ×100円で近似します。
              </p>
            </form>

            <form
              onSubmit={handleAddHorse}
              className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-700">このレースに出走馬を手入力で追加</h3>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                <input
                  type="text"
                  placeholder="馬名（必須）"
                  value={newHorse.name}
                  onChange={(e) => setNewHorse({ ...newHorse, name: e.target.value })}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm col-span-2 md:col-span-1"
                  required
                />
                <input
                  type="text"
                  placeholder="騎手"
                  value={newHorse.jockey}
                  onChange={(e) => setNewHorse({ ...newHorse, jockey: e.target.value })}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                />
                <input
                  type="number"
                  step="0.1"
                  min="1.0"
                  placeholder="オッズ"
                  value={newHorse.odds}
                  onChange={(e) => setNewHorse({ ...newHorse, odds: e.target.value })}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  placeholder="近走(0-100)"
                  value={newHorse.recentForm}
                  onChange={(e) => setNewHorse({ ...newHorse, recentForm: e.target.value })}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  placeholder="距離適性(0-100)"
                  value={newHorse.distanceFit}
                  onChange={(e) => setNewHorse({ ...newHorse, distanceFit: e.target.value })}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                />
                <input
                  type="number"
                  min="0"
                  max="100"
                  placeholder="騎手(0-100)"
                  value={newHorse.jockeyScore}
                  onChange={(e) => setNewHorse({ ...newHorse, jockeyScore: e.target.value })}
                  className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                />
              </div>
              <button
                type="submit"
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
              >
                ＋ 馬を追加して再計算
              </button>
            </form>
          </div>
        )}

        {page === "import" && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
              <div>
                <h2 className="text-lg font-bold text-slate-800">出馬表コピペ → レース追加</h2>
                <p className="text-xs text-slate-500 mt-1">
                  「○○のデータベース」形式（馬ごとに前走〜5走前の過去走が並ぶコピペ）に対応しています。過去走も一緒に取り込み、近走・距離適性・コース適性・休養・騎手評価を実データから計算します。従来の出馬表形式（馬名 / 性齢 / 騎手 斤量 オッズ / N人気）も使えます。日付・R数・レース名は上の入力欄の値を使います。
                </p>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <label className="text-xs font-medium text-slate-600">
                  日付
                  <input
                    type="date"
                    value={pasteMeta.date}
                    onChange={(e) => setPasteMeta({ ...pasteMeta, date: e.target.value })}
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-xs font-medium text-slate-600">
                  発走時刻
                  <input
                    type="text"
                    value={pasteMeta.postTime}
                    onChange={(e) => setPasteMeta({ ...pasteMeta, postTime: e.target.value })}
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-xs font-medium text-slate-600">
                  競馬場
                  <input
                    type="text"
                    value={pasteMeta.course}
                    onChange={(e) => setPasteMeta({ ...pasteMeta, course: e.target.value })}
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-xs font-medium text-slate-600">
                  R数
                  <input
                    type="text"
                    value={pasteMeta.raceNo}
                    onChange={(e) => setPasteMeta({ ...pasteMeta, raceNo: e.target.value })}
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-xs font-medium text-slate-600 col-span-2">
                  レース名
                  <input
                    type="text"
                    value={pasteMeta.name}
                    onChange={(e) => setPasteMeta({ ...pasteMeta, name: e.target.value })}
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-xs font-medium text-slate-600">
                  コース
                  <select
                    value={pasteMeta.surface}
                    onChange={(e) =>
                      setPasteMeta({
                        ...pasteMeta,
                        surface: e.target.value === "ダ" ? "ダ" : "芝",
                      })
                    }
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm bg-white"
                  >
                    <option value="芝">芝</option>
                    <option value="ダ">ダ</option>
                  </select>
                </label>
                <label className="text-xs font-medium text-slate-600">
                  距離(m)
                  <input
                    type="number"
                    value={pasteMeta.distance}
                    onChange={(e) =>
                      setPasteMeta({ ...pasteMeta, distance: Number(e.target.value) })
                    }
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
              </div>

              <textarea
                rows={8}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="ここに「○○のデータベース」形式のテキストを貼り付けてください（全頭分まとめて可）..."
                className="w-full border border-slate-300 rounded-lg p-3 text-sm font-mono"
              />

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleConvertPaste}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  変換してプレビュー
                </button>
                {previewRace && (
                  <button
                    type="button"
                    onClick={handleAddPreviewRace}
                    className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                  >
                    ＋ このレースをダッシュボードに追加
                  </button>
                )}
              </div>

              {pasteError && <p className="text-sm text-rose-600">{pasteError}</p>}
              {previewWarnings.length > 0 && (
                <ul className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 space-y-1">
                  {previewWarnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}

              {previewRace && (
                <div className="border border-slate-200 rounded-lg overflow-x-auto">
                  <div className="bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 border-b border-slate-200">
                    プレビュー: {previewRace.date} {previewRace.course} {previewRace.raceNo}{" "}
                    {previewRace.name}（{previewRace.surface}
                    {previewRace.distance}m・{previewRace.horses.length}頭
                    {previewPast.length > 0 && `・過去走${previewPast.length}件`}）
                  </div>
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-100 text-xs text-slate-600">
                      <tr>
                        <th className="px-3 py-2">馬番</th>
                        <th className="px-3 py-2">馬名</th>
                        <th className="px-3 py-2">性齢</th>
                        <th className="px-3 py-2">騎手</th>
                        <th className="px-3 py-2 text-right">斤量</th>
                        <th className="px-3 py-2 text-right">単勝オッズ</th>
                        <th className="px-3 py-2 text-right">過去走</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRace.horses.map((h) => (
                        <tr key={h.id}>
                          <td className="px-3 py-2">{h.num}</td>
                          <td className="px-3 py-2 font-semibold">{h.name}</td>
                          <td className="px-3 py-2">{h.sexAge || "-"}</td>
                          <td className="px-3 py-2">{h.jockey}</td>
                          <td className="px-3 py-2 text-right">
                            {h.weightCarried !== undefined ? h.weightCarried.toFixed(1) : "-"}
                          </td>
                          <td className="px-3 py-2 text-right">{Number(h.odds).toFixed(1)}</td>
                          <td className="px-3 py-2 text-right">
                            {previewPast.filter((p) => p.horseName === h.name).length}走
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
              <div>
                <h2 className="text-lg font-bold text-slate-800">CSV取り込み（出馬表／過去走）</h2>
                <p className="text-xs text-slate-500 mt-1">
                  出馬表CSV（race_id,date,course,raceNo,distance,surface,num,name,jockey,odds,recentForm,distanceFit,jockeyScore 形式）と過去走CSVの両方に対応し、自動判別します。出馬表CSVはレースとして取り込み、手入力スコア（recentForm等）も基礎スコア計算に使います。過去走CSVは馬名で紐付けます。現在、過去走 {pastPerformances.length}件保存中。
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadText("past_performances_template.csv", PAST_CSV_TEMPLATE, "text/csv")
                  }
                  className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  過去走テンプレート
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadText("race_entry_template.csv", RACE_CSV_TEMPLATE, "text/csv")
                  }
                  className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  出馬表テンプレート
                </button>
                <label className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium px-4 py-2 rounded-lg cursor-pointer transition">
                  CSVファイルを選ぶ
                  <input
                    type="file"
                    accept=".csv,.tsv,text/csv,text/plain"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        void file.text().then((text) => {
                          setCsvText(text);
                          handleParseCsv(text);
                        });
                      }
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
                {pastPerformances.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm(`過去走データ${pastPerformances.length}件をすべて削除しますか？`)) {
                        setPastPerformances([]);
                      }
                    }}
                    className="bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-medium px-4 py-2 rounded-lg border border-rose-200 transition"
                  >
                    過去走を全削除
                  </button>
                )}
              </div>
              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={RACE_CSV_TEMPLATE}
                className="w-full border border-slate-300 rounded-lg p-3 text-sm font-mono"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleParseCsv()}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  検証してプレビュー
                </button>
                {csvPreview && csvPreview.records.length > 0 && (
                  <button
                    type="button"
                    onClick={handleImportCsv}
                    className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                  >
                    ＋ 過去走{csvPreview.records.length}件を取り込む（重複は除外）
                  </button>
                )}
                {raceCsvPreview && raceCsvPreview.races.length > 0 && (
                  <button
                    type="button"
                    onClick={handleImportRaceCsv}
                    className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                  >
                    ＋ {raceCsvPreview.races.length}レース・
                    {raceCsvPreview.races.reduce((sum, r) => sum + r.horses.length, 0)}
                    頭を取り込んで計算する
                  </button>
                )}
              </div>
              {raceCsvPreview && (
                <div className="space-y-2 text-sm">
                  <p className="text-slate-700">
                    出馬表CSVとして判別:{" "}
                    <span className="font-bold">
                      {raceCsvPreview.races.length}レース・
                      {raceCsvPreview.races.reduce((sum, r) => sum + r.horses.length, 0)}頭
                    </span>
                    {raceCsvPreview.errors.length > 0 && (
                      <span className="text-rose-600">
                        {" "}
                        / エラー {raceCsvPreview.errors.length}行
                      </span>
                    )}
                  </p>
                  {raceCsvPreview.errors.length > 0 && (
                    <ul className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 space-y-1 max-h-40 overflow-y-auto">
                      {raceCsvPreview.errors.slice(0, 50).map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                  )}
                  {raceCsvPreview.races.map((race) => (
                    <div key={race.id} className="border border-slate-200 rounded-lg overflow-x-auto">
                      <div className="bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 border-b border-slate-200">
                        {race.date} {race.course} {race.raceNo} {race.name}（{race.surface}
                        {race.distance}m・{race.horses.length}頭）
                      </div>
                      <table className="w-full min-w-[560px] text-sm text-left">
                        <thead className="bg-slate-100 text-xs text-slate-600">
                          <tr>
                            <th className="px-3 py-2">馬番</th>
                            <th className="px-3 py-2">馬名</th>
                            <th className="px-3 py-2">騎手</th>
                            <th className="px-3 py-2 text-right">オッズ</th>
                            <th className="px-3 py-2 text-right">近走</th>
                            <th className="px-3 py-2 text-right">距離適性</th>
                            <th className="px-3 py-2 text-right">騎手評価</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {race.horses.map((h) => (
                            <tr key={h.id}>
                              <td className="px-3 py-2">{h.num}</td>
                              <td className="px-3 py-2 font-semibold">{h.name}</td>
                              <td className="px-3 py-2">{h.jockey}</td>
                              <td className="px-3 py-2 text-right">{h.odds.toFixed(1)}</td>
                              <td className="px-3 py-2 text-right">{h.recentForm}</td>
                              <td className="px-3 py-2 text-right">{h.distanceFit}</td>
                              <td className="px-3 py-2 text-right">{h.jockeyScore}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}
              {csvPreview && (
                <div className="space-y-2 text-sm">
                  <p className="text-slate-700">
                    取り込み可能: <span className="font-bold">{csvPreview.records.length}件</span>
                    {csvPreview.errors.length > 0 && (
                      <span className="text-rose-600"> / エラー {csvPreview.errors.length}行</span>
                    )}
                  </p>
                  {csvPreview.errors.length > 0 && (
                    <ul className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 space-y-1 max-h-40 overflow-y-auto">
                      {csvPreview.errors.slice(0, 50).map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                  )}
                  {csvPreview.records.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-x-auto">
                      <table className="w-full min-w-[560px] text-sm text-left">
                        <thead className="bg-slate-100 text-xs text-slate-600">
                          <tr>
                            <th className="px-3 py-2">馬名</th>
                            <th className="px-3 py-2">日付</th>
                            <th className="px-3 py-2">競馬場</th>
                            <th className="px-3 py-2">条件</th>
                            <th className="px-3 py-2 text-right">着順</th>
                            <th className="px-3 py-2">騎手</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {csvPreview.records.slice(0, 20).map((r) => (
                            <tr key={r.id}>
                              <td className="px-3 py-2 font-semibold">{r.horseName}</td>
                              <td className="px-3 py-2">{r.date}</td>
                              <td className="px-3 py-2">
                                {r.course} {r.raceNo || ""}
                              </td>
                              <td className="px-3 py-2">
                                {r.surface}
                                {r.distance}m
                              </td>
                              <td className="px-3 py-2 text-right">
                                {r.finish}着/{r.fieldSize}頭
                              </td>
                              <td className="px-3 py-2">{r.jockey || "-"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {csvPreview.records.length > 20 && (
                        <p className="px-3 py-2 text-xs text-slate-500">
                          ほか{csvPreview.records.length - 20}件
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {page === "verification" && (
          <VerificationPanel
            snapshots={snapshots}
            results={results}
            evThreshold={evThreshold}
            onEvThresholdChange={setEvThreshold}
            modelParams={modelParams}
            onAdoptParams={(params) => {
              setModelParams(params);
              setNotice(`モデルパラメータを a=${params.a} / b=${params.b} に更新しました。`);
            }}
          />
        )}

        {page === "settings" && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-slate-800">予想スコアの重み調整</h2>
                <span className="text-xs text-slate-500">合計比重: {totalWeight}</span>
              </div>
              <p className="text-xs text-slate-500">
                従来スコア（参考表示）の重みです。推定勝率は下の基礎スコア重みとモデルパラメータで決まります。
              </p>
              {(
                [
                  { key: "odds", label: "単勝オッズ（人気）" },
                  { key: "recentForm", label: "近走成績" },
                  { key: "distanceFit", label: "距離適性" },
                  { key: "jockeyScore", label: "騎手評価" },
                ] as { key: keyof Weights; label: string }[]
              ).map((item) => (
                <div key={item.key} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="font-medium text-slate-700">{item.label}</span>
                    <span className="font-bold text-emerald-700">{weights[item.key]}</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={weights[item.key]}
                    onChange={(e) =>
                      setWeights({ ...weights, [item.key]: Number(e.target.value) })
                    }
                    className="w-full accent-emerald-600"
                  />
                </div>
              ))}
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
              <h2 className="text-lg font-bold text-slate-800">基礎スコアの要素別重み</h2>
              <p className="text-xs text-slate-500">
                オッズを含まない基礎スコアの構成です。過去走データがない要素は中立値50で計算されます。
              </p>
              {(
                [
                  { key: "recentForm", label: "近走成績" },
                  { key: "distanceFit", label: "距離適性" },
                  { key: "courseFit", label: "コース・馬場適性" },
                  { key: "rest", label: "休養" },
                  { key: "jockey", label: "騎手評価" },
                  { key: "weightChange", label: "斤量・馬体重変化" },
                  { key: "manual", label: "手入力評価（代替）" },
                ] as { key: keyof FeatureWeights; label: string }[]
              ).map((item) => (
                <div key={item.key} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="font-medium text-slate-700">{item.label}</span>
                    <span className="font-bold text-emerald-700">
                      {featureWeights[item.key]}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={featureWeights[item.key]}
                    onChange={(e) =>
                      setFeatureWeights({
                        ...featureWeights,
                        [item.key]: Number(e.target.value),
                      })
                    }
                    className="w-full accent-emerald-600"
                  />
                </div>
              ))}
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
              <h2 className="text-lg font-bold text-slate-800">勝率モデル・資金設定</h2>
              <p className="text-xs text-slate-500">
                推定勝率 = softmax(a×ln(市場勝率) + b×基礎スコア標準化値)。a=1・b=0で市場勝率と一致します。初期値は a=1.0 / b=0.3 です。検証画面で100レース以上溜まると推定値を採用できます。
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <label className="text-sm font-medium text-slate-700">
                  a（市場への信頼度）:{" "}
                  <span className="font-bold text-emerald-700">{modelParams.a.toFixed(2)}</span>
                  <input
                    type="range"
                    min="0"
                    max="2"
                    step="0.05"
                    value={modelParams.a}
                    onChange={(e) =>
                      setModelParams({ ...modelParams, a: Number(e.target.value) })
                    }
                    className="mt-1 w-full accent-emerald-600"
                  />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  b（基礎スコアの影響度）:{" "}
                  <span className="font-bold text-emerald-700">{modelParams.b.toFixed(2)}</span>
                  <input
                    type="range"
                    min="0"
                    max="2"
                    step="0.05"
                    value={modelParams.b}
                    onChange={(e) =>
                      setModelParams({ ...modelParams, b: Number(e.target.value) })
                    }
                    className="mt-1 w-full accent-emerald-600"
                  />
                </label>
                <label className="text-sm font-medium text-slate-700">
                  資金額（ケリー目安用・円）
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    value={bankroll}
                    onChange={(e) => setBankroll(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setModelParams({ ...DEFAULT_MODEL_PARAMS })}
                  className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  パラメータを初期値に戻す（a=1.0 / b=0.3）
                </button>
                <button
                  type="button"
                  onClick={() => setFeatureWeights({ ...DEFAULT_FEATURE_WEIGHTS })}
                  className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  基礎スコア重みを初期値に戻す
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                ケリー目安は資金の2%を上限とする仮想の目安です。馬券購入の自動化は行いません。
              </p>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-3">
              <h2 className="text-lg font-bold text-slate-800">
                データ管理（JSONインポート / エクスポート / 初期化）
              </h2>
              <p className="text-xs text-slate-500">
                ※レースJSONファイルを読み込むと既存のレースを残したまま追加（同一IDは更新）されます。全データバックアップには重み・基礎スコア重み・モデルパラメータ・資金額・過去走・結果・スナップショットも含まれます。旧形式のバックアップも読み込めます。
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <label className="bg-sky-600 hover:bg-sky-700 text-white text-sm font-medium px-4 py-2 rounded-lg cursor-pointer transition">
                  JSONファイルを読み込む
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={(e) => {
                      void handleImportJSON(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </label>
                <button
                  onClick={() =>
                    downloadText("keiba_races.json", JSON.stringify(races, null, 2))
                  }
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  現在の全レースをJSON保存
                </button>
                <button
                  onClick={() =>
                    downloadText(
                      "keiba_backup.json",
                      JSON.stringify(
                        createBackup(races, weights, {
                          pastPerformances,
                          results,
                          snapshots,
                          featureWeights,
                          modelParams,
                          bankroll,
                        }),
                        null,
                        2,
                      ),
                    )
                  }
                  className="bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  全データバックアップを保存
                </button>
                <button
                  onClick={handleResetData}
                  className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  初期サンプルに戻す
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 flex justify-around py-2 z-20">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.page}
            onClick={() => setPage(item.page)}
            className={`text-xs font-semibold px-2 py-1.5 rounded-lg ${
              page === item.page ? "bg-emerald-50 text-emerald-700" : "text-slate-500"
            }`}
          >
            {item.shortLabel}
          </button>
        ))}
      </nav>
    </div>
  );
}

function VerificationPanel(props: {
  snapshots: PredictionSnapshot[];
  results: RaceResult[];
  evThreshold: number;
  onEvThresholdChange: (v: number) => void;
  modelParams: ModelParams;
  onAdoptParams: (params: ModelParams) => void;
}) {
  const verified = useMemo(
    () => collectVerifiedRaces(props.snapshots, props.results),
    [props.snapshots, props.results],
  );
  const n = verified.length;
  const modelLoss = logLoss(verified, (e) => e.modelProb);
  const marketLoss = logLoss(verified, (e) => e.marketProb);
  const brier = brierScore(verified);
  const top = topPickStats(verified);
  const evStats = expectedValueStats(verified, props.evThreshold);
  const calibration = calibrationBins(verified);
  const oddsBands = oddsBandStats(verified);
  const estimate = useMemo(() => estimateParams(verified), [verified]);
  const wf = useMemo(() => walkForward(verified), [verified]);
  const period =
    n > 0
      ? `${verified[0].snapshot.raceDate ?? verified[0].snapshot.createdAt.slice(0, 10)} 〜 ${
          verified[n - 1].snapshot.raceDate ?? verified[n - 1].snapshot.createdAt.slice(0, 10)
        }`
      : "-";
  const enoughSamples = n >= 100;

  const statCard = (label: string, value: string, sub: string) => (
    <div className="bg-slate-50 rounded-lg border border-slate-100 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-bold text-slate-800">{value}</div>
      <div className="text-[11px] text-slate-500">{sub}</div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-800">検証ダッシュボード</h2>
          <p className="text-xs text-slate-500 mt-1">
            対象は「予想を固定（スナップショット）し、結果を入力したレース」です。同一レースに複数固定した場合は最新の1件だけを使います。払戻未入力の回収率は固定時オッズで近似します。
          </p>
        </div>

        {!enoughSamples && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            対象は{n}レースです。標本が少なく（目安100レース未満）、結論を出すには早い段階です。回収率などの数字は参考として見てください。
          </p>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {statCard("対象レース数", `${n}レース`, `期間: ${period}`)}
          {statCard(
            "対数損失（モデル）",
            fmtNum(modelLoss),
            `市場: ${fmtNum(marketLoss)}（小さいほど良い、n=${n}）`,
          )}
          {statCard("Brierスコア", fmtNum(brier), `小さいほど良い（n=${n}）`)}
          {statCard(
            "モデル vs 市場",
            modelLoss !== null && marketLoss !== null
              ? modelLoss < marketLoss
                ? "モデル優位"
                : modelLoss > marketLoss
                  ? "市場優位"
                  : "同等"
              : "-",
            `対数損失の差: ${
              modelLoss !== null && marketLoss !== null
                ? (modelLoss - marketLoss).toFixed(3)
                : "-"
            }（n=${n}）`,
          )}
          {statCard(
            "◎的中率",
            top.hitRate !== null ? pct(top.hitRate) : "-",
            `${top.hits}/${top.bets}レース`,
          )}
          {statCard(
            "◎単勝回収率",
            top.roi !== null ? pct(top.roi, 0) : "-",
            `定額100円買い（n=${top.bets}）`,
          )}
          {statCard(
            `期待値>${signedPct(props.evThreshold, 0)} 回収率`,
            evStats.roi !== null ? pct(evStats.roi, 0) : "-",
            `${evStats.hits}/${evStats.bets}頭的中`,
          )}
          {statCard(
            "現在のパラメータ",
            `a=${props.modelParams.a.toFixed(2)} / b=${props.modelParams.b.toFixed(2)}`,
            "重み設定画面で手動調整可",
          )}
        </div>

        <label className="flex items-center gap-3 text-sm text-slate-700">
          期待値の閾値: <span className="font-bold">{signedPct(props.evThreshold, 0)}</span>
          <input
            type="range"
            min="-0.2"
            max="0.5"
            step="0.05"
            value={props.evThreshold}
            onChange={(e) => props.onEvThresholdChange(Number(e.target.value))}
            className="flex-1 accent-emerald-600"
          />
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-700">校正表（推定勝率 vs 実際の勝率）</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[360px] text-sm text-left">
              <thead className="bg-slate-100 text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2">推定勝率の帯</th>
                  <th className="px-3 py-2 text-right">頭数</th>
                  <th className="px-3 py-2 text-right">平均推定勝率</th>
                  <th className="px-3 py-2 text-right">実際の勝率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {calibration.map((bin) => (
                  <tr key={bin.label}>
                    <td className="px-3 py-2">{bin.label}</td>
                    <td className="px-3 py-2 text-right">{bin.count}</td>
                    <td className="px-3 py-2 text-right">
                      {bin.avgProb !== null ? pct(bin.avgProb) : "-"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {bin.actualRate !== null ? pct(bin.actualRate) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500">
            平均推定勝率と実際の勝率が近いほど、確率の見積もりが合っています（対象{n}レース）。
          </p>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-700">オッズ帯別成績（全出走馬・単勝定額）</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm text-left">
              <thead className="bg-slate-100 text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2">オッズ帯</th>
                  <th className="px-3 py-2 text-right">頭数</th>
                  <th className="px-3 py-2 text-right">勝率</th>
                  <th className="px-3 py-2 text-right">平均推定勝率</th>
                  <th className="px-3 py-2 text-right">回収率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {oddsBands.map((band) => (
                  <tr key={band.label}>
                    <td className="px-3 py-2">{band.label}</td>
                    <td className="px-3 py-2 text-right">{band.bets}</td>
                    <td className="px-3 py-2 text-right">
                      {band.hitRate !== null ? pct(band.hitRate) : "-"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {band.avgModelProb !== null ? pct(band.avgModelProb) : "-"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {band.roi !== null ? pct(band.roi, 0) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500">対象{n}レースの全出走馬が母数です。</p>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-3">
        <h3 className="text-sm font-bold text-slate-700">パラメータ推定（a / b グリッドサーチ）</h3>
        {estimate ? (
          <>
            <p className="text-sm text-slate-700">
              対数損失を最小化する推定値:{" "}
              <span className="font-bold">
                a={estimate.params.a.toFixed(1)} / b={estimate.params.b.toFixed(1)}
              </span>{" "}
              （対数損失 {estimate.logLoss.toFixed(3)}、n={estimate.sampleSize}）
            </p>
            {enoughSamples ? (
              <button
                type="button"
                onClick={() => props.onAdoptParams(estimate.params)}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
              >
                推定値を採用する
              </button>
            ) : (
              <p className="text-xs text-amber-700">
                100レース未満のため推定値は参考表示のみで、採用はできません。初期値（a=1.0 / b=0.3）または手動設定を維持してください。過学習を避けるための制限です。
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-500">
            検証対象レースがまだありません。予想を固定して結果を入力すると推定できるようになります。
          </p>
        )}

        <h3 className="text-sm font-bold text-slate-700 pt-2">ウォークフォワード評価</h3>
        {wf ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm text-left">
              <thead className="bg-slate-100 text-xs text-slate-600">
                <tr>
                  <th className="px-3 py-2">区分</th>
                  <th className="px-3 py-2 text-right">レース数</th>
                  <th className="px-3 py-2 text-right">対数損失</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-3 py-2">
                    学習（前半）→ 推定 a={wf.estimatedParams?.a.toFixed(1) ?? "-"} / b=
                    {wf.estimatedParams?.b.toFixed(1) ?? "-"}
                  </td>
                  <td className="px-3 py-2 text-right">{wf.trainSize}</td>
                  <td className="px-3 py-2 text-right">-</td>
                </tr>
                <tr>
                  <td className="px-3 py-2">評価（後半）・推定パラメータ適用</td>
                  <td className="px-3 py-2 text-right">{wf.testSize}</td>
                  <td className="px-3 py-2 text-right">{fmtNum(wf.testLogLossModel)}</td>
                </tr>
                <tr>
                  <td className="px-3 py-2">評価（後半）・固定時点の推定勝率</td>
                  <td className="px-3 py-2 text-right">{wf.testSize}</td>
                  <td className="px-3 py-2 text-right">{fmtNum(wf.testLogLossSnapshot)}</td>
                </tr>
                <tr>
                  <td className="px-3 py-2">評価（後半）・市場勝率</td>
                  <td className="px-3 py-2 text-right">{wf.testSize}</td>
                  <td className="px-3 py-2 text-right">{fmtNum(wf.testLogLossMarket)}</td>
                </tr>
              </tbody>
            </table>
            <p className="text-[11px] text-slate-500 mt-2">
              古いデータで推定し、新しいデータで評価します。推定パラメータ適用の対数損失が市場より小さければ、基礎スコアに情報がある可能性を示します。
            </p>
          </div>
        ) : (
          <p className="text-sm text-slate-500">対象が4レース以上になると表示されます（現在{n}レース）。</p>
        )}
      </div>
    </div>
  );
}
