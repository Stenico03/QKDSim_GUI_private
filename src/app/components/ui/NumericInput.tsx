import React, { useEffect, useRef, useState } from "react";
import { Input } from "./input";

type Props = {
  value: number;
  onChange: (v: number) => void;
  integer?: boolean;
  min?: number;
  max?: number;
  step?: string;
  className?: string;
  onFocus?: (e: React.FocusEvent<HTMLInputElement>) => void;
};

export function NumericInput({ value, onChange, integer = false, min, max, step, className, onFocus }: Props) {
  const [text, setText] = useState<string>(() => String(value ?? ""));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(String(value ?? ""));
  }, [value]);

  const commit = (raw: string) => {
    let parsed = integer ? parseInt(raw || "", 10) : parseFloat(raw || "");
    if (!Number.isFinite(parsed)) parsed = min ?? 0;
    if (min !== undefined) parsed = Math.max(min, parsed);
    if (max !== undefined) parsed = Math.min(max, parsed);
    onChange(parsed);
  };

  return (
    <Input
      type="text"
      inputMode="decimal"
      value={text}
      onFocus={(e) => {
        focused.current = true;
        onFocus?.(e);
      }}
      onBlur={(e) => {
        focused.current = false;
        commit(e.target.value);
      }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit((e.target as HTMLInputElement).value);
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={className}
      step={step}
    />
  );
}

export default NumericInput;
