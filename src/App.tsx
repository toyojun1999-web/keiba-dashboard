import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { DEFAULT_RACES, DEFAULT_WEIGHTS } from "./data/defaultRaces";
import { createId, parseShutubaText } from "./lib/parser";
import { getMark, rankHorses } from "./lib/scoring";
import { loadState, saveRaces, saveWeights } from "./lib/storage";
import { createBackup, mergeRaces, parseImportData } from "./lib/validation";
import type { Horse, Page, Race, RaceMeta, Weights } from "./types";

const NAV_ITEMS: { page: Page; label: string; shortLabel: string }[] = [
  { page: "dashboard", label: "レース一覧", shortLabel: "レース一覧" },
  { page: "detail", label: "詳細・予想", shortLabel: "詳細・予想" },
  { page: "import", label: "出馬表コピペ", shortLabel: "コピペ" },
  { page: "settings", label: "重み設定", shortLabel: "重み設定" },
];

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [races, setRaces] = useState<Race[]>([]);
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedRaceId, setSelectedRaceId] = useState("");
  const [courseFilter, setCourseFilter] = useState("すべて");
  const [surfaceFilter, setSurfaceFilter] = useState("すべて");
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
  const [pasteError, setPasteError] = useState("");
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadState()
      .then((state) => {
        if (cancelled) return;
        setRaces(state.races);
        setWeights(state.weights);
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

  const rankedHorses = useMemo(
    () => (selectedRace ? rankHorses(selectedRace.horses, weights) : []),
    [selectedRace, weights],
  );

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
    const parsed = parseShutubaText(pasteText, pasteMeta);
    if (parsed.horses.length === 0) {
      setPasteError("馬データを抽出できませんでした。出馬表の行が含まれているか確認してください。");
      setPreviewRace(null);
      return;
    }
    setPreviewRace(parsed);
  };

  const handleAddPreviewRace = () => {
    if (!previewRace) return;
    setRaces((prev) => [previewRace, ...prev]);
    setSelectedRaceId(previewRace.id);
    setPreviewRace(null);
    setPasteText("");
    setPage("detail");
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
      setSelectedRaceId(imported.races[0].id);
      alert(`${imported.races.length}件のレースデータを追加（同一IDは更新）しました。`);
    } catch {
      alert("JSONの読み込みに失敗しました。");
    }
  };

  const handleResetData = () => {
    if (!confirm("サンプルデータと重み設定を初期状態に戻しますか？")) return;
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
                レース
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
                  const topHorse = rankHorses(race.horses, weights)[0];
                  return (
                    <article
                      key={race.id}
                      onClick={() => handleOpenRace(race.id)}
                      className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 hover:border-emerald-500 hover:shadow-md transition cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {race.course} {race.raceNo}
                          </span>
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            {race.postTime || "--:--"}発走
                          </span>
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
                      {topHorse && (
                        <div className="bg-slate-50 rounded-lg p-2.5 flex items-center justify-between border border-slate-100">
                          <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-full bg-rose-100 text-rose-700 border border-rose-300 text-xs font-bold flex items-center justify-center">
                              ◎
                            </span>
                            <div>
                              <div className="text-sm font-semibold">{topHorse.name}</div>
                              <div className="text-[11px] text-slate-500">
                                単勝 {Number(topHorse.odds).toFixed(1)}倍 / {topHorse.jockey}
                              </div>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-slate-500">予想スコア</div>
                            <div className="text-lg font-bold text-emerald-700">{topHorse.score}</div>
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
                <h3 className="text-sm font-bold text-slate-700">予想スコアランキング（棒グラフ）</h3>
                {rankedHorses.map((h, idx) => {
                  const mark = getMark(idx);
                  return (
                    <div key={h.id} className="flex items-center gap-2 text-sm">
                      <span
                        className={`w-6 h-6 rounded-full border text-xs font-bold flex items-center justify-center shrink-0 ${mark.cls}`}
                      >
                        {mark.label}
                      </span>
                      <span className="w-36 truncate font-medium">
                        {h.num}. {h.name}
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
                          style={{ width: `${Math.min(100, h.score)}%` }}
                        />
                      </div>
                      <span className="w-12 text-right font-bold text-slate-700">{h.score}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-100 text-slate-600 text-xs">
                  <tr>
                    <th className="px-3 py-2.5">印</th>
                    <th className="px-3 py-2.5">馬番</th>
                    <th className="px-3 py-2.5">馬名</th>
                    <th className="px-3 py-2.5">騎手</th>
                    <th className="px-3 py-2.5 text-right">単勝オッズ</th>
                    <th className="px-3 py-2.5 text-right">近走</th>
                    <th className="px-3 py-2.5 text-right">距離適性</th>
                    <th className="px-3 py-2.5 text-right">騎手評価</th>
                    <th className="px-3 py-2.5 text-right">スコア</th>
                    <th className="px-3 py-2.5 text-center">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rankedHorses.map((h, idx) => {
                    const mark = getMark(idx);
                    return (
                      <tr key={h.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex w-6 h-6 rounded-full border text-xs font-bold items-center justify-center ${mark.cls}`}
                          >
                            {mark.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">{h.num}</td>
                        <td className="px-3 py-2.5 font-semibold">{h.name}</td>
                        <td className="px-3 py-2.5 text-slate-600">{h.jockey}</td>
                        <td className="px-3 py-2.5 text-right">{Number(h.odds).toFixed(1)}</td>
                        <td className="px-3 py-2.5 text-right">{h.recentForm}</td>
                        <td className="px-3 py-2.5 text-right">{h.distanceFit}</td>
                        <td className="px-3 py-2.5 text-right">{h.jockeyScore}</td>
                        <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                          {h.score}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteHorse(h)}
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
            </div>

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
                  netkeibaの「馬名 / 性齢 / ○○のデータベース / 騎手 斤量 オッズ / N人気」形式のコピペに対応しています。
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
                placeholder="ここに出馬表のテキストを貼り付けてください..."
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

              {previewRace && (
                <div className="border border-slate-200 rounded-lg overflow-x-auto">
                  <div className="bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 border-b border-slate-200">
                    プレビュー: {previewRace.course} {previewRace.raceNo} {previewRace.name}（
                    {previewRace.horses.length}頭）
                  </div>
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-100 text-xs text-slate-600">
                      <tr>
                        <th className="px-3 py-2">馬番</th>
                        <th className="px-3 py-2">馬名</th>
                        <th className="px-3 py-2">騎手</th>
                        <th className="px-3 py-2 text-right">単勝オッズ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRace.horses.map((h) => (
                        <tr key={h.id}>
                          <td className="px-3 py-2">{h.num}</td>
                          <td className="px-3 py-2 font-semibold">{h.name}</td>
                          <td className="px-3 py-2">{h.jockey}</td>
                          <td className="px-3 py-2 text-right">{Number(h.odds).toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {page === "settings" && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-slate-800">予想スコアの重み調整</h2>
                <span className="text-xs text-slate-500">合計比重: {totalWeight}</span>
              </div>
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

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 space-y-3">
              <h2 className="text-lg font-bold text-slate-800">
                データ管理（JSONインポート / エクスポート / 初期化）
              </h2>
              <p className="text-xs text-slate-500">
                ※レースJSONファイルを読み込むと既存のレースを残したまま追加（同一IDは更新）されます。全データバックアップには重み設定も含まれます。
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
                  onClick={() => downloadJson("keiba_races.json", races)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg transition"
                >
                  現在の全レースをJSON保存
                </button>
                <button
                  onClick={() =>
                    downloadJson("keiba_backup.json", createBackup(races, weights))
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
            className={`text-xs font-semibold px-2.5 py-1.5 rounded-lg ${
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
