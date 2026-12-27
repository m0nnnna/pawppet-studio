/** What has to happen once so that Linux lets whoever sits at this computer read one kind of device, also after one was unplugged, which makes it a new device. */
export type Permission = { rule: string; /** To run as the administrator. */ steps: string; /** The same for a terminal, when the password window does not work. */ command: string };

/** The number in `file` matters: after Linux has found out what kind of device it is, and before it gives access. */
function permission(kind: "KEYBOARD" | "MOUSE", file: string): Permission {
  const rule = `SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_${kind}}=="1", TAG+="uaccess"`, path = `/etc/udev/rules.d/${file}`;
  const steps = `echo '${rule}' > ${path} && chmod 644 ${path} && udevadm control --reload && udevadm trigger --action=change --subsystem-match=input --settle`;
  return { rule, steps, command: `sudo sh -c "${steps.replace(/["$`\\]/g, "\\$&")}"` };
}
export const KEYBOARD = permission("KEYBOARD", "70-typing-along.rules");
export const MOUSE = permission("MOUSE", "70-mouse-along.rules");
