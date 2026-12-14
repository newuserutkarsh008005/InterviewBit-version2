import { HealthDashboard } from "../features/health/HealthDashboard.tsx";
import { APP_NAME } from "../lib/app-name.ts";

export function App() {
  return (
    <main className="mx-auto max-w-xl space-y-6 px-4 py-12">
      <header>
        <p className="text-sm text-gray-500">{APP_NAME}</p>
        <h1 className="text-2xl font-semibold">System status</h1>
      </header>
      <HealthDashboard />
    </main>
  );
}
