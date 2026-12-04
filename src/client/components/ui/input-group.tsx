import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** 入力欄と、その左右の部品(ボタン・文字)を1つの枠にまとめる */
export function InputGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        "group/input-group relative flex h-11 w-full min-w-0 items-center rounded-lg border border-input bg-card transition-colors has-[[data-slot=input-group-control]:focus-visible]:ring-2 has-[[data-slot=input-group-control]:focus-visible]:ring-ring data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

const addonVariants = cva("flex cursor-text select-none items-center justify-center gap-1 px-2 text-sm text-muted-foreground", {
  variants: { align: { "inline-start": "order-first pl-2", "inline-end": "order-last pr-2" } },
  defaultVariants: { align: "inline-start" },
});

export function InputGroupAddon({ className, align = "inline-start", ...props }: React.ComponentProps<"div"> & VariantProps<typeof addonVariants>) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(addonVariants({ align }), className)}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        e.currentTarget.parentElement?.querySelector("input")?.focus();
      }}
      {...props}
    />
  );
}

export function InputGroupButton({ className, variant = "ghost", size = "xs", type = "button", ...props }: Omit<React.ComponentProps<typeof Button>, "size"> & { size?: "xs" | "icon-xs" | "icon-sm" | "sm" }) {
  return <Button type={type} variant={variant} size={size} className={cn("shadow-none", className)} {...props} />;
}

export function InputGroupInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      data-slot="input-group-control"
      className={cn("h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-2 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed", className)}
      {...props}
    />
  );
}
