import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import "./styles/cursors.css";
import App from "./App";
import { PreloadGate } from "./preload/PreloadScreen";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PreloadGate>
      <App />
    </PreloadGate>
  </StrictMode>
);
