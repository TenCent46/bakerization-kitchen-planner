import { Planner } from "./planner";
import sample from "../lib/demo-data.json";
import type { DemoData } from "../lib/demo";

export default function Home() {
  return <Planner data={sample as unknown as DemoData} />;
}
