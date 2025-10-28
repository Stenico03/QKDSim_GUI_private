import * as React from "react";
import { cn } from "./utils";

type SliderProps = {
  value?: number[];
  defaultValue?: number[];
  min?: number;
  max?: number;
  step?: number;
  onValueChange?: (v: number[]) => void;
  className?: string;
};

export function Slider({ value, defaultValue, min = 0, max = 100, step = 1, onValueChange, className }: SliderProps) {
  const [inner, setInner] = React.useState<number>(value?.[0] ?? defaultValue?.[0] ?? min);
  React.useEffect(() => { if (typeof value?.[0] === "number") setInner(value![0]); }, [value?.[0]]);
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={inner}
      onChange={(e) => { const v = Number(e.target.value); setInner(v); onValueChange?.([v]); }}
      className={cn("w-full cursor-pointer", className)}
    />
  );
}
