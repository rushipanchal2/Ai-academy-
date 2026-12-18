import * as React from "react";
import { cn } from "@/lib/utils";

const Card = ({ className, ...p }: React.ComponentProps<"div">) => (
  <div data-slot="card" className={cn("rounded-xl border border-border bg-card text-card-foreground shadow-xs", className)} {...p} />
);
const CardHeader = ({ className, ...p }: React.ComponentProps<"div">) => (
  <div data-slot="card-header" className={cn("flex flex-col gap-1.5 p-6", className)} {...p} />
);
const CardTitle = ({ className, ...p }: React.ComponentProps<"h3">) => (
  <h3 data-slot="card-title" className={cn("font-semibold leading-none tracking-tight", className)} {...p} />
);
const CardDescription = ({ className, ...p }: React.ComponentProps<"p">) => (
  <p data-slot="card-description" className={cn("text-sm text-muted-foreground", className)} {...p} />
);
const CardContent = ({ className, ...p }: React.ComponentProps<"div">) => (
  <div data-slot="card-content" className={cn("p-6 pt-0", className)} {...p} />
);
const CardFooter = ({ className, ...p }: React.ComponentProps<"div">) => (
  <div data-slot="card-footer" className={cn("flex items-center p-6 pt-0", className)} {...p} />
);

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };
