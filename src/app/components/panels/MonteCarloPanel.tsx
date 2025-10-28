"use client";

import React from "react";
import { ActionWrap } from "../ui/HelpBadge";
import NumericInput from "../ui/NumericInput";
import { Button } from "../ui/button";
import { SimulationResults } from "../../lib/graphTypes";
import { ResponsiveContainer, LineChart, CartesianGrid, XAxis, YAxis, Tooltip, Line } from "recharts";

export type MonteCarloPanelProps = {
  trials: number;
  maxK: number;
  results: SimulationResults;
  onTrialsChange: (value: number) => void;
  onMaxKChange: (value: number) => void;
  onRun: () => void;
};

export function MonteCarloPanel({ trials, maxK, results, onTrialsChange, onMaxKChange, onRun }: MonteCarloPanelProps) {
  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => event.target.select();
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 items-center">
        <span className="col-span-2 text-sm font-medium">Trials</span>
        <ActionWrap tip="Number of trials per K (higher = smoother curve)." badgePlacement="top-right">
          <NumericInput
            integer
            min={10}
            value={trials}
            onChange={(v) => onTrialsChange(Math.max(10, v))}
            onFocus={handleFocus}
          />
        </ActionWrap>

        <span className="col-span-2 text-sm font-medium">Max failed edges (K)</span>
        <ActionWrap tip="Maximum number of randomly removed edges in the simulation." badgePlacement="top-right">
          <NumericInput
            integer
            min={0}
            max={10}
            value={maxK}
            onChange={(v) => onMaxKChange(Math.max(0, v))}
            onFocus={handleFocus}
          />
        </ActionWrap>
      </div>

      <Button
        onClick={onRun}
        className="h-12 w-full rounded-3xl bg-gradient-to-r from-emerald-500 to-emerald-600 text-base font-semibold shadow-[0_10px_25px_rgba(16,185,129,0.25)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_35px_rgba(16,185,129,0.35)]"
      >
        Run simulation
      </Button>

      {results.length > 0 && (
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={results} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis
                dataKey="k"
                label={{ value: "# failed edges", position: "insideBottomRight", offset: -2 }}
              />
              <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
              <Tooltip formatter={(v: number) => `${(v as number).toFixed(1)}%`} />
              <Line type="monotone" dataKey="success" dot={false} stroke="#10b981" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
