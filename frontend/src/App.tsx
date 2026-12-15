import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Desktop } from "./os/desktop/Desktop";

// Component reference for the OS design system; stripped from production builds.
const DesignPreview = import.meta.env.DEV ? lazy(() => import("./ui/preview/DesignPreview")) : null;

/* Page routes live in os/desktop/AppContent: each window renders them at its own path. */
export default function App() {
  return (
    <Routes>
      {DesignPreview && <Route path="/design" element={<Suspense fallback={null}><DesignPreview /></Suspense>} />}
      <Route path="*" element={<Desktop />} />
    </Routes>
  );
}
