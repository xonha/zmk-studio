/** The keymap cannot be converted with certainty, so nothing is committed. */
export class ConversionError extends Error {
  constructor(public problems: string[]) {
    super(problems.join("\n"));
    this.name = "ConversionError";
  }
}
