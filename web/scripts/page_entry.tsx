import { createRoot } from "react-dom/client";
import { Planner } from "../app/planner";
import sample from "../lib/demo-data.json";
import type { DemoData } from "../lib/demo";

const root = document.getElementById("bakerization-kitchen-demo");
if (!root) throw new Error("Kitchen demo mount is missing");

createRoot(root).render(<Planner data={sample as unknown as DemoData} />);
