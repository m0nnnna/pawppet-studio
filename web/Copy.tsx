import { useState } from "react";

export function Copy({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="row"><input readOnly aria-label={label} value={text} onFocus={(e) => e.target.select()} />
    <button onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {})}>{copied ? "Copied" : "Copy"}</button></div>;
}
