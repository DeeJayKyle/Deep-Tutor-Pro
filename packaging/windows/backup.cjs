'use strict';
// Backups the app saves by itself, into the folder the tutor chose. The page
// gives a file name of one fixed shape and the text; it never gives a path.
const fs = require('node:fs/promises');
const path = require('node:path');

const NAME = /^deep-tutor-pro-auto-([a-z0-9-]{1,40})-\d{4}-\d{2}-\d{2}\.json$/;
const KEEP = 14;

/** Write the file whole or not at all, then drop this account's oldest ones beyond KEEP. */
async function saveBackup(folder, name, text) {
  const match = NAME.exec(String(name));
  if (!match || typeof text !== 'string' || !text) throw new Error('Not a backup.');
  if (!(await fs.stat(folder)).isDirectory()) throw new Error('The backup folder is gone.');
  const part = path.join(folder, `${name}.part`);
  await fs.writeFile(part, text, 'utf8');
  await fs.rename(part, path.join(folder, name));
  const mine = (await fs.readdir(folder)).filter((f) => NAME.exec(f)?.[1] === match[1]).sort();
  for (const old of mine.slice(0, -KEEP)) await fs.unlink(path.join(folder, old));
  return path.join(folder, name);
}

/** The chosen folder, remembered in a file of the app's own. */
async function readFolder(file) {
  try {
    const { folder } = JSON.parse(await fs.readFile(file, 'utf8'));
    return typeof folder === 'string' ? folder : '';
  } catch {
    return '';
  }
}
const writeFolder = (file, folder) => fs.writeFile(file, JSON.stringify({ folder }), 'utf8');

module.exports = { saveBackup, readFolder, writeFolder, KEEP };
