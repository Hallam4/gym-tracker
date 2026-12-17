import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, PREHAB_HISTORY_LIMIT } from "../api/gym";
import { localDateStr } from "../lib/prehabLog";
import { PROGRAMME_START, SummaryLine, buildPhysioSummary, rangeFor } from "../lib/physioSummary";
import type { status as queueStatus } from "../lib/syncQueue";

type Preset = "2w" | "4w" | "since-programme" | "custom";

const PRESETS: { id: Preset; label: string }[] = [
  { id: "2w", label: "2 weeks" },
  { id: "4w", label: "4 weeks" },
  { id: "since-programme", label: "since 12 Aug" },
];

const fmtDate = (iso: string) =>
  new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function LineText({ line }: { line: SummaryLine }) {
  if (line.legacy) {
    const w = line.sides[0]?.weightText ?? "";
    return <span>{w ? `${w} ` : ""}<span className="text-gray-300">reps not recorded</span></span>;
  }
  const parts = line.sides.map((s) => {
    const body = [s.weightText, s.amounts.join(" ")].filter((x) => x !== "").join(" ");
    return s.side ? `${s.side} ${body}` : body;
  });
  return <span>{parts.join(" · ")}</span>;
}

function Block({ name, lines, index }: { name: string; lines: SummaryLine[]; index?: number }) {
  return (
    <div className="mt-5">
      <h3 className="text-lg font-bold text-white">{index != null ? `${index}. ` : ""}{name}</h3>
      {lines.length === 0 ? (
        <p className="text-base text-gray-300 mt-1">Nothing logged</p>
      ) : (
        <ul className="mt-1 space-y-1.5">
          {lines.map((l) => (
            <li key={l.date} className="text-base text-gray-100 flex flex-wrap gap-x-3">
              <span className="font-semibold tabular-nums w-16 shrink-0">{fmtDate(l.date)}</span>
              <LineText line={l} />
              {l.effort && <span className="text-amber-300">{l.effort}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** `status` = the Prehab save pill's state: until "saved", the sheet (and so this screen) can be behind the phone. */
export default function PhysioView({ status, onClose }: { status: ReturnType<typeof queueStatus>; onClose: () => void }) {
  const today = localDateStr();
  const queryClient = useQueryClient();
  const [preset, setPreset] = useState<Preset>("4w");
  const [custom, setCustom] = useState("");
  const { from, to } = rangeFor(preset, today, custom || undefined);

  const sets = useQuery({
    queryKey: ["prehab-sets-range", from, to],
    queryFn: () => api.getPrehabSets(from, to),
    refetchOnMount: "always",
    staleTime: 0,
  });
  const history = useQuery({
    queryKey: ["prehab-history"],
    queryFn: () => api.getPrehabHistory(PREHAB_HISTORY_LIMIT),
    refetchOnMount: "always",
  });

  // Once the phone's last sets reach the sheet, fetch again so this screen shows them.
  const prevStatus = useRef(status);
  useEffect(() => {
    if (status === "saved" && prevStatus.current !== "saved") {
      void queryClient.invalidateQueries({ queryKey: ["prehab-sets-range"] });
      void queryClient.invalidateQueries({ queryKey: ["prehab-history"] });
    }
    prevStatus.current = status;
  }, [status, queryClient]);

  const summary = useMemo(
    () => (sets.data && history.data ? buildPhysioSummary(sets.data.sets, history.data.sessions, from, to) : null),
    [sets.data, history.data, from, to],
  );

  const failed = (sets.isError && !sets.data) || (history.isError && !history.data);

  return (
    <div className="fixed inset-0 z-[70] bg-gray-950 text-gray-100 overflow-y-auto" role="dialog" aria-label="For Adham">
      <div className="max-w-lg mx-auto px-4 pt-4 pb-16">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-2xl font-bold text-white">For Adham</h2>
          <button
            onClick={onClose}
            aria-label="Close For Adham"
            className="px-4 py-2 rounded-xl bg-gray-800 text-white text-base font-semibold touch-target ring-1 ring-gray-600"
          >
            Close
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => setPreset(p.id)}
              aria-pressed={preset === p.id}
              className={`px-3 py-2 rounded-xl text-base font-semibold ${preset === p.id ? "bg-blue-600 text-white" : "bg-gray-800 text-gray-200 ring-1 ring-gray-600"}`}
            >
              {p.label}
            </button>
          ))}
          <label className={`px-3 py-2 rounded-xl text-base font-semibold flex items-center gap-2 ${preset === "custom" ? "bg-blue-600 text-white" : "bg-gray-800 text-gray-200 ring-1 ring-gray-600"}`}>
            <span>from</span>
            <input
              type="date"
              value={custom}
              min={PROGRAMME_START}
              max={today}
              onChange={(e) => {
                setCustom(e.target.value);
                setPreset(e.target.value ? "custom" : "4w");
              }}
              className="bg-transparent text-base text-inherit"
            />
          </label>
        </div>
        <p className="mt-2 text-base text-gray-300">{fmtDate(from)} to {fmtDate(to)}</p>
        {status !== "saved" && (
          <p role="status" className="mt-3 px-3 py-2 rounded-xl bg-amber-900/40 text-base font-semibold text-amber-200 ring-1 ring-amber-700/60">
            Some sets on this phone aren't saved yet.
          </p>
        )}

        {failed ? (
          <p className="mt-6 text-lg text-red-300">Couldn't load the log. Check your connection.</p>
        ) : !summary ? (
          <p className="mt-6 text-lg text-gray-300">Loading the log...</p>
        ) : (
          <>
            <p className="mt-4 text-lg font-bold text-white">
              Subscap Rehab · {summary.sessions.length} {summary.sessions.length === 1 ? "session" : "sessions"} · {summary.perWeek} a week (prescribed 2-3 a week)
            </p>

            {summary.sessions.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {summary.sessions.map((s) => (
                  <li key={s.date} className="text-base text-gray-100 flex flex-wrap gap-x-3">
                    <span className="font-semibold tabular-nums w-16 shrink-0">{fmtDate(s.date)}</span>
                    <span>{s.completed} of 7 exercises completed</span>
                    {s.legacy && <span className="text-gray-300">reps not recorded</span>}
                  </li>
                ))}
              </ul>
            )}

            {summary.rehab.map((ex, i) => (
              <Block key={ex.id} name={ex.name} lines={ex.lines} index={i + 1} />
            ))}

            {summary.other.length > 0 && (
              <>
                <h3 className="mt-8 text-xl font-bold text-white border-t border-gray-700 pt-4">Other prehab</h3>
                {summary.other.map((ex) => (
                  <Block key={ex.id} name={ex.name} lines={ex.lines} />
                ))}
              </>
            )}

            <h3 className="mt-8 text-xl font-bold text-white border-t border-gray-700 pt-4">Notes</h3>
            {summary.notes.length === 0 ? (
              <p className="text-base text-gray-300 mt-1">No notes</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {summary.notes.map((n) => (
                  <li key={n.date} className="text-base text-gray-100 flex gap-x-3">
                    <span className="font-semibold tabular-nums w-16 shrink-0">{fmtDate(n.date)}</span>
                    <span>{n.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
