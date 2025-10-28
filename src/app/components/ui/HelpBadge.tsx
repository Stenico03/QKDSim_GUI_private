"use client";

import React from "react";

export function HelpBadge({
  tip,
  placement = "top-right",
  variant = "inline",
}: {
  tip: string;
  placement?: "top-left" | "top-right";
  variant?: "inline" | "overlay";
}) {
  if (variant === "overlay") {
    const positionClass = placement === "top-left" ? "-top-1 -left-1" : "-top-1 -right-1";
    return (
      <span
        title={tip}
        aria-label={tip}
        className={`pointer-events-auto absolute ${positionClass} z-10 inline-flex h-5 w-5 items-center justify-center rounded-full border border-emerald-200 bg-white text-[11px] font-semibold text-emerald-600 opacity-90 shadow-sm shadow-emerald-100 transition-all hover:opacity-100`}
      >
        ?
      </span>
    );
  }
  // inline variant – sits next to labels/controls without absolute positioning
  return (
    <span
      title={tip}
      aria-label={tip}
      className={`ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full border border-emerald-200 bg-white/90 text-[11px] font-semibold text-emerald-600 opacity-80 shadow-sm shadow-emerald-100 transition-all hover:opacity-100`}
    >
      ?
    </span>
  );
}

export function ActionWrap({
  tip,
  children,
  className = "",
  badgePlacement = "top-right",
}: {
  tip: string;
  children: React.ReactNode;
  className?: string;
  badgePlacement?: "top-left" | "top-right";
}) {
  return (
    <div className={`group relative flex h-full w-full items-center justify-center ${className}`}>
      {children}
      <HelpBadge tip={tip} placement={badgePlacement} variant="overlay" />
    </div>
  );
}

export function HoverHelp({
  tip,
  children,
  placement = "top",
  align = "center",
  className = "",
}: {
  tip: string;
  children: React.ReactElement;
  placement?: "top" | "bottom";
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const tooltipOffset = placement === "top" ? "bottom-full mb-2" : "top-full mt-2";
  const tooltipAlign =
    align === "start"
      ? "left-0"
      : align === "end"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  const element = React.cloneElement(children, {
    "aria-label": (children.props as { [key: string]: unknown })["aria-label"] ?? tip,
  });

  return (
    <span className={`group relative inline-flex items-center ${className}`}>
      {element}
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-50 max-w-xs rounded-md bg-slate-900/95 px-2.5 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity duration-150 ease-out group-hover:opacity-100 group-focus-within:opacity-100 ${tooltipOffset} ${tooltipAlign}`}
      >
        {tip}
      </span>
    </span>
  );
}
