// Record text comes from teammates and is untrusted. Escape sequences in it could rewrite
// the terminal (hide lines, fake prompts, set the window title), so strip control
// characters before printing. Newlines and tabs are kept only where `multiline` allows.

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/** Safe to print on one line. */
export function clean(text: string): string {
  return text.replace(CONTROL, '').replace(/[\t\n]+/g, ' ');
}

/** Safe to print as a block, keeping line breaks and tabs. */
export function cleanBlock(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(CONTROL, '');
}
