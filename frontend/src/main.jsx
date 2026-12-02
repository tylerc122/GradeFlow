import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/libre-franklin";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/ui.css";
import App from "./App";

async function start() {
  if (import.meta.env.DEV && import.meta.env.VITE_MOCK === "1") {
    const { installMockApi } = await import("./lib/mock");
    installMockApi();
  }
  createRoot(document.getElementById("root")).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
start();
