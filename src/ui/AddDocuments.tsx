import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Link2, Upload } from 'lucide-react';
import { driveKey, setDriveKey } from '../lib/ai/key';
import { canFetchAnything } from '../lib/download';
import { DriveKeyNeeded, listDrive } from '../lib/drive';
import { findLinks, fromLink, readLink } from '../lib/links';
import { isNativeApp } from '../lib/exportFormats';
import { ACCEPT } from '../lib/extract';
import { fromFolder, type Incoming } from '../lib/folders';
import { autopilotAdd } from '../state/autopilot';
import { plural } from '../state/helpers';
import { Button, Field, FileButton, Input, Modal, Textarea, useAction, useUi } from './kit';
import { Problem } from './Problem';

export const skippedText = (skipped: number) => (skipped ? `; ${plural(skipped, 'file')} of other kinds left out` : '');

/** Hands what was found in a folder to the autopilot and says how much that is. */
export function useTakeFolder(then?: () => void, opts?: Parameters<typeof autopilotAdd>[1]) {
  const { toast } = useUi();
  return ({ found, skipped }: { found: Incoming[]; skipped: number }) => {
    if (!found.length) return toast(`No readable documents were found there${skippedText(skipped)}`, 'info');
    autopilotAdd(found, opts);
    toast(`${plural(found.length, 'document')} found${skippedText(skipped)}`);
    then?.();
  };
}

/** Files, a folder with its subfolders, or links to documents. */
export function AddDocuments({ then, options, children = 'Add documents' }: { then?: () => void; /** Units they are for, and whether anything is made of them. */ options?: Parameters<typeof autopilotAdd>[1]; children?: React.ReactNode }) {
  const take = useTakeFolder(then, options);
  const [drive, setDrive] = useState(false);
  return (
    <>
      <FileButton multiple accept={ACCEPT} variant="primary" icon={<Upload className="h-4 w-4" />} onFiles={(files) => autopilotAdd(files, options)}>
        {children}
      </FileButton>
      {/* Phones have no folder picker in apps; their file picker shows Google Drive itself. */}
      {!isNativeApp() && (
        <FileButton folder icon={<FolderOpen className="h-4 w-4" />} onFiles={(files) => take(fromFolder(files))}>
          Add a folder
        </FileButton>
      )}
      <Button icon={<Link2 className="h-4 w-4" />} onClick={() => setDrive(true)}>
        Google Drive or link
      </Button>
      {drive && <LinkDialog onClose={() => setDrive(false)} onFound={take} />}
    </>
  );
}

function LinkDialog({ onClose, onFound }: { onClose: () => void; onFound: (found: { found: Incoming[]; skipped: number }) => void }) {
  const { busy, run } = useAction();
  const [text, setText] = useState('');
  const [key, setKey] = useState('');
  const [keyRefused, setKeyRefused] = useState(false);
  const [count, setCount] = useState(0);
  const [problems, setProblems] = useState<{ url: string; message: string }[]>([]);
  const abort = useRef(new AbortController());
  useEffect(() => () => abort.current.abort(), []);
  const links = useMemo(() => findLinks(text).map(readLink), [text]);
  const needsKey = !canFetchAnything() && (keyRefused || (!driveKey() && links.some((l) => l.kind === 'drive')));
  const open = () =>
    run('links', async () => {
      if (!links.length) throw new Error('There is no web address in this. A link starts with https://');
      if (abort.current.signal.aborted) abort.current = new AbortController();
      setCount(0);
      setProblems([]);
      const all: Incoming[] = [];
      let skipped = 0;
      const failed: typeof problems = [];
      for (const l of links) {
        if (l.kind === 'problem') failed.push({ url: l.url, message: l.problem });
        else if (l.kind === 'web') all.push(fromLink(l.url));
        else
          try {
            const before = all.length;
            const res = await listDrive(l.drive, key.trim() || driveKey(), { signal: abort.current.signal, onProgress: (n) => setCount(before + n) });
            if (key.trim()) await setDriveKey(key);
            all.push(...res.found);
            skipped += res.skipped;
          } catch (err) {
            if (abort.current.signal.aborted) return;
            if (err instanceof DriveKeyNeeded) setKeyRefused(true);
            failed.push({ url: l.url, message: (err as Error).message });
          }
      }
      if (all.length || !failed.length) onFound({ found: all, skipped });
      if (!failed.length) return onClose();
      // What worked is on its way; what did not stays here with the reason.
      setProblems(failed);
      setText(failed.map((f) => f.url).join('\n'));
    });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add from Google Drive or a link"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy === 'links'} disabled={!text.trim()} onClick={() => void open()}>
            Find documents
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <Field label="Link to a folder or file, or several links" hint="Google Drive files and folders, Google Docs, Dropbox, OneDrive, or the address of a PDF, a document or a web page. One per line.">
          <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={'https://drive.google.com/drive/folders/…\nhttps://example.org/book.pdf'} autoFocus />
        </Field>
        <p className="text-xs text-muted">Files on Google Drive, Dropbox and OneDrive must be shared: Share › General access › Anyone with the link, then Copy link. Subfolders are included.</p>
        {needsKey && (
          <Field label="Google API key with the Google Drive API enabled" hint="In a browser, Google needs one to list a folder; the Windows and Android apps do not. Make it at console.cloud.google.com: enable “Google Drive API”, then Credentials › Create API key. It is kept on this device only.">
            <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          </Field>
        )}
        {busy === 'links' && <p role="status">Looking through the links: {plural(count, 'document')} so far…</p>}
        {problems.map((p) => (
          <div key={p.url}>
            <div className="mb-1 truncate text-xs text-muted" title={p.url}>
              {p.url}
            </div>
            <Problem message={p.message} />
          </div>
        ))}
        <p className="text-xs text-muted">
          {isNativeApp()
            ? 'For files that are not shared: choose “Add documents” and pick Google Drive in the menu of the file picker.'
            : 'For a Drive folder that is not shared: install Google Drive for desktop, and choose the folder with “Add a folder”, like any other folder of the computer.'}
        </p>
      </div>
    </Modal>
  );
}
