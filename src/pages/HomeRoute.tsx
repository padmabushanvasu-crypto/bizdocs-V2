import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { SafePanel } from "@/components/SafePanel";
import Dashboard from "@/pages/Dashboard";
import WorkQueue from "@/pages/WorkQueue";

// Home keeps its address. The dashboard stays the default; a browser with the
// new layout on (?newux=on) gets the work queue instead, and ?newux=off returns
// the dashboard at once. If the work queue ever fails to draw, the dashboard is
// shown in its place. The dashboard is always reachable at /dashboard.
export default function HomeRoute() {
  const newUx = useFeatureFlag("newux");
  if (!newUx) return <Dashboard />;
  return (
    <SafePanel name="work queue" fallback={<Dashboard />}>
      <WorkQueue />
    </SafePanel>
  );
}
