import * as React from "react";
import { cn } from "./utils";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "secondary" | "outline" | "ghost";
  size?: "default" | "sm";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", ...props }, ref) => {
    const variants = {
      default: "bg-zinc-900 text-white hover:bg-zinc-800",
      secondary: "bg-zinc-100 hover:bg-zinc-200 text-zinc-900",
      outline: "border border-zinc-300 hover:bg-zinc-50",
      ghost: "hover:bg-zinc-100",
    } as const;
    const sizes = {
      default: "h-9 px-3 rounded-2xl",
      sm: "h-8 px-2 rounded-xl text-sm",
    } as const;
    return (
      <button
        ref={ref}
        className={cn("inline-flex items-center justify-center whitespace-nowrap transition-colors", variants[variant], sizes[size], className)}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
