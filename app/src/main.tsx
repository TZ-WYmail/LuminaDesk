import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installTauriBridge } from "./lib/tauriBridge";
import "./styles.css";

installTauriBridge();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
