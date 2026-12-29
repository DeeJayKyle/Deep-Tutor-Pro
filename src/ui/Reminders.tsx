import { isNativeApp } from '../lib/exportFormats';
import { setPrefs, usePrefs } from '../lib/prefs';
import { allowReminders } from '../state/reminders';
import { Button, Field, Modal, Select, useUi } from './kit';

export function RemindersDialog({ onClose }: { onClose: () => void }) {
  const { remindBefore } = usePrefs();
  const { toast } = useUi();
  const choose = async (minutes: number) => {
    if (minutes) {
      const problem = await allowReminders().catch((err: Error) => err.message);
      if (problem) return toast(problem, 'bad');
    }
    setPrefs({ remindBefore: minutes });
    toast(minutes ? 'Reminders are on' : 'Reminders are off');
  };
  return (
    <Modal open onClose={onClose} title="Reminders" footer={<Button onClick={onClose}>Close</Button>}>
      <Field label="Remind me of each lesson">
        <Select value={remindBefore} onChange={(e) => void choose(Number(e.target.value))}>
          <option value={0}>Never</option>
          {[10, 15, 30, 60].map((m) => (
            <option key={m} value={m}>
              {m === 60 ? '1 hour before' : `${m} minutes before`}
            </option>
          ))}
        </Select>
      </Field>
      <div className="mt-3 space-y-2 text-sm text-muted">
        <p>Each reminder says whether your notes and lesson plan are ready.</p>
        <p>{isNativeApp() ? 'They also come when the app is closed. To save battery, Android may show them some minutes late.' : 'On a computer they come only while the app is open; it may be minimised. For reminders at any time, save the calendar file and open it with the calendar on your phone.'}</p>
        <p>This choice is for this device.</p>
      </div>
    </Modal>
  );
}
