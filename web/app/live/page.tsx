import type { Metadata } from "next";
import { LivePlanner } from "./workspace";
import "./live.css";

export const metadata: Metadata = {
  title: "実図面の厨房設計 | Bakerization",
  robots: { index: false, follow: false },
};

export default function LivePage() {
  return <LivePlanner />;
}
