// What went wrong, where it comes from and what to do about it, in words. The
// messages are the ones the app itself writes (net.ts, gemini.ts, extract.ts …).

export interface Fix {
  /** The part that failed: "Internet connection", "Google Gemini" … */
  source: string;
  fix: string;
  to?: string;
  action?: string;
}

const KNOWN: [RegExp, Fix][] = [
  [/cloud.*(?:sign|belongs to)|sign.*cloud/i, { source: 'Cloud sign-in', fix: 'Sign in with the right address. Nothing on this device was changed.', to: '/settings?tab=accounts', action: 'Accounts & cloud' }],
  [/cloud/i, { source: 'The cloud copy', fix: 'Your work is safe on this device. The app tries again every two minutes; you can also choose “Sync now”.', to: '/settings?tab=accounts', action: 'Accounts & cloud' }],
  [/free requests|used up|quota|daily limit/i, { source: 'Google', fix: 'Today’s allowance is used up. It continues by itself tomorrow, or now with your own free key.', to: '/settings?tab=ai', action: 'Add my key' }],
  [/Google Drive API|may not read Google Drive/i, { source: 'Google Drive', fix: 'Share the file or folder with “Anyone with the link”, or add a Google key that may read Drive when the app asks for one.', to: '/library', action: 'Open the library' }],
  [/Google Drive|“Anyone with the link”|sign-in page/i, { source: 'Google Drive', fix: 'In Google Drive choose Share › General access › Anyone with the link, then add the link again.', to: '/library', action: 'Open the library' }],
  [/key/i, { source: 'Google key', fix: 'Check the key, or add a new free one from Google AI Studio.', to: '/settings?tab=ai', action: 'Open the settings' }],
  [/offline|could not connect|waiting for the connection|internet connection/i, { source: 'Internet connection', fix: 'Check the connection. Work that was started continues by itself when it is back.' }],
  [/no answer arrived in time|busy|overloaded|\(5\d\d\)/i, { source: 'The online service', fix: 'It is overloaded for the moment. Try again in a few minutes.' }],
  [/does not let the web version|could not be fetched/i, { source: 'The other website', fix: 'It blocks downloads from a browser. Use the Windows or Android app, or download the file yourself and drop it here.' }],
  [/site answered|showed a page|cannot be opened|web address/i, { source: 'The link', fix: 'Open the link in a browser to see whether it still works and leads straight to the document, then add it again.', to: '/library', action: 'Open the library' }],
  [/no readable text|no text could be read|too faint|sharper/i, { source: 'The document', fix: 'Scan or photograph it again, sharp and well lit. For handwriting, open it in the library and choose “Read again more carefully”.', to: '/library', action: 'Open the library' }],
  [/password|encrypted/i, { source: 'The document', fix: 'Remove the password in the program that made it, save a copy, and add that copy.' }],
  [/\.doc\b|\.ppt\b|\.xls\b|older? (?:word|office|format)|not supported|cannot be read|kind of file/i, { source: 'The document', fix: 'Open it in Word, PowerPoint or Excel, save it as .docx, .pptx, .xlsx or PDF, and add that file.' }],
  [/too (?:large|long)|over \d+ ?MB|more than [\d,.]+ documents/i, { source: 'The document', fix: 'Split it into smaller parts and add them one at a time.' }],
  [/no longer in the library|no longer there|not found/i, { source: 'Your workspace', fix: 'What this needs was deleted. Add the document again, then start the task again.', to: '/library', action: 'Open the library' }],
  [/lists no topics|no course units|outline/i, { source: 'The curriculum', fix: 'The document does not list this. Open the unit and choose “Suggest an outline”, or type the topics yourself.', to: '/units', action: 'Open the units' }],
  [/already exists/i, { source: 'Your workspace', fix: 'Nothing was changed. Import it by hand if you want it twice.' }],
  [/storage|space|quotaexceeded|not be saved/i, { source: 'This device', fix: 'Free some storage space on the device, then try again.', to: '/settings?tab=data', action: 'Backup & data' }],
  [/google (?:could not complete|declined|returned)|form that cannot be used|cut off|came back|did not (?:match|fit)|no question sections/i, { source: 'The assistant', fix: 'The answer could not be used. Trying again often helps.' }],
];

export function explain(message: string): Fix {
  return KNOWN.find(([re]) => re.test(message))?.[1] ?? { source: 'This step', fix: 'Try again. If it fails again, check the document or unit it is about.' };
}
