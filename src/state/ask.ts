import { navigate } from './router';

// What was typed for the assistant on another screen: it is sent once the
// assistant is open. Never from an address, so that no link can ask anything.

let waiting = '';
export function askAssistant(text: string): void {
  waiting = text.trim();
  navigate('/research/chat');
}
export function takeAsked(): string {
  const text = waiting;
  waiting = '';
  return text;
}
