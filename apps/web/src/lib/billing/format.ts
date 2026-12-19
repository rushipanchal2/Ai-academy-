export const ORDER_STATUS_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  paid: "default", created: "outline", failed: "destructive", cancelled: "secondary",
};
export const ORDER_STATUS_LABEL: Record<string, string> = { paid: "Paid", created: "Pending", failed: "Failed", cancelled: "Cancelled" };
