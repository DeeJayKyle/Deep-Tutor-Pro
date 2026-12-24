import { useEffect, useRef, useState } from 'react';
import { Cloud, FolderOpen, Upload } from 'lucide-react';
import { driveKey, setDriveKey } from '../lib/ai/key';
import { DriveKeyNeeded, listDrive, parseDriveLink } from '../lib/drive';
import { isNativeApp } from '../lib/exportFormats';
import { ACCEPT } from '../lib/extract';
import { fromFolder, type Incoming } from '../lib/folders';
import { autopilotAdd } from '../state/autopilot';
import { plural } from '../state/helpers';
import { Button, Field, FileButton, Input, Modal, useAction, useUi } from './kit';

export const skippedText = (skipped: number) => (skipped ? `; ${plural(skipped, 'file')} of other kinds left out` : '');

/** Hands what was found in a folder to the autopilot and says how much that is. */
export function useTakeFolder(then?: () => void) {
  const { toast } = useUi();
  return ({ found, skipped }: { found: Incoming[]; skipped: number }) => {
    if (!found.length) return toast(`No readable documents were found there${skippedText(skipped)}`, 'info');
    autopilotAdd(found);
    toast(`${plural(found.length, 'document')} found${skippedText(skipped)}`);
    then?.();
  };
}

/** Files, a folder with its subfolders, or a shared Google Drive link. */
export function AddDocuments({ onFiles = autopilotAdd, then, disabled, children = 'Add documents' }: { onFiles?: (files: File[]) => void; then?: () => void; disabled?: boolean; children?: React.ReactNode }) {
  const take = useTakeFolder(then);
  const [drive, setDrive] = useState(false);
  return (
    <>
      <FileButton multiple accept={ACCEPT} variant="primary" icon={<Upload className="h-4 w-4" />} onFiles={onFiles} disabled={disabled}>
        {children}
      </FileButton>
      {/* Phones have no folder picker in apps; their file picker shows Google Drive itself. */}
      {!isNativeApp() && (
        <FileButton folder icon={<FolderOpen className="h-4 w-4" />} onFiles={(files) => take(fromFolder(files))} disabled={disabled}>
          Add a folder
        </FileButton>
      )}
      <Button icon={<Cloud className="h-4 w-4" />} onClick={() => setDrive(true)} disabled={disabled}>
        Google Drive
      </Button>
      {drive && <DriveDialog onClose={() => setDrive(false)} onFound={take} />}
    </>
  );
}

function DriveDialog({ onClose, onFound }: { onClose: () => void; onFound: (found: { found: Incoming[]; skipped: number }) => void }) {
  const { busy, run } = useAction();
  const [link, setLink] = useState('');
  const [key, setKey] = useState('');
  const [needsKey, setNeedsKey] = useState(() => !driveKey());
  const [count, setCount] = useState(0);
  const abort = useRef(new AbortController());
  useEffect(() => () => abort.current.abort(), []);
  const parsed = parseDriveLink(link);
  const open = () =>
    run('drive', async () => {
      if (!parsed) throw new Error('This is not a Google Drive link. In Drive choose Share › Copy link.');
      if (abort.current.signal.aborted) abort.current = new AbortController();
      setCount(0);
      try {
        const res = await listDrive(parsed, key.trim() || driveKey(), { signal: abort.current.signal, onProgress: setCount });
        if (key.trim()) await setDriveKey(key);
        onFound(res);
        onClose();
      } catch (err) {
        if (err instanceof DriveKeyNeeded) setNeedsKey(true);
        throw err;
      }
    });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add from Google Drive"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy === 'drive'} disabled={!link.trim()} onClick={() => void open()}>
            Find documents
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <Field label="Link to a folder or file" hint="In Google Drive: Share › General access › Anyone with the link, then Copy link. Subfolders are included.">
          <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" autoFocus />
        </Field>
        {needsKey && (
          <Field label="Google API key with the Google Drive API enabled" hint="Google needs one to list a folder. Make it at console.cloud.google.com: enable “Google Drive API”, then Credentials › Create API key. It is kept on this device only.">
            <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          </Field>
        )}
        {busy === 'drive' && <p role="status">Looking through the folder: {plural(count, 'document')} so far…</p>}
        <p className="text-xs text-muted">
          {isNativeApp()
            ? 'For files that are not shared: choose “Add documents” and pick Google Drive in the menu of the file picker.'
            : 'For a folder that is not shared: install Google Drive for desktop, and choose the folder with “Add a folder”, like any other folder of the computer.'}
        </p>
      </div>
    </Modal>
  );
}
