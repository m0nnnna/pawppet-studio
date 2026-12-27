/** He sleeps while his person is away. */
export function Break({ name, asleep, disabled, set }: { name: string; asleep: boolean; disabled: boolean; set(on: boolean): void }) {
  return <section>
    <h2>Be right back</h2>
    <button aria-pressed={asleep} disabled={disabled} onClick={() => set(!asleep)}>{asleep ? "Wake up" : "Fall asleep"}</button>
    <p className="hint">{asleep ? `${name} sleeps, in OBS too. With tracking on, your face wakes ${name} two seconds after you are back.` : `${name} dozes off until you are back.`}</p>
  </section>;
}
