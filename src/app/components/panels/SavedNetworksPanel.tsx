"use client";

import React from "react";

export type SavedSnapshot = {
  id: string; // storage key
  name: string;
  date: number; // timestamp
  nodesCount: number;
  edgesCount: number;
  demandsCount: number;
  favorite: boolean;
};

export function SavedNetworksPanel({
  items,
  onResume,
  onDelete,
  onToggleFavorite,
}: {
  items: SavedSnapshot[];
  onResume: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleFavorite: (id: string, value: boolean) => void;
}) {
  if (items.length === 0) {
    return <div className="text-sm text-slate-500">No saved networks yet.</div>;
  }
  return (
    <div className="space-y-2">
      {items.map((it) => (
        <div key={it.id} className="flex items-center justify-between rounded-xl border p-3">
          <div className="min-w-0">
            <div className="truncate font-medium">{it.name}</div>
            <div className="text-xs text-slate-500">{new Date(it.date).toLocaleString()} · {it.nodesCount} nodes · {it.edgesCount} edges · {it.demandsCount} demands</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              className={`rounded-full px-2 py-1 text-lg ${it.favorite ? "text-amber-500" : "text-slate-400"}`}
              onClick={() => onToggleFavorite(it.id, !it.favorite)}
              type="button"
              aria-label={it.favorite ? "Remove from favourites" : "Add to favourites"}
            >
              {it.favorite ? "★" : "☆"}
            </button>
            <button
              className="rounded-full border border-emerald-300 px-3 py-1 text-sm text-emerald-700 hover:bg-emerald-50"
              onClick={() => onResume(it.id)}
            >
              Resume
            </button>
            <button
              className="rounded-full border border-rose-300 px-3 py-1 text-sm text-rose-700 hover:bg-rose-50"
              onClick={() => onDelete(it.id)}
            >
              Delete
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
