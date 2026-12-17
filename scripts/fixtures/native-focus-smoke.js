(async () => {
  if (new URLSearchParams(location.search).get("view") !== "timer") return;
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const config = {durationMin:25, breakMin:5, scene:"writing", countUp:true, timelapse:false, posture:false};
  const ensure = (pred, text) => { if (!pred) throw Error(text); };
  let step = 1;
  try {
    for (let i=0; i<100 && !document.querySelector(".tw-start-btn"); i++) await wait(50);
    ensure(document.querySelector(".tw-start-btn"), "timer window did not mount");
    step=2;
    ensure((await invoke("get_app_info")).mode === "staging", "unexpected app ID");
    ensure((await invoke("get_desktop_state")).mode === "idle", "timer not idle");
    const recovery = await invoke("get_recovery");
    ensure(recovery?.sessionId === "isolated-restore-fixture", "recovery not visible");
    const restored = await invoke("save_recovery", {startedAt:recovery.startedAt});
    ensure(restored.session.id === recovery.sessionId, "wrong restore id");
    ensure(await invoke("get_recovery") === null, "recovery not cleared");
    ensure(await invoke("save_recovery",{startedAt:recovery.startedAt}) === null, "duplicate restore was saved");
    step=3;
    const started = await invoke("start_focus",{config,hideMainWindow:false});
    ensure(started.mode === "focusing" && !started.postureEnabled && !started.timelapseEnabled, "unsafe capture or wrong focus state");
    ensure((await invoke("toggle_pause")).paused, "pause not applied");
    ensure(!(await invoke("toggle_pause")).paused, "resume not applied");
    const finished = await invoke("finish_focus");
    ensure(finished?.session?.id && finished.session.id !== recovery.sessionId, "focus not committed");
    ensure(await invoke("finish_focus") === null, "duplicate finish");
    step=4;
    const rows = await invoke("list_sessions");
    ensure(rows.length === 2 && rows.some(row => row.id === finished.session.id), "wrong SQLite row count");
    await invoke("set_focus_config",{config:{...config,durationMin:42}});
  } catch (error) {
    console.error("Native smoke step " + step, error);
    await invoke("set_focus_config",{config:{...config,durationMin:50+step}}).catch(() => {});
  } finally {
    await invoke("quit_app").catch(() => {});
  }
})();
