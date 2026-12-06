import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TimerWidget } from "./components/TimerWidget";
import { DesktopWidget } from "./components/DesktopWidget";
import { installTauriBridge } from "./lib/tauriBridge";
import "./styles.css";

installTauriBridge();

const viewParam = new URLSearchParams(window.location.search).get("view");
const isTimerWindow = viewParam === "timer";
const isWidgetWindow = viewParam === "widget";

if (isTimerWindow) {
  document.documentElement.classList.add("is-desktop-surface", "is-timer-window");
} else if (isWidgetWindow) {
  document.documentElement.classList.add("is-desktop-surface", "is-widget-window");
} else if (window.luminaDesktop?.isDesktop) {
  document.documentElement.classList.add("is-desktop-surface", "is-main-window");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isTimerWindow ? (
      <TimerWidget />
    ) : isWidgetWindow ? (
      <DesktopWidget />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
