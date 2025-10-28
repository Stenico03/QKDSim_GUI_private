import * as React from "react";

type Props = {
  checked?: boolean;
  onCheckedChange?: (c: boolean) => void;
  id?: string;
};

export function Switch({ checked, onCheckedChange, id }: Props) {
  return (
    <label htmlFor={id} className="relative inline-flex cursor-pointer select-none items-center">
      <input
        id={id}
        type="checkbox"
        className="peer sr-only"
        checked={!!checked}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
      <div className="h-5 w-9 rounded-full bg-zinc-300 peer-checked:bg-zinc-900 transition-colors" />
      <div className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-4" />
    </label>
  );
}
