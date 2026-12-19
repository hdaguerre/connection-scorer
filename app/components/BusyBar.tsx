"use client";

import { useEffect, useState } from "react";

/**
 * Indeterminate progress bar + elapsed seconds for slow n8n calls.
 * The ticking counter is what tells the user it's still working, not hung.
 */
export default function BusyBar({ label, expectSec }: { label: string; expectSec: number }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const slow = elapsed > expectSec * 2;

  return (
    <div className="glass-card rounded-2xl p-4 shadow-sm" role="status" aria-live="polite">
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
        <div className="progress-bar-active h-full w-full rounded-full" />
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-xs">
        <p className={slow ? "text-amber-600" : "text-slate-500"}>
          {slow ? `${label} Taking longer than usual; still waiting on n8n.` : label}
        </p>
        <span className="shrink-0 tabular-nums text-slate-400">{elapsed}s</span>
      </div>
    </div>
  );
}
