import { redirect } from "next/navigation";

// The demand surge is the first view of Order.
export default function Surge() {
  redirect("/app/order");
}
