import { useCallback, useEffect, useState } from "react";
import { PREHAB_SECTIONS, SectionId } from "../data/prehabData";
import { usePrehabLog } from "../hooks/usePrehabLog";
import { useSessionTimer } from "../hooks/useSessionTimer";
import { usePrehabLevels } from "../hooks/usePrehabLevels";
import { mainProgress, sectionDone } from "../lib/prehabLog";
import { dayActive } from "../lib/prehabDay";
import { isRehabSessionDay, sessionsThisWeek } from "../lib/physioSummary";
import { chipView, pillVisible, receiptView, setsTicked } from "../lib/saveFeedback";
import { useNow, useOnline } from "../hooks/useNow";
import SessionTimer from "./SessionTimer";
import PrehabLogCard from "./PrehabLogCard";
import PrehabSection from "./PrehabSection";
import PhysioView from "./PhysioView";
import SessionReceipt from "./SessionReceipt";
import Toast from "./Toast";

const TIMER_KEY = "gym-prehab-v2-timer";
const MAIN = PREHAB_SECTIONS.filter((s) => s.group === "main");
const OTHER = PREHAB_SECTIONS.filter((s) => s.group === "other");
const MAIN_IDS = new Set(MAIN.flatMap((s) => s.exercises.map((e) => e.id)));

const CHIP: Record<"saved" | "sending" | "failed", string> = {
  saved: "bg-green-900/40 text-green-400",
  sending: "bg-gray-800/60 text-gray-300",
  failed: "bg-amber-900/40 text-amber-300",
};

const fmtDate = (iso: string) =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export default function PrehabTab() {
  const { levels, setLevel } = usePrehabLevels();
  const [toast, setToast] = useState<string | null>(null);
  const onNewDay = useCallback(() => setToast("New day started"), []);
  const log = usePrehabLog(levels, onNewDay);
  const timer = useSessionTimer(TIMER_KEY);
  const [mainOpen, setMainOpen] = useState(true);
  const [otherOpen, setOtherOpen] = useState(false);
  const [open, setOpen] = useState<Partial<Record<SectionId, boolean>>>({});
  const [showAdham, setShowAdham] = useState(false);
  const [retriedAt, setRetriedAt] = useState<number | null>(null);
  const [justFinished, setJustFinished] = useState(false);
  const dismissToast = useCallback(() => setToast(null), []);

  const { day } = log;
  const today = day.date;
  const main = mainProgress(day, levels, log.last, log.legacyLoads);
  const pct = main.total > 0 ? Math.round((main.done / main.total) * 100) : 0;

  // A session = a day with an Adham set ticked. Today comes from the phone too: the fetched rows date from page load.
  const rehabToday = Object.entries(day.exercises).some(([id, e]) => MAIN_IDS.has(id) && Object.values(e.sets).some((s) => s.done));
  const countedToday = isRehabSessionDay(today, log.setRows, log.legacy.find((l) => l.date === today));
  const week = sessionsThisWeek(today, log.setRows, log.legacy) + (rehabToday && !countedToday ? 1 : 0);

  // Recent log: today from the phone (once he's done something in it), earlier days from the sheet.
  const todayActive = dayActive(day);
  const recent = [
    ...(todayActive ? [{ date: today, rehab: main, notes: day.notes.trim() }] : []),
    ...log.legacy
      .filter((l) => !(todayActive && l.date === today))
      .map((l) => ({ date: l.date, rehab: l.detail?.shoulderrehab ?? { done: 0, total: main.total }, notes: (l.notes ?? "").trim() })),
  ].slice(0, 20);

  const onRest = () => timer.startRest();

  // Saving is automatic. Finish only marks the session done (the receipt replaces the button), sends
  // anything waiting now and stops the clock; the receipt then says what reached the sheet.
  const finished = day.finishedAt !== undefined;
  const online = useOnline();
  const now = useNow(log.status !== "saved");
  const finish = () => {
    if (!log.finish(timer.seconds)) return; // a new day started: the fresh day shows instead
    timer.resetStopwatch();
    setJustFinished(true);
  };
  const retry = () => {
    setRetriedAt(Date.now());
    log.flush();
  };
  // A "Still not sent at" time belongs to the failure it was tried against.
  useEffect(() => {
    if (log.status === "saved") setRetriedAt(null);
  }, [log.status]);
  const chip = chipView({ finished, status: log.status, failures: log.failures, savedAt: log.savedAt, unsentBefore: log.unsentBefore });

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-lg font-bold text-white">Daily Prehab</h2>
        <span className="text-xs text-gray-500">{fmtDate(today)}</span>
      </div>

      {/* The clock floats at the top with the save pill under it */}
      <SessionTimer timer={timer} status={log.status} showStatus={pillVisible(log.status, log.pendingSince, now, finished)} />
      {/* Room for the floating clock, so it doesn't cover the rows below before you scroll */}
      <div aria-hidden="true" style={{ height: "calc(6.5rem + env(safe-area-inset-top))" }} />

      {/* Subscap Rehab today (tap to fold away or open), this week */}
      <button
        onClick={() => setMainOpen((o) => !o)}
        aria-expanded={mainOpen}
        aria-controls="subscap-rehab-cards"
        className="w-full flex items-center gap-2 py-2 touch-target text-left"
      >
        <span className="flex items-center gap-2 shrink-0 text-[15px] font-bold text-gray-200">
          <span aria-hidden="true">🩺</span>
          Subscap Rehab
        </span>
        <div
          className="flex-1 h-2.5 bg-gray-800 rounded-full overflow-hidden"
          role="progressbar"
          aria-label="Subscap Rehab today"
          aria-valuenow={main.done}
          aria-valuemin={0}
          aria-valuemax={main.total}
        >
          <div className="h-full rounded-full bg-gradient-to-r from-green-600 to-emerald-500 transition-all duration-500" style={{ width: `${pct}%` }} />
        </div>
        <span className={`text-xs tabular-nums ${pct >= 100 ? "text-green-400" : "text-gray-300"}`}>
          {main.done}/{main.total}
        </span>
        <span className={`text-gray-500 text-sm transition-transform duration-200 ${mainOpen ? "rotate-90" : ""}`} aria-hidden="true">&#9656;</span>
      </button>
      <div className="flex items-center gap-2 mt-1 mb-4 text-xs">
        <span className="px-2 py-1 rounded-lg bg-gray-800/60 text-gray-300">
          this week <span className="tabular-nums">{week}/3</span>
        </span>
        {chip && <span className={`px-2 py-1 rounded-lg tabular-nums ${CHIP[chip.tone]}`}>{chip.text}</span>}
      </div>

      {log.loading && <p className="-mt-2 mb-3 text-xs text-gray-500">Loading last session…</p>}
      {log.loadFailed && <p className="-mt-2 mb-3 text-xs text-amber-300">Couldn't load your history. Check your connection.</p>}

      {/* Adham's block */}
      {mainOpen && (
        <div id="subscap-rehab-cards">
          {MAIN.flatMap((s) => s.exercises).map((def) => (
            <PrehabLogCard key={def.id} def={def} log={log} levels={levels} onLevelChange={setLevel} onRest={onRest} />
          ))}
        </div>
      )}

      {/* Other prehab, folded away */}
      <div className="mt-4 mb-3">
        <button
          onClick={() => setOtherOpen((o) => !o)}
          aria-expanded={otherOpen}
          className="w-full flex items-center justify-between gap-2 px-1 py-2 touch-target"
        >
          <span className="min-w-0 text-left">
            <span className="block text-[15px] font-bold text-gray-200">Other prehab</span>
            <span className="block text-xs text-gray-500 truncate">{OTHER.map((s) => s.label).join(", ")}</span>
          </span>
          <span className={`text-gray-500 text-sm transition-transform duration-200 ${otherOpen ? "rotate-90" : ""}`} aria-hidden="true">&#9656;</span>
        </button>
        {otherOpen && (
          <div className="mt-1 pl-1">
            {OTHER.map((section) => (
              <PrehabSection
                key={section.id}
                section={section}
                progress={sectionDone(section.id, day, levels, log.last, log.legacyLoads)}
                open={!!open[section.id]}
                onToggle={() => setOpen((o) => ({ ...o, [section.id]: !o[section.id] }))}
                log={log}
                levels={levels}
                onLevelChange={setLevel}
                onRest={onRest}
              />
            ))}
          </div>
        )}
      </div>

      {/* Notes (saved as you type) */}
      <div className="mt-4">
        <label htmlFor="prehab-notes" className="block text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Notes</label>
        <textarea
          id="prehab-notes"
          value={day.notes}
          onChange={(e) => log.setNotes(e.target.value)}
          placeholder="Niggles, rotation-check angles, how it felt… (saved as you type)"
          rows={2}
          className="w-full rounded-xl bg-gray-900 ring-1 ring-gray-800/60 px-3 py-2 text-sm text-gray-200 placeholder-gray-600 resize-y focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        />
      </div>

      {/* Finish: becomes the receipt, which stays all day. Nothing to finish until something is logged. */}
      {finished ? (
        <SessionReceipt
          focusOnMount={justFinished}
          onRetry={retry}
          view={receiptView({
            status: log.status, failures: log.failures, online, pendingSince: log.pendingSince, now,
            savedAt: log.savedAt, retriedAt, inFlight: log.inFlight,
            done: main.done, total: main.total, sets: setsTicked(day), seconds: day.finishedSeconds ?? 0,
          })}
        />
      ) : (
        <button
          onClick={finish}
          disabled={!todayActive}
          className="w-full mt-4 py-4 rounded-2xl font-bold text-lg touch-target transition-all duration-200 active:scale-[0.98] bg-gradient-to-r from-green-600 to-emerald-600 text-white shadow-lg shadow-green-700/25 hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 disabled:hover:brightness-100"
        >
          Finish session
        </button>
      )}
      <button
        onClick={() => setShowAdham(true)}
        className="w-full mt-3 py-3 rounded-2xl font-semibold text-base touch-target transition-all duration-200 active:scale-[0.98] bg-gray-800 text-gray-100 ring-1 ring-gray-600 hover:brightness-110"
      >
        Show Adham
      </button>
      {showAdham && <PhysioView status={log.status} onClose={() => setShowAdham(false)} />}

      {/* Recent log */}
      {recent.length > 0 && (
        <div className="mt-8">
          <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3">Recent log</h3>
          <div className="space-y-2">
            {recent.map((entry) => (
              <div key={entry.date} className="px-4 py-2.5 bg-gray-800/40 rounded-xl">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-300">{fmtDate(entry.date)}</span>
                  <span className={`text-sm font-medium tabular-nums ${entry.rehab.total > 0 && entry.rehab.done === entry.rehab.total ? "text-green-400" : "text-gray-400"}`}>
                    Rehab {entry.rehab.done}/{entry.rehab.total}
                  </span>
                </div>
                {entry.notes && <p className="mt-1 text-xs text-gray-400 whitespace-pre-wrap">📝 {entry.notes}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {toast && <Toast key={toast} message={toast} type="info" onDismiss={dismissToast} />}

      {/* Spacer so the floating clock doesn't cover the last content */}
      <div aria-hidden="true" className="h-20" />
    </div>
  );
}
