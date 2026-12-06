import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DesktopWidget } from "./components/DesktopWidget";
import { installTauriBridge } from "./lib/tauriBridge";
import "./styles.css";

installTauriBridge();

const isWidget =
  new URLSearchParams(window.location.search).get("widget") === "1";
if (isWidget) document.documentElement.classList.add("is-widget-window");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isWidget ? <DesktopWidget /> : <App />}
  </React.StrictMode>,
);
