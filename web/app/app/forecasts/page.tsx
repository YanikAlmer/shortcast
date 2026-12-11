import { redirect } from "next/navigation";

// The three forecasts are now the three views of Order; old links land on the first.
export default function Forecasts() {
  redirect("/app/order");
}
