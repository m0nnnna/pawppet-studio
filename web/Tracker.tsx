import { useEffect, useState } from "react";
import { describe, useTracking } from "./tracking.ts";
import { worksHidden } from "./webcam.ts";

/** Only the webcam, for streaming with the studio page closed. */
export function Tracker() {
  const tracking = useTracking(), { text, tone, body } = describe(tracking), { camera, status } = tracking;
  const phone = status?.source === "iphone";
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const change = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  useEffect(() => { document.title = hidden && !worksHidden && camera.state === "on" ? "⚠ Keep this window visible" : "Webcam tracker"; }, [hidden, camera.state]);
  return (
    <main className="tracker">
      <h1>Webcam tracker</h1>
      <p className={`status ${tone}`} role="status">{text}</p>
      {body && <p className={`status ${body.tone}`} role="status">{body.text}</p>}
      <video ref={camera.video} className={camera.state === "on" ? "preview" : "preview empty"} muted playsInline />
      {camera.state === "off"
        ? <button className="primary" disabled={!tracking.connected} onClick={() => (phone ? tracking.useBody() : tracking.use("webcam"))}>{phone ? "Follow my body with the webcam" : "Start webcam"}</button>
        : <button onClick={tracking.stop}>Stop</button>}
      {!phone && <label className="check"><input type="checkbox" checked={tracking.follow} disabled={!tracking.connected} onChange={(e) => tracking.setFollow(e.target.checked)} />Follow my body too</label>}
      {tracking.follow && <label className="check nested"><input type="checkbox" checked={tracking.arms} onChange={(e) => tracking.setArms(e.target.checked)} />Arms and hands too, for a character that has them</label>}
      <button disabled={status?.state !== "live" && status?.body !== "live"} onClick={() => tracking.send({ type: "neutral" })}>Set neutral</button>
      <p className="hint">{worksHidden ? "Keep this page open while you stream. Other windows may cover it." : "Keep this window visible while you stream. This browser stops the webcam in hidden tabs. Chrome and Chromium do not."}</p>
    </main>
  );
}
